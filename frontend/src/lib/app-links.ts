import { Capacitor } from '@capacitor/core';

export const productionSiteOrigin = 'https://quranschoolps.com';
const previousSiteOrigin = 'https://quran-frontend-sknr.onrender.com';

export function canonicalSiteRedirect(location: URL) {
  if (location.origin !== previousSiteOrigin) return null;
  const destination = new URL(productionSiteOrigin);
  destination.pathname = location.pathname;
  destination.search = location.search;
  destination.hash = location.hash;
  return destination.href;
}

export function publicSiteOrigin() {
  const configured = import.meta.env?.VITE_SITE_URL?.trim().replace(/\/$/, '');
  if (configured) return configured === previousSiteOrigin ? productionSiteOrigin : configured;
  if (Capacitor.isNativePlatform()) return productionSiteOrigin;
  const origin = typeof window === 'undefined' ? productionSiteOrigin : window.location.origin;
  return origin === previousSiteOrigin ? productionSiteOrigin : origin;
}

export function schoolShareUrl(path: string) {
  return `${publicSiteOrigin()}${path}`;
}

export function schoolMessageLink(href: string) {
  try {
    const url = new URL(href);
    if (url.username || url.password) return href;
    return canonicalSiteRedirect(url) ?? href;
  } catch { return href; }
}

export function groupInviteUrl(code: string) {
  return schoolShareUrl(`/chat?join=${encodeURIComponent(code)}`);
}

export function nativeRouteFromUrl(value: string) {
  try {
    const url = new URL(value);
    const hasNoCredentials = !url.username && !url.password;
    const isChatPath = url.pathname === '/chat' || /^\/chat\/[^/]+$/.test(url.pathname);
    const isCommunityPath = url.pathname === '/community/posts' || url.pathname === '/community/school';
    const isVerifiedWebLink = url.origin === productionSiteOrigin && hasNoCredentials && (isChatPath || isCommunityPath);
    const isCustomChatPath = url.pathname === '' || url.pathname === '/' || /^\/[^/]+$/.test(url.pathname);
    const isCustomAppLink = url.protocol === 'halaqat:' && url.hostname === 'chat' && hasNoCredentials && isCustomChatPath;
    if (isVerifiedWebLink) return `${url.pathname}${url.search}${url.hash}`;
    if (isCustomAppLink) return `/chat${url.pathname === '/' ? '' : url.pathname}${url.search}`;
  } catch { /* Ignore malformed or untrusted URLs. */ }
  return null;
}
