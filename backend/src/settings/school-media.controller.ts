import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { Public, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { optimizeImage } from '../uploads/image-optimization';

const maximumFileSize = 10 * 1024 * 1024;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

class UpdateMedia {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(180) name!: string;
  @Transform(trim) @IsString() @MaxLength(180) alt!: string;
  @Transform(({ obj, key }) => obj[key]) @IsBoolean() published!: boolean;
}

class MediaQuery {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(160) q?: string;
}

import { SchoolMediaStorage } from '../uploads/school-storage.service';
export { SchoolMediaStorage } from '../uploads/school-storage.service';

@Controller('school-media')
export class SchoolMediaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SchoolMediaStorage,
    private readonly uploads: UploadsService,
  ) {}

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage')
  list(@Query() query: MediaQuery) {
    return this.prisma.schoolMedia.findMany({
      where: {
        deletedAt: null,
        ...(query.q && { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { alt: { contains: query.q, mode: 'insensitive' } }] }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 200,
      select: { id: true, name: true, alt: true, mime: true, size: true, published: true },
    });
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Post('manage')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: maximumFileSize, files: 1 } }))
  async upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file || !file.buffer?.length || file.size > maximumFileSize) throw new BadRequestException('Invalid media file');
    const pdf = file.mimetype === 'application/pdf' && /\.pdf$/i.test(file.originalname)
      && file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'));
    const mp4 = file.mimetype === 'video/mp4' && /\.mp4$/i.test(file.originalname)
      && file.buffer.length >= 16 && file.buffer.toString('ascii', 4, 8) === 'ftyp'
      && file.buffer.readUInt32BE(0) >= 16 && file.buffer.readUInt32BE(0) <= file.buffer.length;
    if (!pdf && !mp4) this.uploads.assertAcceptable(file);
    const media = pdf || mp4 ? { file, extension: mp4 ? '.mp4' : '.pdf', thumbnail: undefined } : await optimizeImage(file, 1800, true);
    const id = randomUUID();
    const objectKey = id + media.extension;
    const name = basename(file.originalname.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180);
    await this.storage.save(objectKey, media.file);
    try {
      if (media.thumbnail) await this.storage.save(objectKey + '.thumb.webp', { mimetype: 'image/webp', buffer: media.thumbnail });
      const item = await this.prisma.schoolMedia.create({
        data: { id, objectKey, name: name || objectKey, storage: this.storage.provider, mime: media.file.mimetype, size: media.file.buffer.length },
        select: { id: true, name: true, alt: true, mime: true, size: true, published: true },
      });
      return item;
    } catch (error) {
      await this.storage.remove(this.storage.provider, objectKey).catch(() => undefined);
      if (media.thumbnail) await this.storage.remove(this.storage.provider, objectKey + '.thumb.webp').catch(() => undefined);
      throw error;
    }
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('manage/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() data: UpdateMedia) {
    if (!data.published) await this.assertUnused(id);
    const result = await this.prisma.schoolMedia.updateMany({ where: { id, deletedAt: null }, data });
    if (!result.count) throw new NotFoundException();
    return { id };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Delete('manage/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.assertUnused(id);
    const item = await this.prisma.schoolMedia.findUnique({ where: { id } });
    if (!item) throw new NotFoundException();
    if (!item.deletedAt) {
      await this.prisma.schoolMedia.update({ where: { id }, data: { deletedAt: new Date(), published: false } });
    }
    await this.storage.remove(item.storage, item.objectKey);
    if (item.mime === 'image/webp') await this.storage.remove(item.storage, item.objectKey + '.thumb.webp');
  }

  @Public()
  @Get('files/:id')
  publicFile(@Param('id', ParseUUIDPipe) id: string, @Query('size') size: string | undefined, @Res() response: Response) {
    return this.send(id, response, true, size === 'thumb');
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage/:id/file')
  privateFile(@Param('id', ParseUUIDPipe) id: string, @Res() response: Response) {
    return this.send(id, response, false);
  }

  private async assertUnused(id: string) {
    const path = '/api/school-media/files/' + id;
    const reference = await this.prisma.schoolContent.findFirst({
      where: { OR: [{ imageUrl: path }, { resourceUrl: path }, { images: { has: path } }] }, select: { id: true },
    });
    const branding = await this.prisma.schoolSiteConfiguration.findFirst({
      where: { OR: [
        { draft: { path: ['logoMediaId'], equals: id } },
        { draft: { path: ['heroMediaId'], equals: id } },
        { published: { path: ['logoMediaId'], equals: id } },
        { published: { path: ['heroMediaId'], equals: id } },
      ] }, select: { id: true },
    });
    if (reference || branding) throw new ConflictException('Remove website references before unpublishing this file');
  }

  private async send(id: string, response: Response, publicOnly: boolean, thumbnail = false) {
    const item = await this.prisma.schoolMedia.findFirst({
      where: { id, deletedAt: null, ...(publicOnly ? { published: true } : {}) },
    });
    if (!item) throw new NotFoundException();
    const canRevalidate = publicOnly && item.mime.startsWith('image/');
    if (canRevalidate) {
      const etag = `W/"school-${item.id}-${item.updatedAt.getTime()}-${thumbnail ? 'thumb' : 'full'}"`;
      response.set({ ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate' });
      const matches = response.req.get('If-None-Match')?.split(',').some(value => {
        const candidate = value.trim();
        return candidate === '*' || candidate.replace(/^W\//, '') === etag.slice(2);
      });
      if (matches) { response.status(304).end(); return; }
    }
    let file: Buffer | undefined;
    if (thumbnail && item.mime === 'image/webp') {
      try { file = await this.storage.read(item.storage, item.objectKey + '.thumb.webp'); }
      catch (error) {
        if ((error as { code?: string }).code !== 'ENOENT' && (error as Error).name !== 'NoSuchKey') throw error;
      }
    }
    file ??= await this.storage.read(item.storage, item.objectKey);
    response.set({
      'Content-Type': item.mime, 'X-Content-Type-Options': 'nosniff',
      ...(!canRevalidate && { 'Cache-Control': 'private, no-store' }),
    });
    if (item.mime === 'application/pdf') {
      response.set('Content-Disposition', `attachment; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(item.name).replace(/['()]/g, character => '%' + character.charCodeAt(0).toString(16))}`);
    }
    response.send(file);
  }
}
