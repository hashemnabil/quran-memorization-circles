import { Capacitor } from '@capacitor/core';

export const schoolPhotoCompactMedia = '(max-width: 640px)';

export function schoolPhoto(number: number) {
  return '/onboarding/school-' + number + '.webp';
}

export function compactSchoolPhoto(photo: string) {
  return Capacitor.isNativePlatform() ? undefined : photo.replace('.webp', '-compact.webp');
}

export function preloadSchoolPhoto(photo: string) {
  const image = new Image();
  image.fetchPriority = 'low';
  image.src = matchMedia(schoolPhotoCompactMedia).matches ? compactSchoolPhoto(photo) ?? photo : photo;
}
export const schoolLoginPhoto = '/onboarding/login-background.webp';
export const schoolLoginPhotoCompact = '/onboarding/login-background-mobile.webp';
export const schoolLoginPhotoFallback = '/onboarding/login-background.jpg';
