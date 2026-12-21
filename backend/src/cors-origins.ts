/** Shared allowlist for REST and Socket.IO. Never reflect arbitrary Origin headers. */
export function allowedCorsOrigins(configured?: string) {
  const configuredOrigins = (configured || 'http://localhost:5173')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  return [...new Set([
    ...configuredOrigins,
    'https://quranschoolps.com',
    'https://www.quranschoolps.com',
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
  ])];
}
