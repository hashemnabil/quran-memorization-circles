/** Student services only; staff/admin routes remain closed. */
export function canVisitStudentRoute(pathname, mustChangePassword = false) {
  if (mustChangePassword) return pathname === '/' || pathname === '/dashboard' || pathname === '/student';
  if (pathname === '/student/achievements') return true;
  if (pathname === '/student-ranking') return true;
  if (['/mushaf', '/adhkar', '/allah-names', '/hadiths', '/tasbih'].includes(pathname)) return true;
  if (['/community', '/community/posts', '/community/posts/new', '/community/stories/new', '/community/stories', '/community/school', '/community/users/me'].includes(pathname)) return true;
  if (/^\/community\/users\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(pathname)) return true;
  if (['/prayer-times', '/prayer-times/reminders', '/profile/settings/notifications/sound', '/profile/settings'].includes(pathname)) return true;
  if (pathname === '/absence-permissions') return true;
  if (['/', '/dashboard', '/student', '/my-files', '/profile', '/verify-profile', '/notifications', '/chat', '/support', '/about', '/donations', '/account-deletion', '/settings/offline', '/forbidden'].includes(pathname)) return true;
  return /^\/(chat|support)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(pathname);
}
