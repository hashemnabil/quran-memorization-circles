export type MobileSection = 'home' | 'posts' | 'school' | 'profile' | 'settings';

const within = (path: string, route: string) => path === route || path.startsWith(`${route}/`);

export function activeMobileSection(pathname: string, userId?: string): MobileSection | undefined {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || path === '/dashboard' || path === '/student') return 'home';
  if (within(path, '/profile/settings') || within(path, '/settings')) return 'settings';
  if (within(path, '/community/school')) return 'school';
  if (within(path, '/profile') || within(path, '/community/users/me') ||
      (userId && within(path, `/community/users/${userId}`)) || within(path, '/student') ||
      within(path, '/my-files') || within(path, '/verify-profile')) return 'profile';
  if (within(path, '/community')) return 'posts';
  return undefined;
}
