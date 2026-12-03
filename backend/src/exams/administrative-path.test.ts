import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderedExamPath, resolveExamPath } from './administrative-path';

const sections = ['HIZB-60', 'HIZB-59', 'JUZ-30', 'HIZB-58', 'HIZB-57', 'JUZ-29',
  'HIZB-56', 'HIZB-55', 'JUZ-28', 'HIZB-54']
  .map(code => ({ code, name: code, isRequired: true }));
const ordered = orderedExamPath(sections);
const empty = new Set<string>();

test('opening a later stage skips unattempted predecessors and opens exactly one stage', () => {
  const rows = resolveExamPath(ordered, { stageCode: 'JUZ-30', mode: 'ALLOW' }, empty, empty, empty);
  assert.deepEqual(rows.slice(0, 5).map(row => row.status), ['SKIPPED', 'SKIPPED', 'AVAILABLE', 'CLOSED', 'CLOSED']);
  assert.equal(rows.filter(row => row.status === 'AVAILABLE').length, 1);
  const passed = resolveExamPath(ordered, { stageCode: 'JUZ-30', mode: 'ALLOW' }, new Set(['JUZ-30']), empty, empty);
  assert.equal(passed[3].status, 'AVAILABLE');
});

test('administrative passes preserve real results and do not show up as real passes', () => {
  const rows = resolveExamPath(ordered, { stageCode: 'JUZ-30', mode: 'PASS' },
    new Set(['HIZB-60']), new Set(['HIZB-59']), empty);
  assert.deepEqual(rows.slice(0, 4).map(row => row.status), ['PASSED', 'CLOSED', 'ADMIN_PASSED', 'AVAILABLE']);
  assert.equal(rows[1].hasResult, true);
  assert.equal(rows[2].hasResult, false);
});

test('combined phases keep established order and a pending stage keeps the next stage closed', () => {
  const internal = ordered.findIndex(row => row.code === 'COMBINED-3-28-30-INTERNAL');
  assert.equal(ordered[internal - 1].code, 'JUZ-28');
  assert.equal(ordered[internal + 1].code, 'COMBINED-3-28-30-EXTERNAL');
  const rows = resolveExamPath(ordered, { stageCode: ordered[internal].code, mode: 'PASS' }, empty, empty,
    new Set([ordered[internal + 1].code]));
  assert.deepEqual(rows.slice(internal, internal + 3).map(row => row.status), ['ADMIN_PASSED', 'PENDING', 'CLOSED']);
});
