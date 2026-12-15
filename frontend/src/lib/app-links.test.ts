import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupInviteUrl, nativeRouteFromUrl, productionSiteOrigin, publicSiteOrigin } from './app-links';

test('production app-link origin is the new school domain', () => {
  assert.equal(productionSiteOrigin, 'https://quranschoolps.com');
});

test('public invite and sharing URLs use the production site origin outside the browser', () => {
  assert.equal(publicSiteOrigin(), 'https://quranschoolps.com');
  assert.equal(groupInviteUrl('invite code'), 'https://quranschoolps.com/chat?join=invite%20code');
});

test('verified school chat links preserve conversation and invitation query parameters', () => {
  assert.equal(nativeRouteFromUrl('https://quranschoolps.com/chat?conversation=abc'), '/chat?conversation=abc');
  assert.equal(nativeRouteFromUrl('https://quranschoolps.com/chat?join=invite%201'), '/chat?join=invite%201');
  assert.equal(nativeRouteFromUrl('https://quranschoolps.com/chat/conversation-123?from=notification'), '/chat/conversation-123?from=notification');
});

test('the previous Render website origin is no longer trusted for app links', () => {
  assert.equal(nativeRouteFromUrl('https://quran-frontend-sknr.onrender.com/chat?join=old'), null);
});

test('untrusted origins, schemes, credentials, and non-chat paths are rejected', () => {
  for (const value of [
    'http://quranschoolps.com/chat',
    'https://quranschoolps.com.evil.example/chat',
    'https://evil.example/quranschoolps.com/chat',
    'https://user@quranschoolps.com/chat',
    'https://quranschoolps.com/profile',
    'https://quranschoolps.com/chat/one/two',
    'javascript:alert(1)',
    'not a URL',
  ]) assert.equal(nativeRouteFromUrl(value), null, value);
});

test('halaqat custom chat links remain supported and preserve their query', () => {
  assert.equal(nativeRouteFromUrl('halaqat://chat?join=legacy-code'), '/chat?join=legacy-code');
  assert.equal(nativeRouteFromUrl('halaqat://chat/conversation-123'), '/chat/conversation-123');
  assert.equal(nativeRouteFromUrl('halaqat://other?join=legacy-code'), null);
});
