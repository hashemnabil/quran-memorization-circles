import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

export async function optimizeImage(file: Express.Multer.File, size: number, withThumbnail = false) {
  const source = sharp(file.buffer, { limitInputPixels: 16_000_000, failOn: 'warning' });
  try {
    const info = await source.metadata();
    if (!info.width || !info.height) throw new Error('Missing image dimensions');
    // Keep animations intact. Still enforce the decoded pixel and frame bounds.
    if ((info.pages ?? 1) > 1) {
      if (info.format !== 'gif' || (info.pages ?? 1) > 180
        || info.width * (info.pageHeight ?? info.height) * (info.pages ?? 1) > 16_000_000) {
        throw new Error('Animation exceeds processing limits');
      }
      return { file, extension: '.gif', thumbnail: undefined };
    }
    const image = source.rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true });
    // Re-encoding without withMetadata strips embedded EXIF, including GPS.
    const buffer = await image.clone().webp({ quality: 85 }).toBuffer();
    const thumbnail = withThumbnail
      ? await source.clone().rotate().resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer()
      : undefined;
    return { file: { ...file, buffer, mimetype: 'image/webp', size: buffer.length }, extension: '.webp', thumbnail };
  } catch {
    throw new BadRequestException('Invalid image or image exceeds processing limits');
  }
}
