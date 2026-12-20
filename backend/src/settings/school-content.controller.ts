import {
  Body, Controller, Delete, Get, HttpCode, NotFoundException, Param,
  ParseUUIDPipe, Patch, Post, Query, BadRequestException,
} from '@nestjs/common';
import { Prisma, Role, SchoolContentKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsISO8601, IsOptional,
  IsString, isURL, MaxLength, MinLength, ValidateBy, ValidationOptions, IsIn,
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
    if (!item) throw new NotFoundException();
    return (await this.resolveStatistics([item]))[0];
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage')
  manage(@Query() query: ContentQuery) {
    return this.list(query, true);
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Post('manage')
  create(@Body() input: SaveSchoolContentDto) {
    return this.prisma.schoolContent.create({ data: this.contentData(input) });
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('manage/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() input: SaveSchoolContentDto) {
    const result = await this.prisma.schoolContent.updateMany({
      where: { id, kind: input.kind },
      data: this.contentData(input),
    });
    if (!result.count) throw new NotFoundException();
    return { id };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Delete('manage/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    const result = await this.prisma.schoolContent.deleteMany({ where: { id } });
    if (!result.count) throw new NotFoundException();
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
    return {
      kind: input.kind, title: input.title, summary: input.summary, body: input.body,
      category: input.category, published: input.published, startsAt,
      statisticSource: input.kind === SchoolContentKind.STAT ? input.statisticSource ?? null : null,
      imageUrl: staff ? null : input.imageUrl ?? null,
      resourceUrl: staff ? null : input.resourceUrl ?? null,
      images: staff ? [] : input.images ?? [],
      questions: input.kind === SchoolContentKind.GAME
        ? input.questions?.map(({ prompt, choices, correct }) => ({ prompt, choices, correct })) ?? []
        : Prisma.DbNull,
    };
  }

  private async list(query: ContentQuery, drafts: boolean) {
    const scope: Prisma.SchoolContentWhereInput = { kind: query.kind, ...(drafts ? {} : { published: true }) };
    const [items, categories] = await this.prisma.$transaction([
      this.prisma.schoolContent.findMany({
        where: {
          ...scope,
          ...(query.category && { category: query.category }),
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
    return { items: drafts || query.kind !== SchoolContentKind.STAT ? items : await this.resolveStatistics(items), categories: categories.map(row => row.category) };
  }

  private async resolveStatistics<T extends { kind: SchoolContentKind; statisticSource: string | null }>(items: T[]) {
    const count = {
      students: () => this.prisma.student.count({ where: { deletedAt: null, isApproved: true, status: 'ACTIVE' } }),
      teachers: () => this.prisma.user.count({ where: { deletedAt: null, isActive: true, role: Role.TEACHER, teacher: { isActive: true, deletedAt: null } } }),
      circles: () => this.prisma.circle.count({ where: { deletedAt: null, isActive: true } }),
      attendance: () => this.prisma.attendance.count({ where: { status: { in: ['PRESENT', 'LATE'] } } }),
      achievements: () => this.prisma.schoolContent.count({ where: { kind: 'ACHIEVEMENT', published: true } }),
      applications: () => this.prisma.schoolAdmissionApplication.count(),
    };
    const sources = statisticSources.filter(source => items.some(item => item.kind === 'STAT' && item.statisticSource === source));
    if (sources.length === 0) return items;
    const totals = await this.prisma.$transaction(sources.map(source => count[source]()));
    const values = new Map<string, number>(sources.map((source, index) => [source, totals[index]]));
    return items.map(item => item.kind === 'STAT' && item.statisticSource && values.has(item.statisticSource)
      ? { ...item, statisticValue: values.get(item.statisticSource) }
      : item);
  }
}
