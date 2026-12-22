import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SchoolContentKind } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { SaveSchoolContentDto, SchoolContentController } from './school-content.controller';

const valid = {
  kind: SchoolContentKind.NEWS, title: ' Announcement ', summary: 'Summary', body: '',
  category: 'School', published: false,
};

test('validates content fields and rejects non-HTTPS media links', async () => {
  const input = plainToInstance(SaveSchoolContentDto, valid);
  assert.equal(input.title, 'Announcement');
  assert.deepEqual(await validate(input), []);
  const invalid = plainToInstance(SaveSchoolContentDto, {
    ...valid, title: ' ', imageUrl: 'javascript:alert(1)', images: ['http://example.org/photo.jpg'], published: 'true',
  });
  const errors = await validate(invalid);
  assert.deepEqual(errors.map(error => error.property).sort(), ['imageUrl', 'images', 'published', 'title']);
});

test('public listing and detail constrain visibility before reading content', async () => {
  const filters: unknown[] = [];
  const controller = new SchoolContentController({
    schoolContent: {
      findMany: ({ where }: { where: unknown }) => { filters.push(where); return Promise.resolve([]); },
      findFirst: ({ where }: { where: unknown }) => { filters.push(where); return Promise.resolve(null); },
    },
    $transaction: (reads: Promise<unknown>[]) => Promise.all(reads),
  } as unknown as PrismaService);
  assert.deepEqual(await controller.published({ kind: SchoolContentKind.NEWS, category: 'School' }), { items: [], categories: [] });
  await assert.rejects(controller.detail('draft'), NotFoundException);
  assert.deepEqual(filters, [
    { kind: 'NEWS', published: true, category: { not: { startsWith: 'section:' } }, AND: [{ category: 'School' }] },
    { kind: 'NEWS', published: true, category: { not: { startsWith: 'section:' } } },
    { id: 'draft', published: true },
  ]);
});

test('requires an event date and treats missing mutation targets as not found', async () => {
  const controller = new SchoolContentController({
    schoolContent: {
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => ({ count: 0 }),
    },
  } as unknown as PrismaService);
  assert.throws(() => controller.create({ ...valid, kind: SchoolContentKind.EVENT }), BadRequestException);
  await assert.rejects(controller.update('missing', valid), NotFoundException);
  await assert.rejects(controller.remove('missing'), NotFoundException);
});

test('validates school media paths without allowing arbitrary relative URLs', async () => {
  const imageUrl = '/api/school-media/files/944fa53a-29cb-4f99-adee-261814c432bc';
  const accepted = plainToInstance(SaveSchoolContentDto, { ...valid, imageUrl, images: [imageUrl] });
  assert.deepEqual(await validate(accepted), []);
  const invalid = plainToInstance(SaveSchoolContentDto, {
    ...valid, resourceUrl: '//example.org/a', images: [imageUrl + '?download=1'],
  });
  assert.deepEqual((await validate(invalid)).map(error => error.property).sort(), ['images', 'resourceUrl']);
});

test('accepts direct admission form links only on programs', async () => {
  const resourceUrl = '/website/apply-form?id=944fa53a-29cb-4f99-adee-261814c432bc';
  const program = plainToInstance(SaveSchoolContentDto, { ...valid, kind: SchoolContentKind.PROGRAM, resourceUrl });
  assert.deepEqual(await validate(program), []);
  const news = plainToInstance(SaveSchoolContentDto, { ...valid, resourceUrl });
  assert.equal((await validate(news))[0]?.property, 'resourceUrl');
});

test('specialization content does not store media or links submitted to the endpoint', async () => {
  const captured: unknown[] = [];
  const controller = new SchoolContentController({
    schoolContent: { create: async ({ data }: { data: unknown }) => { captured.push(data); } },
  } as unknown as PrismaService);
  await controller.create({
    ...valid, kind: SchoolContentKind.STAFF,
    imageUrl: 'https://example.org/image.png', resourceUrl: 'https://example.org/person',
    images: ['https://example.org/image.png'],
  });
  assert.deepEqual(
    captured.map(data => {
      const { imageUrl, resourceUrl, images } = data as SaveSchoolContentDto;
      return { imageUrl, resourceUrl, images };
    }),
    [{ imageUrl: null, resourceUrl: null, images: [] }],
  );
});

test('requires playable questions before publishing a game and validates each answer index', async () => {
  const controller = new SchoolContentController({
    schoolContent: { create: () => assert.fail('Invalid games must not be stored') },
  } as unknown as PrismaService);
  assert.throws(() => controller.create({ ...valid, kind: SchoolContentKind.GAME, published: true }), BadRequestException);
  const input = plainToInstance(SaveSchoolContentDto, {
    ...valid, kind: SchoolContentKind.GAME,
    questions: [{ prompt: 'A question', choices: ['A', 'B', 'C'], correct: 3 }],
  });
  assert.equal((await validate(input))[0]?.property, 'questions');
});

test('public statistics resolve only published entries; administrators see current counts and manual values', async () => {
  const automatic = { kind: SchoolContentKind.STAT, statisticSource: 'students', published: true };
  const manual = { kind: SchoolContentKind.STAT, statisticSource: null, published: true, summary: 'نص وصفي', questions: { statisticValue: 42 } };
  let counts = 0;
  const controller = new SchoolContentController({
    schoolContent: {
      findMany: ({ where, distinct }: { where: { published?: boolean }; distinct?: string[] }) => {
        if (distinct) return Promise.resolve([]);
        return Promise.resolve(where.published ? [automatic, manual] : [automatic, manual, { ...automatic, published: false, statisticSource: 'attendance' }]);
      },
    },
    attendance: { count: async () => 13 },
    student: {
      count: ({ where }: { where: unknown }) => {
        counts++;
        assert.deepEqual(where, { deletedAt: null, isApproved: true, status: 'ACTIVE' });
        return Promise.resolve(0);
      },
    },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  } as unknown as PrismaService);
  const managed = await controller.manage({ kind: SchoolContentKind.STAT });
  assert.equal(counts, 1);
  assert.equal((managed.items[1] as any).statisticValue, 42);
  assert.equal((managed.items[2] as any).statisticValue, 13);
  const result = await controller.published({ kind: SchoolContentKind.STAT });
  assert.deepEqual(result.items, [{ ...automatic, statisticValue: 0 }, { ...manual, statisticValue: 42 }]);
  assert.equal(counts, 2);
});

test('manual statistic accepts zero, rejects omitted values and stores the number separately from text', async () => {
  const writes: any[] = [];
  const controller = new SchoolContentController({
    schoolContent: { create: async ({ data }: { data: unknown }) => { writes.push(data); return data; } },
  } as unknown as PrismaService);
  const input = { ...valid, kind: SchoolContentKind.STAT, statisticSource: null };
  assert.throws(() => controller.create(input), BadRequestException);
  assert.deepEqual(await validate(plainToInstance(SaveSchoolContentDto, { ...input, statisticValue: 0 })), []);
  assert.equal((await validate(plainToInstance(SaveSchoolContentDto, { ...input, statisticValue: -1 })))[0]?.property, 'statisticValue');
  await controller.create({ ...input, statisticValue: 0 });
  assert.deepEqual(writes[0].questions, { statisticValue: 0 });
});
