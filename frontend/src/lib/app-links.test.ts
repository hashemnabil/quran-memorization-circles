import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalSiteRedirect, groupInviteUrl, nativeRouteFromUrl, productionSiteOrigin, publicSiteOrigin, schoolMessageLink, schoolShareUrl } from './app-links';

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

test('school posts and message links use the official domain and preserve their parameters', () => {
  assert.equal(schoolShareUrl('/community/posts?post=123'), `${productionSiteOrigin}/community/posts?post=123`);
  const shared = schoolMessageLink('https://quran-frontend-sknr.onrender.com/community/posts?post=123#comment');
  assert.equal(shared, `${productionSiteOrigin}/community/posts?post=123#comment`);
  assert.equal(nativeRouteFromUrl(shared), '/community/posts?post=123#comment');
  assert.equal(nativeRouteFromUrl(`${productionSiteOrigin}/community/school`), '/community/school');
  const external = 'https://example.org/community/posts?post=123';
  assert.equal(schoolMessageLink(external), external);
  assert.equal(nativeRouteFromUrl(external), null);
  assert.equal(nativeRouteFromUrl(`${productionSiteOrigin}/community/posts/new`), null);
});

test('the previous Render website origin is no longer trusted for app links', () => {
  assert.equal(nativeRouteFromUrl('https://quran-frontend-sknr.onrender.com/chat?join=old'), null);
});

test('legacy web links keep their path and parameters on the canonical school host', () => {
  assert.equal(canonicalSiteRedirect(new URL('https://quran-frontend-sknr.onrender.com/chat?join=old#open')), 'https://quranschoolps.com/chat?join=old#open');
  assert.equal(canonicalSiteRedirect(new URL('https://quran-frontend-sknr.onrender.com/privacy')), 'https://quranschoolps.com/privacy');
  assert.equal(new URL(canonicalSiteRedirect(new URL('https://quran-frontend-sknr.onrender.com//example.com/chat'))!).origin, productionSiteOrigin);
  assert.equal(canonicalSiteRedirect(new URL('http://127.0.0.1:5196/')), null);
  assert.equal(canonicalSiteRedirect(new URL('https://quranschoolps.com/chat')), null);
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
