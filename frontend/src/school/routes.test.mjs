import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSchoolPageVisible, publicPageLabels, schoolPath, schoolRoutes } from './routes.ts';

test('website management has independent routes', () => {
  for (const section of ['settings', 'content', 'publishing', 'media', 'builder', 'stats']) {
    assert.ok(schoolRoutes.includes('admin-' + section));
    assert.equal(schoolPath('admin-' + section), '/admin/website/' + section);
  }
});
test('removed public features are hidden by default, including detail pages', () => {
  for (const route of ['kids', 'game', 'library', 'resource-detail', 'verify']) {
    assert.equal(isSchoolPageVisible(route), false);
  }
  for (const route of ['home', 'login', 'services', 'apply', 'apply-form', 'track', 'programs']) {
    assert.equal(isSchoolPageVisible(route), true);
  }
});
test('published visibility can restore hidden features or hide parent pages', () => {
  const pageVisibility = Object.keys(publicPageLabels).map(route => ({ route, visible: route !== 'programs' }));
  const config = { pageVisibility };
  assert.equal(isSchoolPageVisible('game', config), true);
  assert.equal(isSchoolPageVisible('resource-detail', config), true);
  assert.equal(isSchoolPageVisible('verify', config), true);
  assert.equal(isSchoolPageVisible('program-detail', config), false);
  assert.equal(isSchoolPageVisible('login', config), true);
});
