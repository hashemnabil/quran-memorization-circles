import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Public } from '../common/decorators';
import type { Response } from 'express';
import { UploadsService } from './uploads.service';
import { SchoolMediaStorage } from './school-storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccessControlService } from '../common/services/access-control.service';

/**
 * Memory storage, not disk: the buffer either goes straight to Cloudinary or is
 * written once by the service. Staging it on disk first would leave orphans
 * behind whenever the cloud upload succeeds.
 */
const interceptor = () =>
  UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: parseInt(process.env.MAX_UPLOAD_SIZE_MB || '5', 10) * 1024 * 1024 },
    }),
  );

@ApiTags('الملفات')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(
    private readonly service: UploadsService, private readonly storage: SchoolMediaStorage,
    private readonly prisma: PrismaService, private readonly access: AccessControlService,
  ) {}

  @Get('private-r2/:filename')
  async privateImage(@CurrentUser() actor: AuthUser, @Param('filename') filename: string, @Res() response: Response) {
    const key = /^avatar-([a-zA-Z0-9_-]+)-[a-f0-9]{32}\.(?:png|jpe?g|webp|gif)$/.exec(filename);
    if (!key) throw new NotFoundException();
    const url = this.service.personalImageUrl(filename);
    const student = await this.prisma.student.findFirst({ where: { photoUrl: url }, select: { id: true } });
    if (student) {
      await this.access.assertStudentAccess(actor, student.id);
    } else if (!filename.startsWith(`avatar-${actor.id}-`)) {
      // Account avatars are shared with signed-in users in the community and chat.
      const account = await this.prisma.user.findFirst({ where: { id: key[1], avatarUrl: url, isActive: true, deletedAt: null }, select: { id: true } });
      if (!account) throw new NotFoundException();
    }
    const bytes = await this.storage.read('r2', 'personal/' + filename);
    const extension = filename.split('.').at(-1);
    response.set({
      'Content-Type': extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : 'image/' + extension,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    }).send(bytes);
  }

  @Post('group-r2/:conversationId')
  @interceptor()
  async groupUpload(@CurrentUser() actor: AuthUser, @Param('conversationId', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File) {
    const membership = await this.prisma.conversationMember.findFirst({
      where: { conversationId: id, userId: actor.id, leftAt: null, conversation: { type: 'GROUP' } },
      select: { isAdmin: true },
    });
    if (!membership || (!membership.isAdmin && actor.role !== Role.ADMIN && actor.role !== Role.FOUNDER)) throw new NotFoundException();
    if (!file) throw new BadRequestException('Missing image');
    return this.service.uploadGroupImage(file, id, actor.id);
  }

  @Get('group-r2/:conversationId/:filename')
  async groupImage(@CurrentUser() actor: AuthUser, @Param('conversationId', ParseUUIDPipe) id: string,
    @Param('filename') filename: string, @Res() response: Response) {
    const match = /^[a-f0-9]{32}\.(png|jpe?g|webp|gif)$/.exec(filename);
    if (!match) throw new NotFoundException();
    const membership = await this.prisma.conversationMember.findFirst({
      where: { conversationId: id, userId: actor.id, leftAt: null, conversation: { type: 'GROUP' } },
      select: { id: true },
    });
    if (!membership) throw new NotFoundException();
    const bytes = await this.storage.read('r2', 'groups/' + id + '/' + filename);
    response.set({
      'Content-Type': /^jpe?g$/.test(match[1]) ? 'image/jpeg' : 'image/' + match[1],
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    }).send(bytes);
  }

  @Public()
  @Get('public-r2/:folder/:filename')
  async publicImage(@Param('folder') folder: string, @Param('filename') filename: string, @Query('size') size: string | undefined, @Res() response: Response) {
    const item = await this.storage.readPublicImage(folder + '/' + filename, size === 'thumb');
    response.set({
      'Content-Type': item.type,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    }).send(item.body);
  }

  @Post('avatar')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'رفع صورة شخصية' })
  @interceptor()
  async avatar(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('لم يتم اختيار ملف');
    return this.service.upload(file, 'avatars', user.id);
  }

  @Post('image')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'رفع صورة عامة' })
  @interceptor()
  async image(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('لم يتم اختيار ملف');
    return this.service.upload(file, 'courses', user.id);
  }

  /**
   * Removes an image from storage.
   *
   * Replacing an avatar or the school logo already cleans up after itself in
   * the service that owns that field; this is for a screen that uploaded a
   * picture and then dropped it before saving, which would otherwise leave the
   * file behind forever.
   */
  @Delete()
  @ApiOperation({ summary: 'حذف صورة مرفوعة' })
  async remove(@CurrentUser() user: AuthUser, @Body('url') url: string) {
    if (!url) throw new BadRequestException('لم يتم تحديد الملف');
    const deleted = await this.service.remove(url, user.role === Role.ADMIN ? '*' : user.id);
    return { deleted, message: deleted ? 'تم حذف الصورة' : 'الصورة غير موجودة' };
  }
}
