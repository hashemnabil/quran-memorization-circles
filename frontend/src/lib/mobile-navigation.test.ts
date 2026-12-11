import assert from 'node:assert/strict';
import test from 'node:test';
import { mobileNavigationFor, activeMobileTab } from './mobile-navigation.ts';

test('mobile tabs expose the five daily shortcuts for each role', () => {
  const paths = (role: Parameters<typeof mobileNavigationFor>[0]) => mobileNavigationFor(role).map(tab => tab.to);
  assert.deepEqual(paths('STUDENT'), ['/', '/student', '/mushaf', '/chat', '/profile/settings']);
  assert.deepEqual(paths('TEACHER'), ['/', '/attendance', '/recitations', '/mushaf', '/profile/settings']);
  for (const role of ['ADMIN', 'FOUNDER', 'SUPERVISOR'] as const) {
    assert.deepEqual(paths(role), ['/', '/students', '/circles', '/reports', '/profile/settings']);
  }
});

test('nested and related destinations select one appropriate tab', () => {
  assert.equal(activeMobileTab('STUDENT', '/community/stories'), 3);
  assert.equal(activeMobileTab('STUDENT', '/profile/settings/notifications/sound'), 4);
  assert.equal(activeMobileTab('ADMIN', '/documents/attendance'), 3);
  assert.equal(activeMobileTab('SUPERVISOR', '/circles/123/'), 2);
  assert.equal(activeMobileTab('TEACHER', '/community'), -1);
});
