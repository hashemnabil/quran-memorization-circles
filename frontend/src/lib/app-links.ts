import { Capacitor } from '@capacitor/core';

export const productionSiteOrigin = 'https://quranschoolps.com';

export function publicSiteOrigin() {
  const configured = import.meta.env?.VITE_SITE_URL?.trim().replace(/\/$/, '');
  if (configured) return configured;
  if (Capacitor.isNativePlatform()) return productionSiteOrigin;
  return typeof window === 'undefined' ? productionSiteOrigin : window.location.origin;
}

export function groupInviteUrl(code: string) {
  return `${publicSiteOrigin()}/chat?join=${encodeURIComponent(code)}`;
}

export function nativeRouteFromUrl(value: string) {
  try {
    const url = new URL(value);
    const hasNoCredentials = !url.username && !url.password;
    const isChatPath = url.pathname === '/chat' || /^\/chat\/[^/]+$/.test(url.pathname);
    const isVerifiedWebLink = url.protocol === 'https:' && url.origin === productionSiteOrigin && hasNoCredentials && isChatPath;
    const isCustomChatPath = url.pathname === '' || url.pathname === '/' || /^\/[^/]+$/.test(url.pathname);
    const isCustomAppLink = url.protocol === 'halaqat:' && url.hostname === 'chat' && hasNoCredentials && isCustomChatPath;
    if (isVerifiedWebLink) return `${url.pathname}${url.search}`;
    if (isCustomAppLink) return `/chat${url.pathname === '/' ? '' : url.pathname}${url.search}`;
  } catch { /* Ignore malformed or untrusted URLs. */ }
  return null;
}
