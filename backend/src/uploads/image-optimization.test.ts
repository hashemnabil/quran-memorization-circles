import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { optimizeImage } from './image-optimization';

test('converts and bounds a photograph and its thumbnail while removing EXIF', async () => {
  const input = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#123456' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const result = await optimizeImage({ buffer: input, mimetype: 'image/jpeg' } as Express.Multer.File, 768, true);
  const image = await sharp(result.file.buffer).metadata();
  const thumb = await sharp(result.thumbnail!).metadata();
  assert.equal(image.format, 'webp');
  assert.equal(image.height, 768);
  assert.equal(image.width, 512);
  assert.equal(image.exif, undefined);
  assert.equal(thumb.height, 360);
});
