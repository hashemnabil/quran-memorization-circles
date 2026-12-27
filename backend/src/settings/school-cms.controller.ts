import { BadRequestException, Body, ConflictException, Controller, Get, Patch, Post } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Public, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

const homeBlocks = ['hero', 'stats', 'services', 'about', 'programs', 'news', 'achievements', 'events', 'gallery', 'reviews', 'donate', 'contact'];
const navigationLinks = ['home', 'about', 'programs', 'news', 'achievements', 'kids', 'services', 'contact'];
const publicPages = ['about', 'programs', 'staff', 'news', 'events', 'gallery', 'achievements', 'reviews', 'kids', 'library', 'donate', 'services', 'apply', 'track', 'verify', 'contact', 'support', 'privacy'];
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const booleanValue = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key];

class NavigationSetting {
  @IsIn(navigationLinks) route!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) label!: string;
  @Transform(booleanValue) @IsBoolean() visible!: boolean;
}

class PageVisibilitySetting {
  @IsIn(publicPages) route!: string;
  @Transform(booleanValue) @IsBoolean() visible!: boolean;
}

class HomeBlockSetting {
  @IsIn(homeBlocks) id!: string;
  @Transform(booleanValue) @IsBoolean() visible!: boolean;
}

class SiteConfigRevision {
  @IsInt() @Min(0) revision!: number;
}

class ContentSection {
  @IsUUID('4') id!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(100) title!: string;
  @Transform(trim) @IsString() @MaxLength(500) description!: string;
  @Transform(booleanValue) @IsBoolean() visible!: boolean;
}

class SocialLink {
  @IsIn(['whatsapp', 'facebook', 'instagram', 'tiktok', 'x', 'youtube', 'telegram', 'other']) platform!: string;
  @Transform(trim) @IsString() @MaxLength(60) label!: string;
  @Transform(trim) @MaxLength(500) @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true }) url!: string;
}

class SiteConfigDraft extends SiteConfigRevision {
  @IsOptional() @IsArray() @ArrayMaxSize(publicPages.length) @ValidateNested({ each: true })
  @Type(() => PageVisibilitySetting) pageVisibility?: PageVisibilitySetting[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true })
  @Type(() => SocialLink) socialLinks?: SocialLink[];
  @IsOptional() @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true })
  @Type(() => ContentSection) sections?: ContentSection[];
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @Transform(trim) @IsString() @MaxLength(140) tagline!: string;
  @Transform(trim) @IsString() @MaxLength(160) title!: string;
  @Transform(trim) @IsString() @MaxLength(300) description!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) heroTitle?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) heroText?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) aboutText?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) contactAddress?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) contactEmail?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) contactPhone?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) footerText?: string;
  @IsOptional() @IsString() @MaxLength(60) primaryActionLabel?: string;
  @IsOptional() @IsString() @MaxLength(60) secondaryActionLabel?: string;
  @IsOptional() @IsIn(['apply', 'programs', 'contact', 'services', 'donate']) primaryActionRoute?: string;
  @IsOptional() @IsIn(['apply', 'programs', 'contact', 'services', 'donate']) secondaryActionRoute?: string;
  @IsOptional() @IsUUID() logoMediaId?: string | null;
  @IsOptional() @IsUUID() heroMediaId?: string | null;
  @IsArray() @ArrayMaxSize(navigationLinks.length) @ValidateNested({ each: true })
  @Type(() => NavigationSetting) navigation!: NavigationSetting[];
  @IsArray() @ArrayMaxSize(homeBlocks.length) @ValidateNested({ each: true })
  @Type(() => HomeBlockSetting) blocks!: HomeBlockSetting[];
}

@Controller('school-cms')
export class SchoolCmsController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('published')
  async publicConfiguration() {
    const item = await this.prisma.schoolSiteConfiguration.findUnique({ where: { id: 1 }, select: { published: true } });
    return item?.published ?? {};
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage')
  async managementConfiguration() {
    const item = await this.prisma.schoolSiteConfiguration.findUnique({ where: { id: 1 } });
    return item ?? { revision: 0, draft: {}, published: {} };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('dashboard')
  async dashboard() {
    const [content, files, forms, tickets, reviews] = await this.prisma.$transaction([
      this.prisma.schoolContent.count({ where: { published: true } }),
      this.prisma.schoolMedia.count({ where: { deletedAt: null } }),
      this.prisma.schoolAdmissionForm.count(),
      this.prisma.supportTicket.count({ where: { status: 'OPEN' } }),
      this.prisma.publicSchoolReview.count({ where: { status: 'PENDING' } }),
    ]);
    return { 'مواد منشورة': content, 'ملفات الوسائط': files, 'نماذج الالتحاق': forms, 'تذاكر مفتوحة': tickets, 'آراء معلقة': reviews };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('manage')
  async save(@Body() { revision, name, tagline, title, description, navigation, blocks, logoMediaId, heroMediaId, ...copy }: SiteConfigDraft) {
    if ((copy.sections && new Set(copy.sections.map(item => item.id)).size !== copy.sections.length)
      || (copy.pageVisibility && new Set(copy.pageVisibility.map(item => item.route)).size !== copy.pageVisibility.length)
      || new Set(navigation.map(item => item.route)).size !== navigation.length
      || new Set(blocks.map(item => item.id)).size !== blocks.length) throw new BadRequestException('Duplicate site configuration item');
    await this.validateImages([logoMediaId, heroMediaId]);
    const draft = { ...copy, name, tagline, title, description, navigation, blocks, logoMediaId: logoMediaId ?? null, heroMediaId: heroMediaId ?? null } as unknown as Prisma.InputJsonObject;
    await this.prisma.schoolSiteConfiguration.upsert({ where: { id: 1 }, create: {}, update: {} });
    const result = await this.prisma.schoolSiteConfiguration.updateMany({
      where: { id: 1, revision }, data: { revision: { increment: 1 }, draft },
    });
    if (!result.count) throw new ConflictException('Site draft changed. Reload before saving.');
    return { revision: revision + 1, draft };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Post('publish')
  async publish(@Body() { revision }: SiteConfigRevision) {
    const row = await this.prisma.schoolSiteConfiguration.findUnique({ where: { id: 1 } });
    if (!row || row.revision !== revision) throw new ConflictException('Site draft changed. Reload before publishing.');
    const draft = row.draft as Prisma.JsonObject;
    await this.validateImages([draft.logoMediaId, draft.heroMediaId]);
    const result = await this.prisma.schoolSiteConfiguration.updateMany({
      where: { id: 1, revision },
      data: { revision: { increment: 1 }, published: row.draft as Prisma.InputJsonValue },
    });
    if (!result.count) throw new ConflictException('Site draft changed. Reload before publishing.');
    return { revision: revision + 1 };
  }
  private async validateImages(values: unknown[]) {
    const ids = [...new Set(values.filter((value): value is string => typeof value === 'string'))];
    if (!ids.length) return;
    const count = await this.prisma.schoolMedia.count({
      where: { id: { in: ids }, published: true, deletedAt: null, mime: { startsWith: 'image/' } },
    });
    if (count !== ids.length) throw new BadRequestException('Select published images from the media library');
  }
}
