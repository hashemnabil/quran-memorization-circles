import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { IsIn, IsUUID, Matches } from 'class-validator';
import { CurrentUser, Public, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { SchoolMediaStorage } from './school-media.controller';

class DonationInput {
  @IsUUID() campaignId!: string;
  @IsIn(['ILS', 'USD', 'JOD', 'EUR']) currency!: string;
  @Matches(/^\d{1,11}(?:\.\d{1,3})?$/) amount!: string;
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{5,79}$/) reference!: string;
}
class DonationReview {
  @IsIn(['CONFIRMED', 'REJECTED']) status!: 'CONFIRMED' | 'REJECTED';
}

@Controller('school-donations')
export class SchoolDonationsController {
  private readonly submissions = new Map<string, { expires: number; count: number }>();

  constructor(
    private readonly db: PrismaService,
    private readonly storage: SchoolMediaStorage,
    private readonly uploads: UploadsService,
  ) {}

  @Public()
  @Post('submit')
  @UseInterceptors(FileInterceptor('receipt', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  async submit(@Body() input: DonationInput, @Req() request: Request, @UploadedFile() file?: Express.Multer.File) {
    const address = request.ip || request.socket.remoteAddress || 'unknown';
    const now = Date.now();
    for (const [key, entry] of this.submissions) if (entry.expires <= now) this.submissions.delete(key);
    const window = this.submissions.get(address) ?? { expires: now + 60 * 60 * 1000, count: 0 };
    if (window.count >= 12 || (!this.submissions.has(address) && this.submissions.size >= 5000)) {
      throw new HttpException('Too many receipt submissions', 429);
    }
    this.submissions.set(address, { ...window, count: window.count + 1 });
    if (!file?.buffer?.length || Number(input.amount) <= 0) throw new BadRequestException();
    const campaign = await this.db.schoolContent.findFirst({
      where: { id: input.campaignId, kind: 'CAMPAIGN', published: true }, select: { id: true },
    });
    if (!campaign) throw new NotFoundException();
    const extension = file.mimetype === 'application/pdf' && file.buffer.subarray(0, 5).toString() === '%PDF-'
      ? '.pdf' : this.uploads.assertAcceptable(file);
    const id = randomUUID();
    const key = id + extension;
    await this.storage.save(key, file);
    try {
      const inserted = await this.db.$executeRaw`
        INSERT INTO "school_donation_receipts"
        ("id","campaignId","currency","amount","reference","sha256","objectKey","storage","mime")
        SELECT ${id}::uuid,"id",${input.currency},${input.amount}::numeric,${input.reference.toUpperCase()},
          ${createHash('sha256').update(file.buffer).digest('hex')},${key},${this.storage.provider},${file.mimetype}
        FROM "school_content" WHERE "id"=${campaign.id} AND "published" AND "kind"='CAMPAIGN'
        ON CONFLICT DO NOTHING
      `;
      if (!inserted) throw new ConflictException();
    } catch (error) {
      await this.storage.remove(this.storage.provider, key).catch(() => undefined);
      throw error;
    }
    return { status: 'PENDING' };
  }

  @Public()
  @Get('totals/:campaign')
  totals(@Param('campaign', ParseUUIDPipe) campaign: string) {
    return this.db.$queryRaw`
      SELECT r."currency", sum(r."amount")::text AS "amount"
      FROM "school_donation_receipts" r JOIN "school_content" c ON c."id"=r."campaignId"
      WHERE r."campaignId"=${campaign} AND r."status"='CONFIRMED' AND c."published" AND c."kind"='CAMPAIGN'
      GROUP BY r."currency" ORDER BY r."currency"
    `;
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('admin')
  @Header('Cache-Control', 'private, no-store')
  list() {
    return this.db.$queryRaw`
      SELECT r."id",r."currency",r."amount"::text AS "amount",r."reference",r."status",
        r."createdAt",r."reviewedAt", c."title"
      FROM "school_donation_receipts" r JOIN "school_content" c ON c."id"=r."campaignId"
      ORDER BY (r."status"='PENDING') DESC,r."createdAt" DESC,r."id" DESC LIMIT 200
    `;
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('admin/:id')
  async review(@Param('id', ParseUUIDPipe) id: string, @Body() input: DonationReview, @CurrentUser() user: { id: string }) {
    const updated = await this.db.$executeRaw`
      UPDATE "school_donation_receipts" SET "status"=${input.status}, "reviewedBy"=${user.id}, "reviewedAt"=CURRENT_TIMESTAMP
      WHERE "id"=${id}::uuid AND "status"='PENDING'
    `;
    if (!updated) throw new ConflictException();
    return { status: input.status };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('admin/:id/file')
  async file(@Param('id', ParseUUIDPipe) id: string, @Res() response: Response) {
    const [receipt] = await this.db.$queryRaw<{ objectKey: string; storage: string; mime: string }[]>`
      SELECT "objectKey","storage","mime" FROM "school_donation_receipts" WHERE "id"=${id}::uuid
    `;
    if (!receipt) throw new NotFoundException();
    const bytes = await this.storage.read(receipt.storage, receipt.objectKey);
    response.set({
      'Cache-Control': 'private, no-store',
      'Content-Type': receipt.mime,
      'Content-Disposition': 'attachment; filename="receipt.' + receipt.objectKey.split('.').pop() + '"',
      'X-Content-Type-Options': 'nosniff',
    }).send(bytes);
  }
}
