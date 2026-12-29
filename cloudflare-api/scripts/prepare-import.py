"""Build an INSERT-only D1 import from a PostgreSQL database restored from backup."""

import argparse
import decimal
import json
import os
from pathlib import Path
import sqlite3
import subprocess


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def literal(value, datatype):
    if value is None:
        return "NULL"
    if datatype == "BLOB":
        if not isinstance(value, str) or not value.startswith("\\x"):
            raise ValueError("Expected hex bytea output")
        return "X'" + bytes.fromhex(value[2:]).hex() + "'"
    if isinstance(value, bool):
        return str(int(value))
    if isinstance(value, (int, decimal.Decimal)) and datatype in {"INTEGER", "REAL"}:
        return str(value)
    if isinstance(value, (list, dict)):
        raise ValueError("Structured PostgreSQL fields must be exported as text")
    text = str(value)
    if "\0" in text:
        raise ValueError("Unexpected NUL in PostgreSQL text")
    return "'" + text.replace("'", "''") + "'"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Sensitive SQL output outside the Git worktree")
    args = parser.parse_args()
    worktree = Path(__file__).resolve().parents[2]
    output = args.output.resolve()
    if output.is_relative_to(worktree) or output.exists():
        parser.error("Choose a new output path outside the Git worktree")
    connection = os.environ.get("RESTORED_POSTGRES_URL")
    if not connection:
        parser.error("Set RESTORED_POSTGRES_URL to the isolated restore of the verified backup")

    schema = worktree / "cloudflare-api/migrations/0001_schema.sql"
    database = sqlite3.connect(":memory:")
    database.executescript("PRAGMA foreign_keys = ON;\n" + schema.read_text(encoding="utf-8"))
    tables = [row[0] for row in database.execute(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )]
    options = dict(os.environ, PGDATABASE=connection, PGCLIENTENCODING="UTF8")
    commands = ["BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;",
                "SET LOCAL TimeZone = 'UTC';", "SET LOCAL bytea_output = 'hex';"]
    columns = {}
    for table in tables:
        columns[table] = list(database.execute(f"PRAGMA table_info({identifier(table)})"))
        expressions = []
        for _, field, datatype, *_ in columns[table]:
            column = identifier(field)
            # JSON and arrays must preserve numeric values and nulls verbatim.
            if datatype == "TEXT":
                source_type = (
                    "SELECT CASE WHEN t.typcategory = 'A' THEN 'array' ELSE t.typname END FROM pg_attribute a JOIN pg_type t "
                    "ON a.atttypid = t.oid WHERE a.attrelid = "
                    f"to_regclass({literal('public.' + identifier(table), 'TEXT')}) "
                    f"AND a.attname = {literal(field, 'TEXT')}"
                )
                expression = (
                    f"CASE ({source_type}) WHEN 'array' THEN to_json({column})::text "
                    f"WHEN 'timestamp' THEN to_char({column}::text::timestamp, "
                    """'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') """
                    f"WHEN 'timestamptz' THEN to_char({column}::text::timestamptz, "
                    """'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') """
                    f"ELSE {column}::text END"
                )
            else:
                expression = column
            expressions.append(f"{expression} AS {column}")
        commands.append(
            f"SELECT {literal(table, 'TEXT')} || chr(9) || row_to_json(record)::text FROM "
            f"(SELECT {', '.join(expressions)} FROM public.{identifier(table)}) AS record;"
        )
    commands.append("COMMIT;")
    result = subprocess.run(
        ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"],
        input="\n".join(commands), capture_output=True, encoding="utf-8", env=options, check=True,
    )
    inserts = ["PRAGMA defer_foreign_keys = ON;",
               "UPDATE sync_journal_control SET enabled = 0 WHERE id = 1;"]
    counts = dict.fromkeys(tables, 0)
    database.execute("BEGIN")
    database.execute(inserts[0])
    for line in result.stdout.split("\n"):
        if not line:
            continue
        table, raw = line.split("\t", 1)
        row = json.loads(raw, parse_float=decimal.Decimal)
        fields = columns[table]
        names = ", ".join(identifier(field) for _, field, *_ in fields)
        values = ", ".join(literal(row[field], datatype) for _, field, datatype, *_ in fields)
        statement = f"INSERT INTO {identifier(table)} ({names}) VALUES ({values});"
        database.execute(statement)
        inserts.append(statement)
        counts[table] += 1
    if database.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Converted data failed SQLite foreign key validation")
    database.commit()
    for table, expected in counts.items():
        actual = database.execute(f"SELECT COUNT(*) FROM {identifier(table)}").fetchone()[0]
        if actual != expected:
            raise ValueError(f"Row count mismatch in {table}")
    inserts.append("UPDATE sync_journal_control SET enabled = 1 WHERE id = 1;")
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write("\n".join(inserts) + "\n")
    print(f"Validated {sum(counts.values())} rows across {len(tables)} tables")


if __name__ == "__main__":
    main()
