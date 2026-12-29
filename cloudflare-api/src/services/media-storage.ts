import { HTTPException } from 'hono/http-exception';
import { notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';

export const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const extensions: Record<string, string[]> = {
  'image/png': ['png'], 'image/jpeg': ['jpeg', 'jpg'], 'image/webp': ['webp'], 'image/gif': ['gif'],
  'application/pdf': ['pdf'], 'video/mp4': ['mp4'],
};

export async function mediaUpload(request: Request, max: number, library = false) {
  let form: FormData;
  try { form = await request.formData(); }
  catch { throw badRequest('Invalid media file'); }
  const files = form.getAll('file');
  const file: unknown = files[0];
  if (files.length !== 1 || !(file instanceof File) || !file.size || file.size > max) {
    throw badRequest('Invalid media file');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const prefix = new TextDecoder('ascii');
  const text = (from: number, to: number) => prefix.decode(bytes.subarray(from, to));
  const mime = [137,80,78,71,13,10,26,10].every((byte, index) => bytes[index] === byte) ? 'image/png' :
    bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg' :
    text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' ? 'image/webp' :
    ['GIF87a', 'GIF89a'].includes(text(0, 6)) ? 'image/gif' :
    library && text(0, 5) === '%PDF-' ? 'application/pdf' :
    library && bytes.length >= 16 && text(4, 8) === 'ftyp' &&
      new DataView(bytes.buffer).getUint32(0) >= 16 &&
      new DataView(bytes.buffer).getUint32(0) <= bytes.length ? 'video/mp4' : undefined;
  const name = file.name.split(/[\\/]/).at(-1)?.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180) ?? '';
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  if (!mime || mime !== file.type || !extension || !extensions[mime].includes(extension)) throw badRequest('Invalid media file');
  return { bytes, name, extension, mime };
}

export function cloudinaryImageUrl(value: string, cloudName: string | undefined) {
  if (!cloudName || !/^[A-Za-z0-9_-]+$/.test(cloudName)) return null;
  try {
    const url = new URL(value);
    if (url.origin === 'https://res.cloudinary.com' && !url.username && !url.password &&
        url.pathname.startsWith('/' + cloudName + '/image/upload/')) return url.href;
  } catch { /* The legacy value is invalid. */ }
  return null;
}

export async function readStoredMedia(bucket: R2Bucket, provider: string, key: string, cloud?: string, thumbnail = false) {
  if (provider === 'cloudinary') {
    const location = cloudinaryImageUrl(key, cloud);
    if (!location) throw notFound();
    return { location } as const;
  }
  if (provider !== 'r2') throw new HTTPException(503, { message: 'الملف المحلي القديم يحتاج إلى نقل موثّق' });
  const thumb = thumbnail ? await bucket.get(key + '.thumb.webp') : null;
  if (thumb) return { file: thumb, thumbnail: true } as const;
  const file = await bucket.get(key);
  if (!file) throw notFound();
  return { file, thumbnail: false } as const;
}
