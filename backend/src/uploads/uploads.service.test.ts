import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UploadsService } from './uploads.service';
import { SchoolMediaStorage } from './school-storage.service';
import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
const service = new UploadsService({ get: () => undefined } as any);
test('image uploads refuse executable SVGs and mismatched content before any write', async () => {
  for (const file of [
    { originalname: 'a.svg', mimetype: 'image/svg+xml', buffer: Buffer.from('<svg><script/></svg>'), size: 24 },
    { originalname: 'a.png', mimetype: 'image/png', buffer: Buffer.from('<html>not a png</html>'), size: 24 },
  ]) await assert.rejects(service.upload(file as any, 'avatars', 'user'), BadRequestException);
});
test('a URL alone never permits deleting another account image or a legacy unowned image', async () => {
  await assert.rejects(service.remove('http://localhost:4000/uploads/avatars/avatar-other-123.png', 'user'), ForbiddenException);
  await assert.rejects(service.remove('/uploads/avatars/avatar-legacy.png', 'user'), ForbiddenException);
  assert.equal(await service.remove('/uploads/avatars/avatar-legacy.png'), false);
});

test('R2 avatars are written to private storage and Cloudinary references are retained', async () => {
  const values: Record<string, string> = { STORAGE_PROVIDER: 'r2', PUBLIC_URL: 'https://api.example.test' };
  const config = { get: (name: string) => values[name] } as ConfigService;
  const writes: string[] = [];
  const storage = {
    save: async (key: string) => { writes.push(key); },
    removePublicImage: async () => undefined,
  } as unknown as SchoolMediaStorage;
  const uploads = new UploadsService(config, storage);
  const buffer = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123456' } }).png().toBuffer();
  const result = await uploads.upload({
    originalname: 'picture.png', buffer, size: buffer.length, mimetype: 'image/png',
  } as Express.Multer.File, 'avatars', 'account');
  assert.equal(result.provider, 'r2');
  assert.match(result.url, /^https:\/\/api\.example\.test\/api\/uploads\/private-r2\/avatar-account-[a-f0-9]{32}\.webp$/);
  assert.deepEqual(writes, ['personal/' + result.url.split('/').at(-1)]);
  assert.equal(await uploads.remove('https://res.cloudinary.com/old/image/upload/avatar-account-old.png', 'account'), false);
});
