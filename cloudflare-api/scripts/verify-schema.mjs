import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
if (args.length > 1) throw new Error('Usage: node scripts/verify-schema.mjs [local-sqlite-file]');
const input = args[0];
const db = input ? new DatabaseSync(input, { readOnly: true }) : new DatabaseSync(':memory:');
try {
  if (!input) {
    const migrations = new URL('../migrations/', import.meta.url);
    for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      db.exec(readFileSync(new URL(name, migrations), 'utf8'));
    }
    db.exec(readFileSync(new URL('../seed.sql', import.meta.url), 'utf8'));
  }
  const schema = readFileSync(new URL('../../backend/prisma/schema.prisma', import.meta.url), 'utf8');
  const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
  const relationTypes = new Set(models.map(match => match[1]));
  const extant = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name);
  let fieldCount = 0;
  for (const [, name, body] of models) {
    const table = /@@map\("([^"]+)"\)/.exec(body)?.[1] ?? name;
    assert.ok(extant.includes(table), 'Missing D1 table ' + table);
    const columns = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name));
    for (const line of body.split('\n')) {
      const field = /^\s*(\w+)\s+(\w+)(?:\?|\[\])?(?:\s|$)/.exec(line);
      if (!field || relationTypes.has(field[2])) continue;
      const column = /@map\("([^"]+)"\)/.exec(line)?.[1] ?? field[1];
      assert.ok(columns.has(column), 'Missing D1 column ' + table + '.' + column);
      fieldCount++;
    }
  }
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  console.log('Verified ' + models.length + ' Prisma models and ' + fieldCount + ' scalar fields against ' +
    (input ? 'the read-only SQLite snapshot' : 'local migrations') + '; SQLite integrity and foreign keys passed.');
} finally {
  db.close();
}
