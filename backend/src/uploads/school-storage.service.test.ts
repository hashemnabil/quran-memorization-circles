import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { SchoolMediaStorage } from './school-storage.service';

function storage(extra: Record<string, string> = {}) {
  const env: Record<string, string> = {
    STORAGE_PROVIDER: 'r2', R2_ACCOUNT_ID: 'a'.repeat(32), R2_PRIVATE_BUCKET: 'test-private',
    R2_ACCESS_KEY_ID: 'test-key', R2_SECRET_ACCESS_KEY: 'test-secret', PUBLIC_URL: 'https://api.example.test',
    ...extra,
  };
  return new SchoolMediaStorage({ get: (name: string) => env[name] } as ConfigService);
}

test('single-bucket mode uses only a public prefix for anonymous API images', async () => {
  const service = storage();
  const commands: unknown[] = [];
  const client = (service as unknown as { client: { send: (command: { input: unknown }) => Promise<unknown> } }).client;
  client.send = async command => {
    commands.push(command.input);
    return { ContentType: 'image/png', Body: { transformToByteArray: async () => Buffer.from('test') } };
  };
  const key = 'logos/logo-owner-sample.png';
  const url = await service.savePublicImage(key, { buffer: Buffer.from('test'), mimetype: 'image/png' } as Express.Multer.File);
  assert.equal(url, 'https://api.example.test/api/uploads/public-r2/' + key);
  await assert.rejects(service.readPublicImage('../private.pdf'), NotFoundException);
  await assert.rejects(service.readPublicImage('avatars/avatar-owner.png'), NotFoundException);
  assert.equal((await service.readPublicImage(key)).body.toString(), 'test');
  assert.equal(await service.removePublicImage(url!), true);
  for (const command of commands as { Bucket: string; Key: string }[]) {
    assert.equal(command.Bucket, 'test-private');
    assert(command.Key === 'public/' + key || command.Key === 'public/' + key + '.thumb.webp');
  }
});

test('direct public mode requires a different bucket and an HTTPS URL', () => {
  assert.throws(() => storage({ R2_PUBLIC_BUCKET: 'test-private', R2_PUBLIC_URL: 'https://media.example.test' }));
  assert.throws(() => storage({ R2_PUBLIC_BUCKET: 'test-public', R2_PUBLIC_URL: 'http://media.example.test' }));
});

test('existing public proxy URLs remain readable with the upload switch off', async () => {
  const service = storage({ STORAGE_PROVIDER: '' });
  const client = (service as unknown as { client: { send: (command: { input: { Key: string } }) => Promise<unknown> } }).client;
  client.send = async ({ input }) => {
    assert.equal(input.Key, 'public/logos/logo-owner-sample.png');
    return { ContentType: 'image/png', Body: { transformToByteArray: async () => Buffer.from('retained') } };
  };
  const result = await service.readPublicImage('logos/logo-owner-sample.png');
  assert.equal(result.body.toString(), 'retained');
});
