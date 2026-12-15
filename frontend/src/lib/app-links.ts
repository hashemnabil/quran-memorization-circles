import { Capacitor } from '@capacitor/core';

export const productionSiteOrigin = 'https://quranschoolps.com';

export function publicSiteOrigin() {
  const configured = import.meta.env.VITE_SITE_URL?.trim().replace(/\/$/, '');
  if (configured) return configured;
  return Capacitor.isNativePlatform() ? productionSiteOrigin : window.location.origin;
}

export function groupInviteUrl(code: string) {
  return `${publicSiteOrigin()}/chat?join=${encodeURIComponent(code)}`;
}

export function nativeRouteFromUrl(value: string) {
  try {
    const url = new URL(value);
    const hasNoCredentials = !url.username && !url.password;
    const isVerifiedWebLink = url.protocol === 'https:' && url.origin === productionSiteOrigin && hasNoCredentials;
    const isCustomAppLink = url.protocol === 'halaqat:' && url.hostname === 'chat' && hasNoCredentials;
    if (isVerifiedWebLink && url.pathname === '/chat') return `/chat${url.search}`;
    if (isCustomAppLink) return `/chat${url.search}`;
  } catch { /* Ignore malformed or untrusted URLs. */ }
  return null;
}
