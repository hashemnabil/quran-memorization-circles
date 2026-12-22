import { Body, Controller, Delete, Get, HttpException, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Equals, IsEmail, IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { AuthUser, CurrentUser, Public, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { PublicTicketDto, QueryTicketsDto, ReplyTicketDto, UpdateTicketDto } from './dto/support.dto';
import { SupportService } from './support.service';
import { SchoolNewsletterService } from './school-newsletter.service';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const publicReview = { id: true, displayName: true, body: true, rating: true, createdAt: true } as const;

class ReviewDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) displayName!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) body!: string;
  @IsInt() @Min(1) @Max(5) rating!: number;
}
class ReviewStatusDto {
  @IsIn(['PUBLISHED', 'REJECTED', 'PENDING']) status!: string;
}
class TokenDto {
  @IsUUID('4') token!: string;
}
class NewsletterDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail() @MaxLength(160) email!: string;
  @Transform(({ obj, key }) => obj[key]) @Equals(true) consent!: true;
}
class NewsletterCampaignDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(160) subject!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(15000) body!: string;
}

@Controller('school-services')
export class SchoolServicesController {
  private readonly activity = new Map<string, { startedAt: number; count: number }>();

  constructor(private readonly prisma: PrismaService, private readonly support: SupportService, private readonly newsletter: SchoolNewsletterService) {}

  private limit(req: Request, scope: string, max: number) {
    const now = Date.now();
    const key = scope + ':' + (req.ip ?? req.socket.remoteAddress ?? 'unknown');
    const old = this.activity.get(key);
    if (old && now - old.startedAt < 60_000) {
      if (old.count >= max) throw new HttpException('يرجى المحاولة بعد دقيقة', 429);
      old.count++;
      return;
    }
    if (this.activity.size >= 5000) {
      for (const [id, activity] of this.activity) if (now - activity.startedAt >= 60_000) this.activity.delete(id);
      if (this.activity.size >= 5000) throw new HttpException('يرجى المحاولة بعد دقيقة', 429);
    }
    this.activity.set(key, { startedAt: now, count: 1 });
  }

  @Public() @Post('contact')
  contact(@Body() body: PublicTicketDto, @Req() req: Request) {
    return this.support.createPublic(body, req.ip ?? req.socket.remoteAddress ?? 'unknown', 'WEBSITE_CONTACT');
  }
  @Public() @Post('support')
  report(@Body() body: PublicTicketDto, @Req() req: Request) {
    return this.support.createPublic(body, req.ip ?? req.socket.remoteAddress ?? 'unknown', 'WEBSITE_SUPPORT');
  }
  @Public() @Post('support/status')
  async ticketStatus(@Body() body: TokenDto, @Req() req: Request) {
    this.limit(req, 'tracking', 30);
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { publicTrackingId: body.token, deletedAt: null },
      select: {
        status: true,
        messages: {
          where: { isInternal: false },
          select: { body: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 30,
        },
      },
    });
    if (!ticket) throw new NotFoundException();
    return ticket;
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Get('admin/support')
  async tickets(@CurrentUser() user: AuthUser) {
    const requests = await Promise.all(['WEBSITE_CONTACT', 'WEBSITE_SUPPORT'].map(category =>
      this.support.findAll({ ...user, role: Role.ADMIN }, Object.assign(new QueryTicketsDto(), { category, limit: 50 })),
    ));
    return requests.flatMap(result => result.data).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }
  private async websiteTicket(id: string) {
    const record = await this.prisma.supportTicket.findFirst({
      where: { id, category: { in: ['WEBSITE_CONTACT', 'WEBSITE_SUPPORT'] }, deletedAt: null }, select: { id: true },
    });
    if (!record) throw new NotFoundException();
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Get('admin/support/:id')
  async ticket(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.websiteTicket(id);
    return this.support.findOne({ ...user, role: Role.ADMIN }, id);
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Post('admin/support/:id/reply')
  async reply(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReplyTicketDto) {
    await this.websiteTicket(id);
    return this.support.reply({ ...user, role: Role.ADMIN }, id, body);
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Patch('admin/support/:id')
  async updateTicket(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateTicketDto) {
    await this.websiteTicket(id);
    return this.support.update({ ...user, role: Role.ADMIN }, id, { status: body.status });
  }

  @Public() @Get('reviews')
  reviews() {
    return this.prisma.publicSchoolReview.findMany({
      where: { status: 'PUBLISHED' }, select: publicReview, orderBy: { createdAt: 'desc' }, take: 100,
    });
  }
  @Public() @Post('reviews')
  async submitReview(@Body() body: ReviewDto, @Req() req: Request) {
    this.limit(req, 'review', 3);
    await this.prisma.publicSchoolReview.create({ data: body });
    return { accepted: true };
  }
  @Public() @Post('reviews/:id/report')
  async flagReview(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.limit(req, 'review-report', 3);
    await this.prisma.publicSchoolReview.updateMany({ where: { id, status: 'PUBLISHED' }, data: { reports: { increment: 1 } } });
    return { accepted: true };
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Get('admin/reviews')
  allReviews() {
    return this.prisma.publicSchoolReview.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Patch('admin/reviews/:id')
  async moderate(@Param('id', ParseUUIDPipe) id: string, @Body() body: ReviewStatusDto) {
    const result = await this.prisma.publicSchoolReview.updateMany({ where: { id }, data: { status: body.status } });
    if (!result.count) throw new NotFoundException();
    return { id };
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Delete('admin/reviews/:id')
  async deleteReview(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.publicSchoolReview.deleteMany({ where: { id } });
    return { accepted: true };
  }

  @Public() @Post('verify')
  async verify(@Body() body: TokenDto, @Req() req: Request) {
    this.limit(req, 'certificate', 30);
    const record = await this.prisma.certificateRecord.findUnique({
      where: { publicVerificationId: body.token },
      select: { kind: true, issuedAt: true, publicVerificationRevokedAt: true },
    });
    if (!record) return { status: 'UNKNOWN' };
    if (record.publicVerificationRevokedAt) return { status: 'REVOKED' };
    return { status: 'VALID', kind: record.kind, issuedAt: record.issuedAt };
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Get('admin/certificates')
  certificates() {
    return this.prisma.certificateRecord.findMany({
      select: { id: true, title: true, kind: true, issuedAt: true, publicVerificationId: true, publicVerificationRevokedAt: true },
      orderBy: { issuedAt: 'desc' }, take: 100,
    });
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Post('admin/certificates/:id')
  async activateCertificate(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.certificateRecord.updateMany({
      where: { id, OR: [{ publicVerificationId: null }, { publicVerificationRevokedAt: { not: null } }] },
      data: { publicVerificationId: randomUUID(), publicVerificationRevokedAt: null },
    });
    const record = await this.prisma.certificateRecord.findUnique({ where: { id }, select: { publicVerificationId: true } });
    if (!record) throw new NotFoundException();
    return record;
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Delete('admin/certificates/:id')
  async revokeCertificate(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.certificateRecord.updateMany({ where: { id }, data: { publicVerificationRevokedAt: new Date() } });
    return { id };
  }

  @Public() @Get('newsletter/status')
  newsletterStatus() {
    return { enabled: this.newsletter.isEnabled() };
  }

  @Public() @Post('newsletter')
  async subscribe(@Body() body: NewsletterDto, @Req() req: Request) {
    if (!this.newsletter.isEnabled()) throw new ServiceUnavailableException('Newsletter registration is unavailable');
    this.limit(req, 'subscribe', 3);
    const candidate = randomUUID();
    const expires = new Date(Date.now() + 3600000);
    const subscription = await this.prisma.schoolNewsletterSubscription.upsert({
      where: { email: body.email }, update: {},
      create: { email: body.email, unsubscribeToken: randomUUID() },
    });
    if (subscription.confirmedAt && !subscription.unsubscribedAt) return { accepted: true };
    const updated = await this.prisma.schoolNewsletterSubscription.updateMany({
      where: { id: subscription.id, AND: [
        { OR: [{ confirmedAt: null }, { unsubscribedAt: { not: null } }] },
        { OR: [{ confirmationExpiresAt: null }, { confirmationExpiresAt: { lte: new Date() } }] },
      ] },
      data: { confirmationToken: candidate, confirmationExpiresAt: expires },
    });
    if (updated.count) {
      try { await this.newsletter.confirmation(body.email, candidate); }
      catch (error) {
        await this.prisma.schoolNewsletterSubscription.updateMany({
          where: { id: subscription.id, confirmationToken: candidate },
          data: { confirmationToken: null, confirmationExpiresAt: null },
        });
        throw error;
      }
    }
    return { accepted: true };
  }

  @Public() @Post('newsletter/confirm')
  async confirmNewsletter(@Body() body: TokenDto, @Req() req: Request) {
    this.limit(req, 'newsletter-confirm', 10);
    const result = await this.prisma.schoolNewsletterSubscription.updateMany({
      where: { confirmationToken: body.token, confirmationExpiresAt: { gt: new Date() } },
      data: { confirmedAt: new Date(), unsubscribedAt: null, confirmationToken: null, confirmationExpiresAt: null },
    });
    if (!result.count) throw new NotFoundException();
    return { confirmed: true };
  }

  @Roles(Role.ADMIN, Role.FOUNDER) @Get('admin/newsletter-campaigns')
  campaigns() {
    return this.prisma.schoolNewsletterCampaign.findMany({
      select: { id: true, subject: true, createdAt: true }, take: 50, orderBy: { createdAt: 'desc' },
    });
  }

  @Roles(Role.ADMIN, Role.FOUNDER) @Post('admin/newsletter-campaigns')
  createCampaign(@Body() body: NewsletterCampaignDto) {
    return this.prisma.schoolNewsletterCampaign.create({ data: { subject: body.subject, body: body.body } });
  }

  @Roles(Role.ADMIN, Role.FOUNDER) @Post('admin/newsletter-campaigns/:id/send')
  async sendCampaign(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.limit(req, 'newsletter-dispatch', 6);
    return this.newsletter.dispatch(id);
  }
  @Public() @Post('newsletter/unsubscribe')
  async unsubscribe(@Body() body: TokenDto, @Req() req: Request) {
    this.limit(req, 'unsubscribe', 10);
    await this.prisma.schoolNewsletterSubscription.updateMany({
      where: { unsubscribeToken: body.token, unsubscribedAt: null }, data: { unsubscribedAt: new Date() },
    });
    return { accepted: true };
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Get('admin/newsletter')
  subscribers() {
    return this.prisma.schoolNewsletterSubscription.findMany({
      select: { id: true, email: true, subscribedAt: true, unsubscribedAt: true, confirmedAt: true },
      orderBy: { subscribedAt: 'desc' }, take: 100,
    });
  }
  @Roles(Role.ADMIN, Role.FOUNDER) @Delete('admin/newsletter/:id')
  async removeSubscriber(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.schoolNewsletterSubscription.updateMany({
      where: { id, unsubscribedAt: null }, data: { unsubscribedAt: new Date() },
    });
    return { accepted: true };
  }
}
