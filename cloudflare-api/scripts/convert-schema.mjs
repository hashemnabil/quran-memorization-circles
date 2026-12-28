import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node convert-schema.mjs postgres.sql sqlite.sql');

const source = readFileSync(input, 'utf8').replace(/^\s*--.*$/gm, '');
const tables = new Map();
const enums = new Map();
const indexes = [];
const foreignKeys = [];

for (const statement of source.trim().replace(/;$/, '').split(/;\s*\n/).map(sql => sql.trim())) {
  const enumType = /^CREATE TYPE ("[^"]+") AS ENUM \((.*)\)$/s.exec(statement);
  const table = /^CREATE TABLE ("[^"]+") \(\s*\n(.*)\n\)$/s.exec(statement);
  const foreignKey = /^ALTER TABLE ("[^"]+") ADD (CONSTRAINT .*)$/s.exec(statement);
  if (enumType) enums.set(enumType[1], enumType[2]);
  else if (table) tables.set(table[1], table[2].trim().split(/,\s*\n/).map(line => line.trim()));
  else if (foreignKey) foreignKeys.push(foreignKey.slice(1));
  else if (/^CREATE (UNIQUE )?INDEX /.test(statement)) indexes.push(statement);
  else throw new Error('Unsupported Prisma DDL: ' + statement);
}

for (const [table, foreignKey] of foreignKeys) {
  if (!tables.has(table)) throw new Error('Unknown foreign key table ' + table);
  tables.get(table).push(foreignKey);
}

function convertColumn(line, autoincrement) {
  if (line.startsWith('CONSTRAINT ')) return line;
  const [, field, type, suffix] = /^("[^"]+") (DOUBLE PRECISION|\S+)(.*)$/.exec(line);
  let options = suffix.replace(/DEFAULT ARRAY\[\]::\S+/, "DEFAULT '[]'")
    .replace(/DEFAULT CURRENT_TIMESTAMP/, "DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))")
    .replace(/DEFAULT true\b/gi, 'DEFAULT 1').replace(/DEFAULT false\b/gi, 'DEFAULT 0');
  let storage;
  let check;
  if (type.endsWith('[]') || type === 'JSONB') {
    storage = 'TEXT';
    check = 'json_valid(' + field + ')';
    if (type.endsWith('[]')) check += " AND json_type(" + field + ") = 'array'";
  } else if (enums.has(type)) {
    storage = 'TEXT';
    check = field + ' IN (' + enums.get(type) + ')';
  } else if (type === 'BOOLEAN') {
    storage = 'INTEGER';
    check = field + ' IN (0, 1)';
  } else if (/^(?:BIG)?SERIAL$/.test(type)) {
    if (autoincrement === field) return field + ' INTEGER PRIMARY KEY AUTOINCREMENT';
    storage = 'INTEGER'; // Repository must allocate non-primary sequence values atomically.
  } else if (type === 'INTEGER') storage = 'INTEGER';
  else if (type === 'DOUBLE PRECISION') storage = 'REAL';
  else if (type === 'BYTEA') storage = 'BLOB';
  else if (/^(TEXT|DATE|UUID|TIMESTAMP[TZ]*\(\d+\)|(?:VAR)?CHAR\(\d+\)|DECIMAL\(\d+,\d+\))$/.test(type)) {
    storage = 'TEXT'; // Decimal text avoids SQLite's lossy REAL conversion.
    const width = /^(?:VAR)?CHAR\((\d+)\)$/.exec(type)?.[1];
    if (width) check = 'length(' + field + ') <= ' + width;
  } else throw new Error('Unsupported PostgreSQL type ' + type);
  if (check) options += ' CHECK (' + field + ' IS NULL OR (' + check + '))';
  return field + ' ' + storage + options;
}

const ddl = [...tables].map(([table, lines]) => {
  const primaryKey = lines.find(line => /^CONSTRAINT .* PRIMARY KEY/.test(line));
  const singleColumn = primaryKey && /PRIMARY KEY \(("[^"]+")\)$/.exec(primaryKey)?.[1];
  const serial = singleColumn && lines.some(line => line.startsWith(singleColumn + ' SERIAL ') ||
    line.startsWith(singleColumn + ' BIGSERIAL '));
  const fields = lines.filter(line => !(serial && line === primaryKey))
    .map(line => convertColumn(line, serial ? singleColumn : undefined));
  return 'CREATE TABLE ' + table + ' (\n    ' + fields.join(',\n    ') + '\n);';
});
writeFileSync(output, '-- Derived from backend/prisma/schema.prisma using scripts/convert-schema.mjs.\n\n' +
  [...ddl, ...indexes.map(sql => sql + ';')].join('\n\n') + '\n');
