import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderedExamPath, resolveExamPath } from './administrative-path';
import { combinedPlan } from './combined-plan';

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

test('the complete combined programme keeps the approved internal and external pairs', () => {
  const stages = combinedPlan().filter(stage => stage.code.startsWith('COMBINED-'));
  assert.deepEqual(stages.filter(stage => stage.phase === 'INTERNAL').map(stage => Number(stage.code.split('-')[1])),
    [3, 5, 3, 5, 10, 3, 5, 3, 5, 20, 3, 5, 5, 30]);
  for (let index = 0; index < stages.length; index += 2) {
    assert.equal(stages[index + 1].phase, 'EXTERNAL');
    assert.equal(stages[index + 1].prerequisite, stages[index].code);
    assert.equal(stages[index + 1].fromJuz, stages[index].fromJuz);
    assert.equal(stages[index + 1].toJuz, stages[index].toJuz);
  }
});

test('ALLOW and PASS expose exactly one stage even for optional sections', () => {
  const path = sections.map(row => ({ ...row, isRequired: false }));
  const decision = { stageCode: 'HIZB-57', mode: 'ALLOW' as const };
  const allowed = resolveExamPath(path, decision, empty, empty, new Set(['JUZ-29']));
  assert.deepEqual(allowed.filter(row => row.status === 'AVAILABLE').map(row => row.code), ['HIZB-57']);
  assert.equal(allowed.find(row => row.code === 'JUZ-29')?.status, 'CLOSED');
  const passed = resolveExamPath(path, { ...decision, mode: 'PASS' }, empty, empty, empty);
  assert.deepEqual(passed.filter(row => row.status === 'AVAILABLE').map(row => row.code), ['JUZ-29']);
  assert.equal(resolveExamPath(path, decision, empty, empty, empty)[4].status, 'AVAILABLE');
});
