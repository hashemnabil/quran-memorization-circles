import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { resolve } from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';

@Injectable()
export class SchoolMediaStorage {
  private readonly client?: S3Client;
  private readonly bucket?: string;
  private readonly publicBucket?: string;
  private readonly publicBase?: URL;
  private readonly proxyBase?: URL;
  readonly provider: 'local' | 'r2';
  private readonly directory: string;

  constructor(config: ConfigService) {
    const configured = (key: string, legacy: string) => (config.get<string>(key) || config.get<string>(legacy))?.trim();
    const values = [
      configured('R2_ACCOUNT_ID', 'SCHOOL_R2_ACCOUNT_ID'),
      configured('R2_PRIVATE_BUCKET', 'SCHOOL_R2_BUCKET'),
      configured('R2_ACCESS_KEY_ID', 'SCHOOL_R2_ACCESS_KEY_ID'),
      configured('R2_SECRET_ACCESS_KEY', 'SCHOOL_R2_SECRET_ACCESS_KEY'),
    ];
    if (values.some(Boolean) && !values.every(Boolean)) {
      throw new Error('School R2 configuration must include the account, bucket, access key and secret');
    }
    const [account, bucket, key, secret] = values;
    const useR2 = config.get<string>('STORAGE_PROVIDER') === 'r2';
    if (useR2 && !values.every(Boolean)) throw new Error('Missing private R2 configuration');
    const publicBucket = config.get<string>('R2_PUBLIC_BUCKET')?.trim();
    const publicUrl = config.get<string>('R2_PUBLIC_URL')?.trim();
    if (useR2 && (publicBucket || publicUrl)) {
      if (!publicBucket || !publicUrl || publicBucket === bucket) throw new Error('Configure distinct public and private R2 buckets');
      const base = new URL(publicUrl);
      if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
        throw new Error('R2_PUBLIC_URL must be an HTTPS base URL');
      }
      this.publicBucket = publicBucket;
      this.publicBase = new URL(base.href.replace(/\/$/, '') + '/');
    } else if (useR2 || account) {
      const origin = config.get<string>('PUBLIC_URL') || config.get<string>('RENDER_EXTERNAL_URL');
      const base = origin ? new URL(origin) : undefined;
      if (base && base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash) {
        this.proxyBase = new URL('api/uploads/public-r2/', base.href.replace(/\/$/, '') + '/');
      } else if (useR2) {
        throw new Error('PUBLIC_URL must be an HTTPS base URL for single-bucket R2');
      }
    }
    this.directory = resolve(config.get<string>('SCHOOL_MEDIA_DIR') || '.school-media');
    this.provider = account ? 'r2' : 'local';
    if (account && bucket && key && secret) {
      if (!/^[a-f0-9]{32}$/i.test(account)) throw new Error('Invalid School R2 account identifier');
      this.bucket = bucket;
      this.client = new S3Client({
        region: 'auto', endpoint: `https://${account}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: key, secretAccessKey: secret }, forcePathStyle: true,
      });
    }
  }

  async savePublicImage(key: string, file: Express.Multer.File, thumbnail?: Buffer): Promise<string | undefined> {
    if (!this.client) return;
    const base = this.publicBase ?? this.proxyBase;
    if (!base) return;
    const Bucket = this.publicBucket ?? this.bucket;
    const Key = this.proxyBase ? 'public/' + key : key;
    await this.client.send(new PutObjectCommand({
      Bucket, Key, Body: file.buffer,
      ContentType: file.mimetype, CacheControl: 'public, max-age=31536000, immutable',
    }));
    if (thumbnail) {
      try {
        await this.client.send(new PutObjectCommand({
          Bucket, Key: Key + '.thumb.webp', Body: thumbnail, ContentType: 'image/webp',
          CacheControl: 'public, max-age=31536000, immutable',
        }));
      } catch (error) {
        await this.client.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => undefined);
        throw error;
      }
    }
    return new URL(key, base).href;
  }

  async removePublicImage(url: string): Promise<boolean | undefined> {
    const base = this.publicBase ?? this.proxyBase;
    if (!this.client || !base || !url.startsWith(base.href)) return;
    const key = url.slice(base.href.length);
    if (!this.publicImageKey(key)) return false;
    const Bucket = this.publicBucket ?? this.bucket;
    const Key = this.proxyBase ? 'public/' + key : key;
    await this.client.send(new DeleteObjectCommand({ Bucket, Key }));
    await this.client.send(new DeleteObjectCommand({ Bucket, Key: Key + '.thumb.webp' }));
    return true;
  }

  async readPublicImage(key: string, thumbnail = false): Promise<{ type: string; body: Buffer }> {
    if (!this.client || !this.proxyBase || !this.publicImageKey(key)) throw new NotFoundException();
    try {
      const item = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: 'public/' + key + (thumbnail ? '.thumb.webp' : '') }));
      if (!item.Body || !item.ContentType || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(item.ContentType)) {
        throw new NotFoundException();
      }
      return { type: item.ContentType, body: Buffer.from(await item.Body.transformToByteArray()) };
    } catch (error) {
      if (error instanceof Error && error.name === 'NoSuchKey') {
        if (thumbnail) return this.readPublicImage(key);
        throw new NotFoundException();
      }
      throw error;
    }
  }

  private publicImageKey(key: string) {
    return /^(logos\/logo|courses\/course)-[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/.test(key);
  }

  async save(key: string, file: Pick<Express.Multer.File, 'buffer' | 'mimetype'>) {
    if (this.client) {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: file.buffer, ContentType: file.mimetype,
      }));
    } else {
      await mkdir(this.directory, { recursive: true });
      await writeFile(this.localPath(key), file.buffer, { flag: 'wx' });
    }
  }

  async read(provider: string, key: string): Promise<Buffer> {
    if (provider === 'r2') {
      if (!this.client) throw new ServiceUnavailableException('School R2 storage is unavailable');
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!result.Body) throw new NotFoundException();
      return Buffer.from(await result.Body.transformToByteArray());
    }
    return readFile(this.localPath(key));
  }

  async remove(provider: string, key: string) {
    if (provider === 'r2') {
      if (!this.client) throw new ServiceUnavailableException('School R2 storage is unavailable');
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } else {
      await unlink(this.localPath(key)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }

  private localPath(key: string) {
    if (!/^[a-f0-9-]{36}\.[a-z]{2,5}(?:\.thumb\.webp)?$/.test(key)) throw new NotFoundException();
    return resolve(this.directory, key);
  }
}
