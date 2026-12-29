import {
  Body, Controller, Delete, Get, HttpCode, NotFoundException, Param,
  ParseUUIDPipe, Patch, Post, Query, BadRequestException,
} from '@nestjs/common';
import { Prisma, Role, SchoolContentKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsISO8601, IsOptional,
  IsString, IsUUID, isURL, MaxLength, MinLength, ValidateBy, ValidationOptions, IsIn,
  ArrayMinSize, IsInt, Min, Max, ValidateNested,
} from 'class-validator';
import { Public, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const statisticSources = ['students', 'teachers', 'circles', 'attendance', 'achievements', 'applications'] as const;
type StatisticSource = typeof statisticSources[number];
const urlOptions = { protocols: ['https'], require_protocol: true, disallow_auth: true };
const mediaFilePath = /^\/api\/school-media\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const admissionsPath = /^\/website\/apply-form\?id=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isMediaUrl = (value: unknown) => typeof value === 'string' && (mediaFilePath.test(value) || isURL(value, urlOptions));
const MediaUrl = (options?: ValidationOptions) => ValidateBy({
  name: 'mediaUrl',
  validator: {
    validate: isMediaUrl,
    defaultMessage: () => 'Use an HTTPS URL or a file from the school media library',
  },
}, options);
const ResourceUrl = () => ValidateBy({
  name: 'schoolResourceUrl',
  validator: {
    validate: (value, args) => isMediaUrl(value) || (
      (args?.object as SaveSchoolContentDto | undefined)?.kind === SchoolContentKind.PROGRAM
        && typeof value === 'string' && admissionsPath.test(value)
    ),
    defaultMessage: () => 'Use a media link or a program admission form',
  },
});

class SchoolQuestionDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(300) prompt!: string;
  @IsArray() @ArrayMinSize(3) @ArrayMaxSize(3)
  @IsString({ each: true }) @MinLength(1, { each: true }) @MaxLength(200, { each: true }) choices!: string[];
  @Transform(({ obj, key }) => obj[key]) @IsInt() @Min(0) @Max(2) correct!: number;
}

export class SaveSchoolContentDto {
  @IsOptional() @IsInt() @Min(0) @Max(100000) staffCount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) statisticValue?: number;
  @IsEnum(SchoolContentKind) kind!: SchoolContentKind;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(160) title!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(500) summary!: string;
  @Transform(trim) @IsString() @MaxLength(12000) body!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(80) category!: string;
  @IsOptional() @MaxLength(2048) @MediaUrl() imageUrl?: string | null;
  @IsOptional() @MaxLength(2048) @ResourceUrl() resourceUrl?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @MaxLength(2048, { each: true })
  @MediaUrl({ each: true }) images?: string[];
  @Transform(({ obj, key }) => obj[key]) @IsBoolean() published!: boolean;
  @IsOptional() @IsIn(statisticSources) statisticSource?: StatisticSource | null;
  @IsOptional() @IsISO8601({ strict: true }) startsAt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30)
  @ValidateNested({ each: true }) @Type(() => SchoolQuestionDto) questions?: SchoolQuestionDto[];
}

class ContentQuery {
  @IsEnum(SchoolContentKind) kind!: SchoolContentKind;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(160) q?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsUUID('4') section?: string;
}

@Controller('school-content')
export class SchoolContentController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('published')
  published(@Query() query: ContentQuery) {
    return this.list(query, false);
  }

  @Public()
  @Get('published/:id')
  async detail(@Param('id', ParseUUIDPipe) id: string) {
    const item = await this.prisma.schoolContent.findFirst({ where: { id, published: true } });
    if (!item || (item.kind === SchoolContentKind.NEWS && item.category.startsWith('section:')
      && !(await this.sectionExists(item.category.slice(8), false)))) throw new NotFoundException();
    const [content] = await this.resolveStatistics([item]);
    if (!item.resourceUrl || !mediaFilePath.test(item.resourceUrl)) return content;
    const resource = await this.prisma.schoolMedia.findFirst({
      where: { id: item.resourceUrl.split('/').at(-1), published: true, deletedAt: null }, select: { mime: true },
    });
    return { ...content, resourceMime: resource?.mime };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage')
  manage(@Query() query: ContentQuery) {
    return this.list(query, true);
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Post('manage')
  create(@Body() input: SaveSchoolContentDto) {
    const data = this.contentData(input);
    const write = () => this.withPublishedMedia(input, db => db.schoolContent.create({ data }));
    return this.withSection(input, write);
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('manage/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() input: SaveSchoolContentDto) {
    const data = this.contentData(input);
    return this.withSection(input, () => this.withPublishedMedia(input, async db => {
      const result = await db.schoolContent.updateMany({ where: { id, kind: input.kind }, data });
      if (!result.count) throw new NotFoundException();
      return { id };
    }));
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Delete('manage/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    const result = await this.prisma.schoolContent.deleteMany({ where: { id } });
    if (!result.count) throw new NotFoundException();
  }

  private withPublishedMedia<T>(input: SaveSchoolContentDto, write: (db: Prisma.TransactionClient) => Promise<T>) {
    const ids = [...new Set([input.imageUrl, ...(input.images ?? [])]
      .filter((value): value is string => typeof value === 'string' && mediaFilePath.test(value))
      .map(value => value.split('/').at(-1)!))];
    const resourceId = input.resourceUrl && mediaFilePath.test(input.resourceUrl) ? input.resourceUrl.split('/').at(-1) : null;
    if (!input.published || input.kind === SchoolContentKind.STAFF || (!ids.length && !resourceId)) return write(this.prisma);
    return this.prisma.$transaction(async db => {
      const media = await db.schoolMedia.updateMany({
        where: { id: { in: ids }, deletedAt: null, mime: { startsWith: 'image/' } },
        data: { published: true },
      });
      if (media.count !== ids.length) throw new BadRequestException('An image is unavailable in the media library');
      if (resourceId) {
        const resource = await db.schoolMedia.updateMany({ where: { id: resourceId, deletedAt: null }, data: { published: true } });
        if (!resource.count) throw new BadRequestException('The attachment is unavailable in the media library');
      }
      return write(db);
    });
  }

  private contentData(input: SaveSchoolContentDto): Prisma.SchoolContentCreateInput {
    const staff = input.kind === SchoolContentKind.STAFF;
    const startsAt = input.startsAt ? new Date(input.startsAt) : null;
    if ((input.kind === SchoolContentKind.EVENT && !startsAt) || (startsAt && Number.isNaN(startsAt.getTime()))) {
      throw new BadRequestException('A valid start date is required for events');
    }
    if (input.kind === SchoolContentKind.GAME && input.published && !input.questions?.length) {
      throw new BadRequestException('Add at least one question before publishing the game');
    }
    if (input.kind === SchoolContentKind.STAT && !input.statisticSource && (!Number.isInteger(input.statisticValue) || input.statisticValue! < 0 || input.statisticValue! > 2147483647)) {
      throw new BadRequestException('A manual statistic requires a numeric value');
    }
    return {
      kind: input.kind, title: input.title, summary: input.summary, body: input.body,
      category: input.category, published: input.published, startsAt,
      statisticSource: input.kind === SchoolContentKind.STAT ? input.statisticSource ?? null : null,
      imageUrl: staff ? null : input.imageUrl ?? null,
      resourceUrl: staff ? null : input.resourceUrl ?? null,
      images: staff ? [] : input.images ?? [],
      questions: input.kind === SchoolContentKind.GAME
        ? input.questions?.map(({ prompt, choices, correct }) => ({ prompt, choices, correct })) ?? []
        : staff && input.staffCount !== undefined ? { staffCount: input.staffCount }
          : input.kind === SchoolContentKind.STAT && !input.statisticSource && input.statisticValue !== undefined
            ? { statisticValue: input.statisticValue } : Prisma.DbNull,
    };
  }

  private async list(query: ContentQuery, drafts: boolean) {
    if (query.section && (query.kind !== SchoolContentKind.NEWS || !(await this.sectionExists(query.section, drafts)))) {
      return { items: [], categories: [] };
    }
    const scope: Prisma.SchoolContentWhereInput = {
      kind: query.kind, ...(drafts ? {} : { published: true }),
      ...(query.kind === SchoolContentKind.NEWS && { category: query.section ? 'section:' + query.section : { not: { startsWith: 'section:' } } }),
    };
    const [items, categories] = await this.prisma.$transaction([
      this.prisma.schoolContent.findMany({
        where: {
          ...scope,
          ...(query.category && !query.section && { AND: [{ category: query.category }] }),
          ...(query.q && {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { summary: { contains: query.q, mode: 'insensitive' } },
            ],
          }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 100,
      }),
      this.prisma.schoolContent.findMany({
        where: scope, select: { category: true }, distinct: ['category'], orderBy: { category: 'asc' },
      }),
    ]);
    return { items: query.kind !== SchoolContentKind.STAT ? items : await this.resolveStatistics(items), categories: categories.map(row => row.category) };
  }

  private async sectionExists(id: string, drafts: boolean) {
    const configuration = await this.prisma.schoolSiteConfiguration.findUnique({ where: { id: 1 } });
    const config = (drafts ? configuration?.draft : configuration?.published) as Prisma.JsonObject | undefined;
    return Array.isArray(config?.sections) && config.sections.some(section => {
      const entry = section as Prisma.JsonObject | null;
      return entry?.id === id && (drafts || entry.visible === true);
    });
  }

  private withSection<T>(input: SaveSchoolContentDto, write: () => Promise<T>) {
    if (!input.category.startsWith('section:')) return write();
    return this.sectionExists(input.category.slice(8), true).then(exists => {
      if (!exists || input.kind !== SchoolContentKind.NEWS) throw new BadRequestException('Content section not found');
      return write();
    });
  }

  private async resolveStatistics<T extends { kind: SchoolContentKind; statisticSource: string | null; questions?: Prisma.JsonValue; summary?: string }>(items: T[]) {
    const count = {
      students: () => this.prisma.student.count({ where: { deletedAt: null, isApproved: true, status: 'ACTIVE' } }),
      teachers: () => this.prisma.user.count({ where: { deletedAt: null, isActive: true, role: Role.TEACHER, teacher: { isActive: true, deletedAt: null } } }),
      circles: () => this.prisma.circle.count({ where: { deletedAt: null, isActive: true } }),
      attendance: () => this.prisma.attendance.count({ where: { status: { in: ['PRESENT', 'LATE'] } } }),
      achievements: () => this.prisma.schoolContent.count({ where: { kind: 'ACHIEVEMENT', published: true } }),
      applications: () => this.prisma.schoolAdmissionApplication.count(),
    };
    const sources = statisticSources.filter(source => items.some(item => item.kind === 'STAT' && item.statisticSource === source));
    const totals = sources.length ? await this.prisma.$transaction(sources.map(source => count[source]())) : [];
    const values = new Map<string, number>(sources.map((source, index) => [source, totals[index]]));
    return items.map(item => {
      if (item.kind !== SchoolContentKind.STAT) return item;
      if (item.statisticSource) return { ...item, statisticValue: values.get(item.statisticSource) ?? null };
      const metadata = item.questions;
      const stored = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.statisticValue : null;
      // Older records may have stored a plain number in the summary. Never invent a value.
      const legacy = item.summary?.trim().replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
      const manual = typeof stored === 'number' ? stored : legacy && /^\d+$/.test(legacy) ? Number(legacy) : null;
      return { ...item, statisticValue: typeof manual === 'number' && Number.isSafeInteger(manual) && manual >= 0 && manual <= 2147483647 ? manual : null };
    });
  }
}
