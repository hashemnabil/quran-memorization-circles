import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeMobileSection } from './mobile-navigation.ts';

test('mobile navigation prioritizes the actual route, including profile aliases and children', () => {
  const routes = [
    ['/', 'home'],
    ['/dashboard', 'home'],
    ['/student', 'home'],
    ['/community/stories/new', 'posts'],
    ['/community/school', 'school'],
    ['/community/users/me', 'profile'],
    ['/community/users/own-id', 'profile'],
    ['/community/users/other-id', 'posts'],
    ['/profile/settings/notifications/sound', 'settings'],
    ['/settings/offline', 'settings'],
    ['/student/achievements', 'profile'],
    ['/mushaf', undefined],
    ['/notifications', undefined],
    ['/login', undefined],
  ] as const;
  for (const [route, section] of routes) assert.equal(activeMobileSection(route, 'own-id'), section, route);
});
