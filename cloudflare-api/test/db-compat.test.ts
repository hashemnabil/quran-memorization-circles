import assert from 'node:assert/strict';
import test from 'node:test';
import { toPostgres } from '../src/db/compat.ts';

test('converts positional SQLite placeholders without changing literals', () => {
  assert.equal(toPostgres('SELECT * FROM users WHERE id = ? AND role = ?'), 'SELECT * FROM users WHERE id = $1 AND role = $2');
});

test('normalizes common SQLite current-time expression', () => {
  assert.equal(toPostgres("SELECT datetime('now') AS now"), 'SELECT CURRENT_TIMESTAMP AS now');
});
