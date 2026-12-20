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
try {
  await client.send(new PutObjectCommand({ ...object, Body: bytes, ContentType: 'text/plain', IfNoneMatch: '*' }));
  created = true;
  const head = await client.send(new HeadObjectCommand(object));
  assert.equal(head.ContentLength, bytes.length);
  const result = await client.send(new GetObjectCommand(object));
  assert.deepEqual(Buffer.from(await result.Body.transformToByteArray()), bytes);
  const anonymous = await fetch(endpoint + '/' + encodeURIComponent(object.Bucket) + '/' + object.Key, { redirect: 'manual' });
  assert([401, 403, 404].includes(anonymous.status));
  await anonymous.body?.cancel();
  console.log('Authenticated upload, existence, integrity and anonymous S3 denial passed.');
} catch (error) {
  console.error('R2 probe failed:', error.name, error.$metadata?.httpStatusCode ?? '');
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
