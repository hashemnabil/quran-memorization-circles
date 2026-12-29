const { CLOUDFLARE_API_TOKEN, R2_ACCOUNT_ID, R2_PRIVATE_BUCKET } = process.env;
if (!CLOUDFLARE_API_TOKEN || !/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID ?? '') || !R2_PRIVATE_BUCKET) {
  console.error('Set CLOUDFLARE_API_TOKEN, R2_ACCOUNT_ID and R2_PRIVATE_BUCKET.');
  process.exit(2);
}

const base = 'https://api.cloudflare.com/client/v4/accounts/' + R2_ACCOUNT_ID
  + '/r2/buckets/' + encodeURIComponent(R2_PRIVATE_BUCKET) + '/domains/';
async function readDomainSettings(route) {
  const response = await fetch(base + route, {
    headers: { Authorization: 'Bearer ' + CLOUDFLARE_API_TOKEN },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(route + ' settings returned HTTP ' + response.status);
  const payload = await response.json().catch(() => null);
  if (payload?.success !== true) throw new Error(route + ' settings response did not confirm success');
  return payload.result;
}

try {
  const [managed, custom] = await Promise.all([
    readDomainSettings('managed'),
    readDomainSettings('custom'),
  ]);
  if (typeof managed?.enabled !== 'boolean' || !Array.isArray(custom?.domains)) {
    throw new Error('Cloudflare returned incomplete domain settings');
  }
  console.log('Public development URL enabled:', managed.enabled);
  console.log('Registered custom domains:', custom.domains.length);
  if (managed.enabled || custom.domains.length !== 0) {
    throw new Error('Expected a disabled development URL and zero registered custom domains');
  }
  console.log('Direct public R2 access is disabled.');
} catch (error) {
  console.error('R2 settings verification failed:', error instanceof TypeError ? error.name : error.message);
  process.exitCode = 1;
}
