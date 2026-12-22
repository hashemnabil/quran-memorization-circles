import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PRIVATE_BUCKET } = process.env;
if (!R2_ACCOUNT_ID || !/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID) || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_PRIVATE_BUCKET) {
  console.error('Set the four server-side R2 variables before running this probe.');
  process.exit(2);
}
const endpoint = 'https://' + R2_ACCOUNT_ID + '.r2.cloudflarestorage.com';
const client = new S3Client({
  endpoint, region: 'auto', forcePathStyle: true,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
});
const object = { Bucket: R2_PRIVATE_BUCKET, Key: 'school-probes/' + randomUUID() + '.txt' };
const bytes = Buffer.from('Non-sensitive school R2 connectivity probe\n');
let created = false;
let stage = 'authenticated upload';
try {
  await client.send(new PutObjectCommand({ ...object, Body: bytes, ContentType: 'text/plain', IfNoneMatch: '*' }));
  created = true;
  stage = 'authenticated HEAD';
  const head = await client.send(new HeadObjectCommand(object));
  const actualLength = Number.isSafeInteger(head.ContentLength) ? head.ContentLength : 'missing or invalid';
  assert.equal(actualLength, bytes.length, `expected ${bytes.length} bytes, received ${actualLength}`);

  stage = 'authenticated download integrity';
  const download = new GetObjectCommand(object);
  let objectUrl;
  download.middlewareStack.add((next) => async (args) => {
    const { protocol, hostname, port, path } = args.request;
    objectUrl = new URL(protocol + '//' + hostname + (port ? ':' + port : '') + path);
    return next(args);
  }, { step: 'build', name: 'captureProbeObjectUrl' });
  const result = await client.send(download);
  const downloaded = Buffer.from(await result.Body.transformToByteArray());
  assert(downloaded.equals(bytes),
    `expected ${bytes.length} bytes matching the probe, received ${downloaded.length} bytes with different content`);

  stage = 'anonymous S3 access';
  const expectedPath = '/' + [object.Bucket, ...object.Key.split('/')].map(encodeURIComponent).join('/');
  assert(objectUrl?.origin === endpoint && objectUrl.pathname === expectedPath
    && !objectUrl.search && !objectUrl.hash && !objectUrl.username && !objectUrl.password,
  'expected the same HTTPS path-style S3 object URL as the authenticated download, without credentials or query parameters');
  const anonymous = await fetch(objectUrl, { redirect: 'manual', credentials: 'omit' });
  let code;
  if (anonymous.status >= 400) {
    const xml = await anonymous.text();
    code = xml.match(/<Code>\s*([A-Za-z][A-Za-z0-9]{0,63})\s*<\/Code>/)?.[1];
  } else {
    await anonymous.body?.cancel();
  }
  const denied = (anonymous.status === 401 && code === 'Unauthorized')
    || (anonymous.status === 403 && code === 'AccessDenied');
  assert(denied, 'expected HTTP 401 Unauthorized or HTTP 403 AccessDenied; received HTTP '
    + anonymous.status + ', S3 XML code: ' + (code ?? 'missing'));
  console.log('Authenticated upload, existence, integrity and anonymous S3 denial passed.');
} catch (error) {
  const details = error instanceof assert.AssertionError
    ? error.message
    : [error.name, error.$metadata?.httpStatusCode].filter(Boolean).join(' ');
  console.error(`R2 probe failed during ${stage}: ${details}`);
  process.exitCode = 1;
} finally {
  if (created) {
    try {
      await client.send(new DeleteObjectCommand(object));
      console.log('Removed only the probe object.');
    } catch (error) {
      console.error('Probe cleanup failed for generated key:', object.Key, error.name);
      process.exitCode = 1;
    }
  }
  client.destroy();
}
