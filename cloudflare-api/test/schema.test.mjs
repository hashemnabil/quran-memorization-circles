import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const migrations = ['0001_schema.sql', '0002_smoke_fixture.sql'];

test('SQLite applies the schema and seed twice without foreign-key violations', () => {
  const database = new DatabaseSync(':memory:');
  try {
    for (const migration of migrations) {
      database.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
    }
    const seed = readFileSync(new URL('../seed.sql', import.meta.url), 'utf8');
    database.exec(seed);
    database.exec(seed);
    assert.equal(database.prepare('SELECT count(*) AS count FROM "_migration_smoke"').get().count, 1);
    assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    database.close();
  }
});
