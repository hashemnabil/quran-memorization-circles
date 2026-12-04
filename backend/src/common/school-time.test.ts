import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schoolCalendarDate } from './school-time';

test('the stored school calendar day rolls over at Gaza midnight in both seasons', () => {
  assert.equal(schoolCalendarDate(new Date('2026-01-15T21:59:00Z')).toISOString(), '2026-01-15T00:00:00.000Z');
  assert.equal(schoolCalendarDate(new Date('2026-01-15T22:00:00Z')).toISOString(), '2026-01-16T00:00:00.000Z');
  assert.equal(schoolCalendarDate(new Date('2026-07-15T21:00:00Z')).toISOString(), '2026-07-16T00:00:00.000Z');
});
