export function supervisorCanVisit(path: string) {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, '');
  return /^\/(?:app|circles(?:\/[^/]+)?|students(?:\/[^/]+)?|students\/achievements\/[^/]+|profile\/settings(?:\/notifications\/sound)?|prayer-times(?:\/reminders)?|mushaf|adhkar|allah-names|hadiths|tasbih)$/.test(clean);
}

export function supervisorCanRequest(method: string, url: string) {
  const verb = method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(verb)) return true;
  const path = url.split('?')[0];
  return (verb === 'POST' && /^\/auth\/(?:login|refresh|logout)\/?$/.test(path))
    || (verb === 'PATCH' && /^\/auth\/change-password\/?$/.test(path));
}
