import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpCode, HttpException, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { Public, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolMediaStorage } from '../uploads/school-storage.service';

const kinds = ['text', 'tel', 'email', 'date', 'textarea', 'select', 'attachment'] as const;
const statuses = ['NEW', 'REVIEW', 'ACCEPTED', 'REJECTED'] as const;
const formKinds = ['MEMORIZATION', 'COURSE', 'CONTEST', 'PROGRAM'] as const;
type Field = { key: string; label: string; type: typeof kinds[number]; required: boolean; options: string[] };
type Form = { id: string; title: string; summary: string; fields: Field[]; open: boolean; kind: string; capacity: number | null; waitlist: boolean; opensOn: Date | null; closesOn: Date | null };
type Application = { id: string; formId: string; title: string; answers: {label: string; value: string}[]; status: string; instruction: string; internalNote: string; createdAt: Date };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('بيانات الطلب غير صالحة');
  return value as Record<string, unknown>;
}

function label(value: unknown, limit: number, required = true) {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) {
    throw new BadRequestException('راجع الحقول المطلوبة وطول النص');
  }
  return value.trim();
}

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function optionalDate(value: unknown) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !validDate(value)) throw new BadRequestException('تاريخ التسجيل غير صالح');
  return value;
}

export function parseAdmissionForm(input: unknown) {
  const value = object(input);
  if (typeof value.open !== 'boolean' || !Array.isArray(value.fields) || !value.fields.length || value.fields.length > 20) {
    throw new BadRequestException('يجب أن يتضمن النموذج من حقل واحد إلى 20 حقلاً');
  }
  const kind = (value.kind ?? 'PROGRAM') as typeof formKinds[number];
  const capacity = value.capacity ?? null;
  const waitlist = value.waitlist ?? false;
  const opensOn = optionalDate(value.opensOn);
  const closesOn = optionalDate(value.closesOn);
  if (!formKinds.includes(kind) || typeof waitlist !== 'boolean' ||
    (capacity !== null && (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 10000)) ||
    (opensOn && closesOn && opensOn > closesOn)) throw new BadRequestException('إعدادات فترة التسجيل أو السعة غير صالحة');
  const keys = new Set<string>();
  const fields = value.fields.map(raw => {
    const field = object(raw);
    const key = label(field.key, 40);
    const type = field.type as Field['type'];
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(key) || keys.has(key) || !kinds.includes(type) || typeof field.required !== 'boolean') {
      throw new BadRequestException('تعريف أحد الحقول غير صالح');
    }
    keys.add(key);
    let options: string[] = [];
    if (type === 'select') {
      if (!Array.isArray(field.options) || !field.options.length || field.options.length > 25) throw new BadRequestException('خيارات القائمة غير صالحة');
      options = field.options.map(option => label(option, 100));
      if (new Set(options).size !== options.length) throw new BadRequestException('لا تكرر خيارات القائمة');
    }
    return { key, label: label(field.label, 120), type, required: field.required, options };
  });
  if (fields.filter(field => field.type === 'attachment').length > 1) throw new BadRequestException('يُسمح بحقل وثيقة واحد لكل نموذج');
  return { title: label(value.title, 160), summary: label(value.summary, 500, false), fields, open: value.open, kind, capacity, waitlist, opensOn, closesOn };
}

export function parseAdmissionAnswers(fields: Field[], input: unknown) {
  const values = object(input);
  const answerFields = fields.filter(field => field.type !== 'attachment');
  const keys = new Set(answerFields.map(field => field.key));
  if (Object.keys(values).some(key => !keys.has(key))) throw new BadRequestException('أُضيف حقل غير معتمد في النموذج');
  return answerFields.map(field => {
    const value = label(values[field.key] ?? '', field.type === 'textarea' ? 2000 : 250, field.required);
    if (value && (
      (field.type === 'select' && !field.options.includes(value)) ||
      (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) ||
      (field.type === 'tel' && !/^\+?[\d\s().-]{6,25}$/.test(value)) ||
      (field.type === 'date' && !validDate(value))
    )) throw new BadRequestException('قيمة أحد الحقول غير صالحة');
    return { label: field.label, value };
  });
}

function checkAttachment(fields: Field[], provided: boolean) {
  const field = fields.find(item => item.type === 'attachment');
  if (provided && !field) throw new BadRequestException('هذا النموذج لا يقبل مرفقات');
  if (!provided && field?.required) throw new BadRequestException('إرفاق الوثيقة مطلوب في هذا النموذج');
}

@Controller('school-admissions')
export class SchoolAdmissionsController {
  private readonly publicRequests = new Map<string, { count: number; expires: number }>();
  constructor(private readonly prisma: PrismaService, private readonly storage: SchoolMediaStorage) {}

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage/applications/:id/attachment')
  async attachment(@Param('id', ParseUUIDPipe) id: string, @Res() response: Response) {
    const [file] = await this.prisma.$queryRaw<{attachmentKey: string; attachmentStorage: string}[]>`
      SELECT "attachmentKey", "attachmentStorage" FROM school_admission_applications WHERE id=${id} AND "attachmentKey" IS NOT NULL`;
    if (!file) throw new NotFoundException();
    const bytes = await this.storage.read(file.attachmentStorage, file.attachmentKey);
    response.set({
      'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="admission-document.pdf"', 'X-Content-Type-Options': 'nosniff',
    }).send(bytes);
  }

  private limit(req: Request, operation: string, max: number) {
    const now = Date.now();
    const key = operation + ':' + (req.ip || req.socket.remoteAddress || 'unknown');
    let entry = this.publicRequests.get(key);
    if (!entry || entry.expires <= now) {
      if (this.publicRequests.size >= 2000) {
        for (const [expiredKey, value] of this.publicRequests) if (value.expires <= now) this.publicRequests.delete(expiredKey);
      }
      if (!entry && this.publicRequests.size >= 2000) throw new HttpException('حاول مرة أخرى لاحقاً', 429);
      entry = { count: 0, expires: now + 60000 };
      this.publicRequests.set(key, entry);
    }
    if (++entry.count > max) throw new HttpException('حاول مرة أخرى لاحقاً', 429);
  }

  @Public()
  @Get('forms')
  forms() {
    return this.prisma.$queryRaw<Pick<Form, 'id' | 'title' | 'summary' | 'kind' | 'opensOn' | 'closesOn' | 'open'>[]>`SELECT id,title,summary,kind,"opensOn","closesOn",open FROM school_admission_forms
      WHERE open AND ("opensOn" IS NULL OR "opensOn" <= CURRENT_DATE) AND ("closesOn" IS NULL OR "closesOn" >= CURRENT_DATE)
      ORDER BY "createdAt" DESC LIMIT 100`;
  }

  @Public()
  @Get('forms/:id')
  async form(@Param('id', ParseUUIDPipe) id: string) {
    const [item] = await this.prisma.$queryRaw<Form[]>`SELECT id,title,summary,kind,fields,open,"opensOn","closesOn" FROM school_admission_forms
      WHERE id=${id} AND open AND ("opensOn" IS NULL OR "opensOn" <= CURRENT_DATE) AND ("closesOn" IS NULL OR "closesOn" >= CURRENT_DATE)`;
    if (!item) throw new NotFoundException();
    return item;
  }

  @Public()
  @Post('apply/:id')
  @Header('Cache-Control', 'no-store')
  async apply(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() raw: unknown, @Req() req: Request) {
    this.limit(req, 'apply', 8);
    const value = object(raw);
    if (value.consent !== true) throw new BadRequestException('الموافقة على معالجة البيانات مطلوبة');
    const receipt = randomUUID();
    let attachmentKey: string | null = null;
    if (value.attachment !== undefined) {
      const limit = 2 * 1024 * 1024;
      if (typeof value.attachment !== 'string' || value.attachment.length > Math.ceil(limit / 3) * 4
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.attachment)) throw new BadRequestException('Invalid attachment');
      const buffer = Buffer.from(value.attachment, 'base64');
      if (buffer.length > limit || !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new BadRequestException('Attachment must be a PDF of at most 2 MiB');
      }
      const form = await this.form(id);
      checkAttachment(form.fields, true);
      parseAdmissionAnswers(form.fields, value.answers);
      attachmentKey = randomUUID() + '.pdf';
      await this.storage.save(attachmentKey, { buffer, mimetype: 'application/pdf' });
    }
    try {
      return await this.prisma.$transaction(async tx => {
      const [form] = await tx.$queryRaw<Form[]>`SELECT * FROM school_admission_forms WHERE id = ${id} AND open
        AND ("opensOn" IS NULL OR "opensOn" <= CURRENT_DATE) AND ("closesOn" IS NULL OR "closesOn" >= CURRENT_DATE) FOR UPDATE`;
      if (!form) throw new NotFoundException();
      checkAttachment(form.fields, attachmentKey !== null);
      const answers = parseAdmissionAnswers(form.fields, value.answers);
      if (form.capacity && !form.waitlist) {
        const [count] = await tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM school_admission_applications WHERE "formId"=${id} AND status <> 'REJECTED'`;
        if (count.total >= BigInt(form.capacity)) throw new ConflictException('اكتملت سعة النموذج');
      }
      await tx.$executeRaw`INSERT INTO school_admission_applications (id,"formId",answers,"attachmentKey","attachmentStorage","updatedAt") VALUES (${receipt},${id},${JSON.stringify(answers)}::jsonb,${attachmentKey},${attachmentKey ? this.storage.provider : null},NOW())`;
      return { receipt };
      });
    } catch (error) {
      if (attachmentKey) await this.storage.remove(this.storage.provider, attachmentKey).catch(() => undefined);
      throw error;
    }
  }

  @Public()
  @Post('track')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  async track(@Body() raw: unknown, @Req() req: Request) {
    this.limit(req, 'track', 30);
    const receipt = label(object(raw).receipt, 40).toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(receipt)) throw new NotFoundException();
    const [result] = await this.prisma.$queryRaw<Pick<Application, 'status' | 'instruction'>[]>`SELECT status,instruction FROM school_admission_applications WHERE id = ${receipt}`;
    if (!result) throw new NotFoundException();
    return result;
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage/forms')
  manageForms() {
    return this.prisma.$queryRaw<Form[]>`SELECT * FROM school_admission_forms ORDER BY "createdAt" DESC LIMIT 100`;
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage/forms/:id')
  async manageForm(@Param('id', ParseUUIDPipe) id: string) {
    const [item] = await this.prisma.$queryRaw<Form[]>`SELECT * FROM school_admission_forms WHERE id=${id}`;
    if (!item) throw new NotFoundException();
    return item;
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Post('manage/forms')
  async createForm(@Body() raw: unknown) {
    const { title, summary, fields, open, kind, capacity, waitlist, opensOn, closesOn } = parseAdmissionForm(raw);
    const id = randomUUID();
    await this.prisma.$executeRaw`INSERT INTO school_admission_forms (id,title,summary,fields,open,kind,capacity,waitlist,"opensOn","closesOn","updatedAt")
      VALUES (${id},${title},${summary},${JSON.stringify(fields)}::jsonb,${open},${kind},${capacity},${waitlist},${opensOn}::date,${closesOn}::date,NOW())`;
    return { id };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('manage/forms/:id')
  async updateForm(@Param('id', ParseUUIDPipe) id: string, @Body() raw: unknown) {
    const { title, summary, fields, open, kind, capacity, waitlist, opensOn, closesOn } = parseAdmissionForm(raw);
    const count = await this.prisma.$executeRaw`UPDATE school_admission_forms SET title=${title},summary=${summary},fields=${JSON.stringify(fields)}::jsonb,
      open=${open},kind=${kind},capacity=${capacity},waitlist=${waitlist},"opensOn"=${opensOn}::date,"closesOn"=${closesOn}::date,"updatedAt"=NOW() WHERE id=${id}`;
    if (!count) throw new NotFoundException();
    return { id };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Delete('manage/forms/:id')
  @HttpCode(204)
  async deleteForm(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM school_admission_forms WHERE id=${id} FOR UPDATE`;
      if (!row) throw new NotFoundException();
      const [application] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM school_admission_applications WHERE "formId"=${id} LIMIT 1`;
      if (application) throw new ConflictException('أغلق النموذج للاحتفاظ بطلبات الالتحاق السابقة');
      await tx.$executeRaw`DELETE FROM school_admission_forms WHERE id=${id}`;
    });
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage/applications')
  @Header('Cache-Control', 'no-store')
  async applications(@Query('status') status = '', @Query('q') query = '') {
    const term = label(query, 160, false);
    if (status && !statuses.includes(status as typeof statuses[number])) throw new BadRequestException();
    const [items, counts] = await this.prisma.$transaction([
      this.prisma.$queryRaw<Omit<Application, 'answers' | 'instruction' | 'internalNote'>[]>`
        SELECT a.id,a."formId",f.title,a.status,a."createdAt" FROM school_admission_applications a
        JOIN school_admission_forms f ON a."formId"=f.id
        WHERE (${status}='' OR a.status=${status}) AND (${term}='' OR strpos(lower(f.title),lower(${term}))>0 OR a.id=${term})
        ORDER BY a."createdAt" DESC,a.id LIMIT 100`,
      this.prisma.$queryRaw<{ status: string; total: number }[]>`
        SELECT status,count(*)::integer AS total FROM school_admission_applications GROUP BY status`,
    ]);
    return { items, counts: Object.fromEntries(counts.map(row => [row.status, row.total])) };
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Get('manage/applications/:id')
  @Header('Cache-Control', 'no-store')
  async application(@Param('id', ParseUUIDPipe) id: string) {
    const [item] = await this.prisma.$queryRaw<(Application & { hasAttachment: boolean })[]>`
      SELECT a.id, a."formId", a.answers, a.status, a.instruction, a."internalNote", a."createdAt",
             (a."attachmentKey" IS NOT NULL) AS "hasAttachment", f.title
      FROM school_admission_applications a JOIN school_admission_forms f ON a."formId"=f.id WHERE a.id=${id}`;
    if (!item) throw new NotFoundException();
    return item;
  }

  @Roles(Role.ADMIN, Role.FOUNDER)
  @Patch('manage/applications/:id')
  async review(@Param('id', ParseUUIDPipe) id: string, @Body() raw: unknown) {
    const { status, instruction, internalNote } = object(raw);
    if (!statuses.includes(status as typeof statuses[number])) throw new BadRequestException();
    const note = label(instruction, 1000, false);
    if (status === 'ACCEPTED' && !note) throw new BadRequestException('اكتب ملاحظة للمتقدّم قبل قبول طلب الالتحاق.');
    const internal = label(internalNote ?? '', 2000, false);
    return this.prisma.$transaction(async tx => {
      const [application] = await tx.$queryRaw<{ formId: string }[]>`SELECT "formId" FROM school_admission_applications WHERE id=${id}`;
      if (!application) throw new NotFoundException();
      const [form] = await tx.$queryRaw<Pick<Form, 'capacity'>[]>`SELECT capacity FROM school_admission_forms WHERE id=${application.formId} FOR UPDATE`;
      if (status === 'ACCEPTED' && form.capacity) {
        const [count] = await tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM school_admission_applications
          WHERE "formId"=${application.formId} AND status='ACCEPTED' AND id <> ${id}`;
        if (count.total >= BigInt(form.capacity)) throw new ConflictException('اكتملت المقاعد المقبولة في النموذج');
      }
      await tx.$executeRaw`UPDATE school_admission_applications SET status=${status},instruction=${note},"internalNote"=${internal},"updatedAt"=NOW() WHERE id=${id}`;
      return { id };
    });
  }
}
