import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { existsSync, mkdirSync } from 'fs';
import { unlink, writeFile } from 'fs/promises';
import { extname, join, resolve, sep } from 'path';
import { SchoolMediaStorage } from './school-storage.service';
import { optimizeImage } from './image-optimization';

export type UploadFolder = 'avatars' | 'logos' | 'courses';

export interface UploadResult {
  url: string;
  provider: 'cloudinary' | 'local' | 'r2';
  publicId?: string;
}

const ALLOWED_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
const ALLOWED_MIME = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
];

/**
 * Image storage with two backends.
 *
 * Cloudinary is used when credentials are present; otherwise files land in the
 * local `uploads/` directory. The fallback is deliberate — a mosque that has not
 * signed up for Cloudinary should still be able to set a logo, and the developer
 * running this locally should not need an account to see the feature work.
 *
 * The Cloudinary REST API is called directly rather than through their SDK: a
 * signed upload is one POST and a SHA-1, and this keeps the dependency list
 * (and the install footprint) unchanged.
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly storage: SchoolMediaStorage = new SchoolMediaStorage(config),
  ) {}

  private get cloudName() {
    return this.config.get<string>('CLOUDINARY_CLOUD_NAME');
  }
  private get apiKey() {
    return this.config.get<string>('CLOUDINARY_API_KEY');
  }
  private get apiSecret() {
    return this.config.get<string>('CLOUDINARY_API_SECRET');
  }

  isCloudinaryConfigured() {
    return Boolean(this.cloudName && this.apiKey && this.apiSecret);
  }

  /**
   * Absolute base URL of this API, used to turn a stored `/uploads/x.png` into
   * something a browser on another origin (the Vite dev server, a phone on the
   * LAN) can actually fetch.
   */
  publicBaseUrl(): string {
    const configured = this.config.get<string>('PUBLIC_URL') || this.config.get<string>('RENDER_EXTERNAL_URL');
    if (configured) return configured.replace(/\/+$/, '');
    const port = this.config.get<string>('PORT') || '4000';
    return `http://localhost:${port}`;
  }

  assertAcceptable(file: Express.Multer.File) {
    if (!file) throw new BadRequestException('لم يتم اختيار ملف');
    const ext = extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXT.includes(ext) || !ALLOWED_MIME.includes(file.mimetype)) {
      throw new BadRequestException('صيغة الملف غير مدعومة (png, jpg, webp, gif)');
    }
    const bytes = file.buffer;
    const detected = bytes?.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
      : bytes?.[0] === 255 && bytes?.[1] === 216 && bytes?.[2] === 255 ? 'image/jpeg'
      : bytes?.subarray(0, 4).toString() === 'RIFF' && bytes?.subarray(8, 12).toString() === 'WEBP' ? 'image/webp'
      : ['GIF87a', 'GIF89a'].includes(bytes?.subarray(0, 6).toString()) ? 'image/gif' : null;
    const expectedExt = { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'], 'image/gif': ['.gif'] };
    if (!detected || detected !== file.mimetype || !expectedExt[detected].includes(ext)) throw new BadRequestException('محتوى الملف لا يطابق صيغة الصورة');
    const maxMb = parseInt(this.config.get('MAX_UPLOAD_SIZE_MB') || '5', 10);
    if (!Number.isFinite(maxMb) || maxMb < 1 || file.size > maxMb * 1024 * 1024 || file.buffer.length > maxMb * 1024 * 1024) {
      throw new BadRequestException(`حجم الملف يتجاوز الحد المسموح (${maxMb} ميجابايت)`);
    }
    return ext;
  }

  async upload(file: Express.Multer.File, folder: UploadFolder, ownerId: string): Promise<UploadResult> {
    const ext = this.assertAcceptable(file);
    if (this.config.get('STORAGE_PROVIDER') === 'r2') {
      const optimized = await optimizeImage(file, folder === 'avatars' ? 768 : 1800, folder !== 'avatars');
      const filename = `${folder.slice(0, -1)}-${ownerId}-${randomBytes(16).toString('hex')}${optimized.extension}`;
      if (folder === 'avatars') {
        await this.storage.save('personal/' + filename, optimized.file);
        return { url: this.personalImageUrl(filename), provider: 'r2' };
      }
      const url = await this.storage.savePublicImage(folder + '/' + filename, optimized.file, optimized.thumbnail);
      if (url) return { url, provider: 'r2' };
      throw new Error('R2 public upload is unavailable');
    }
    if (this.isCloudinaryConfigured()) {
      try {
        return await this.uploadToCloudinary(file, folder, ownerId);
      } catch (error) {
        // A cloud outage must not stop an administrator setting a logo, so we
        // fall back to local storage and say so in the log rather than failing.
        this.logger.error('Cloud image upload unavailable; using local image storage');
      }
    }
    return this.uploadLocally(file, folder, ext, ownerId);
  }

  personalImageUrl(filename: string): string {
    return this.publicBaseUrl() + '/api/uploads/private-r2/' + filename;
  }

  async uploadGroupImage(file: Express.Multer.File, conversationId: string, ownerId: string): Promise<UploadResult> {
    if (this.config.get('STORAGE_PROVIDER') !== 'r2') return this.upload(file, 'courses', ownerId);
    this.assertAcceptable(file);
    const optimized = await optimizeImage(file, 768);
    const name = randomBytes(16).toString('hex') + optimized.extension;
    await this.storage.save('groups/' + conversationId + '/' + name, optimized.file);
    return { url: this.publicBaseUrl() + '/api/uploads/group-r2/' + conversationId + '/' + name, provider: 'r2' };
  }

  // --- Cloudinary ----------------------------------------------------------

  /**
   * Signed upload. Cloudinary signs the alphabetically-sorted `key=value` pairs
   * of every parameter except `file`, `api_key` and `resource_type`, with the
   * API secret appended, hashed as SHA-1.
   */
  private async uploadToCloudinary(
    file: Express.Multer.File,
    folder: UploadFolder,
    ownerId: string,
  ): Promise<UploadResult> {
    const timestamp = Math.floor(Date.now() / 1000);
    const params: Record<string, string> = {
      folder: `quran-circles/${folder}`,
      timestamp: String(timestamp),
      public_id: `${folder.slice(0, -1)}-${ownerId}-${randomBytes(16).toString('hex')}`,
    };

    const toSign = Object.keys(params)
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&');
    const signature = createHash('sha1').update(`${toSign}${this.apiSecret}`).digest('hex');

    const form = new FormData();
    form.append(
      'file',
      `data:${file.mimetype};base64,${file.buffer.toString('base64')}`,
    );
    form.append('api_key', this.apiKey!);
    for (const [k, v] of Object.entries(params)) form.append(k, v);
    form.append('signature', signature);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${this.cloudName}/image/upload`,
      { method: 'POST', body: form },
    );

    if (!response.ok) {
      throw new Error(`Cloud image upload failed (${response.status})`);
    }

    const body = (await response.json()) as { secure_url?: string; public_id?: string };
    if (!body.secure_url) throw new Error('Cloudinary did not return a URL');

    return { url: body.secure_url, provider: 'cloudinary', publicId: body.public_id };
  }

  // --- local ---------------------------------------------------------------

  private async uploadLocally(
    file: Express.Multer.File,
    folder: UploadFolder,
    ext: string,
    ownerId: string,
  ): Promise<UploadResult> {
    const root = join(process.cwd(), this.config.get<string>('UPLOAD_DIR') || 'uploads');
    const dir = join(root, folder);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    const name = `${folder.slice(0, -1)}-${ownerId}-${Date.now()}-${randomBytes(4).toString('hex')}${ext}`;
    await writeFile(join(dir, name), file.buffer);

    // Absolute, not `/uploads/...`: the frontend is served from a different
    // origin in development, where a root-relative path would resolve against
    // the Vite dev server and 404. This was the school-logo bug.
    return { url: `${this.publicBaseUrl()}/uploads/${folder}/${name}`, provider: 'local' };
  }

  // --- deletion ------------------------------------------------------------

  /**
   * Deletes a previously uploaded image, wherever it lives.
   *
   * Called whenever a picture is replaced or cleared — a new avatar, a new
   * school logo, a deleted account — so the storage does not fill up with files
   * nothing references any more. Deliberately best-effort: an image that has
   * already vanished, or a cloud call that fails, must never block the update
   * that triggered it, so every failure is logged and swallowed.
   */
  async remove(url?: string | null, ownerId?: string): Promise<boolean> {
    if (!url) return false;
    if (typeof url !== 'string') throw new BadRequestException('رابط الصورة غير صالح');
    // Older filenames have no ownership proof; only administrators may delete them.
    // A supplied URL is never evidence of file ownership.
    if (!ownerId) return false;
    if (ownerId !== '*') {
      const path = /^https?:\/\//i.test(url) ? new URL(url).pathname : url;
      const filename = path.split('/').pop() || '';
      if (!['avatar', 'logo', 'course'].some((prefix) => filename.startsWith(`${prefix}-${ownerId}-`))) throw new ForbiddenException('لا تملك صلاحية حذف هذه الصورة');
    }
    try {
      const r2 = await this.storage.removePublicImage(url);
      if (r2 !== undefined) return r2;
      if (url.startsWith(this.personalImageUrl(''))) {
        const filename = url.slice(this.personalImageUrl('').length);
        if (!/^avatar-[a-zA-Z0-9_-]+-[a-f0-9]{32}\.(?:png|jpe?g|webp|gif)$/.test(filename)) return false;
        await this.storage.remove('r2', 'personal/' + filename);
        return true;
      }
      if (/res\.cloudinary\.com/i.test(url)) return false;
      return await this.removeLocally(url);
    } catch (error) {
      this.logger.warn('Image cleanup failed; no private URL or provider response was logged');
      return false;
    }
  }

  /** Deletes `previous` only when the picture actually changed. */
  async removeIfReplaced(previous?: string | null, next?: string | null, ownerId?: string) {
    if (!previous || previous === next) return false;
    try { return await this.remove(previous, ownerId); } catch { return false; }
  }

  private async removeLocally(url: string): Promise<boolean> {
    // Accepts both the absolute URL we hand out and the legacy `/uploads/...`
    // form still sitting in older rows.
    if (/^https?:\/\//i.test(url) && new URL(url).origin !== new URL(this.publicBaseUrl()).origin) return false;
    const path = /^https?:\/\//i.test(url) ? new URL(url).pathname : url;
    const match = /\/uploads\/([^/]+)\/([^/?#]+)$/.exec(path);
    if (!match) return false;

    const [, folder, name] = match;
    const root = resolve(process.cwd(), this.config.get<string>('UPLOAD_DIR') || 'uploads');
    const target = resolve(root, folder, decodeURIComponent(name));
    // Never follow a crafted path out of the uploads directory.
    if (!target.startsWith(`${root}${sep}`)) return false;
    if (!existsSync(target)) return false;

    await unlink(target);
    return true;
  }
}
