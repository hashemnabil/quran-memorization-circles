import { badRequest } from './accounts.ts';

const kinds = ['text', 'tel', 'email', 'date', 'textarea', 'select', 'attachment'] as const;
export const statuses = ['NEW', 'REVIEW', 'ACCEPTED', 'REJECTED'] as const;
const formKinds = ['MEMORIZATION', 'COURSE', 'CONTEST', 'PROGRAM'] as const;
export type Field = { key: string; label: string; type: typeof kinds[number]; required: boolean; options: string[] };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('بيانات الطلب غير صالحة');
  return value as Record<string, unknown>;
}

export function label(value: unknown, limit: number, required = true) {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) {
    throw badRequest('راجع الحقول المطلوبة وطول النص');
  }
  return value.trim();
}

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function optionalDate(value: unknown) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !validDate(value)) throw badRequest('تاريخ التسجيل غير صالح');
  return value;
}

export function parseAdmissionForm(input: unknown) {
  const value = object(input);
  if (typeof value.open !== 'boolean' || !Array.isArray(value.fields) || !value.fields.length || value.fields.length > 20) {
    throw badRequest('يجب أن يتضمن النموذج من حقل واحد إلى 20 حقلاً');
  }
  const kind = (value.kind ?? 'PROGRAM') as typeof formKinds[number];
  const capacity = value.capacity ?? null;
  const waitlist = value.waitlist ?? false;
  const opensOn = optionalDate(value.opensOn);
  const closesOn = optionalDate(value.closesOn);
  if (!formKinds.includes(kind) || typeof waitlist !== 'boolean' ||
    (capacity !== null && (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 10000)) ||
    (opensOn && closesOn && opensOn > closesOn)) throw badRequest('إعدادات فترة التسجيل أو السعة غير صالحة');
  const keys = new Set<string>();
  const fields = value.fields.map(raw => {
    const field = object(raw);
    const key = label(field.key, 40);
    const type = field.type as Field['type'];
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(key) || keys.has(key) || !kinds.includes(type) || typeof field.required !== 'boolean') {
      throw badRequest('تعريف أحد الحقول غير صالح');
    }
    keys.add(key);
    let options: string[] = [];
    if (type === 'select') {
      if (!Array.isArray(field.options) || !field.options.length || field.options.length > 25) throw badRequest('خيارات القائمة غير صالحة');
      options = field.options.map(option => label(option, 100));
      if (new Set(options).size !== options.length) throw badRequest('لا تكرر خيارات القائمة');
    }
    return { key, label: label(field.label, 120), type, required: field.required, options };
  });
  if (fields.filter(field => field.type === 'attachment').length > 1) throw badRequest('يُسمح بحقل وثيقة واحد لكل نموذج');
  return { title: label(value.title, 160), summary: label(value.summary, 500, false), fields, open: value.open, kind, capacity, waitlist, opensOn, closesOn };
}

export function parseAdmissionAnswers(fields: Field[], input: unknown) {
  const values = object(input);
  const answerFields = fields.filter(field => field.type !== 'attachment');
  const keys = new Set(answerFields.map(field => field.key));
  if (Object.keys(values).some(key => !keys.has(key))) throw badRequest('أُضيف حقل غير معتمد في النموذج');
  return answerFields.map(field => {
    const value = label(values[field.key] ?? '', field.type === 'textarea' ? 2000 : 250, field.required);
    if (value && (
      (field.type === 'select' && !field.options.includes(value)) ||
      (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) ||
      (field.type === 'tel' && !/^\+?[\d\s().-]{6,25}$/.test(value)) ||
      (field.type === 'date' && !validDate(value))
    )) throw badRequest('قيمة أحد الحقول غير صالحة');
    return { label: field.label, value };
  });
}

export function checkAttachment(fields: Field[], provided: boolean) {
  const field = fields.find(item => item.type === 'attachment');
  if (provided && !field) throw badRequest('هذا النموذج لا يقبل مرفقات');
  if (!provided && field?.required) throw badRequest('إرفاق الوثيقة مطلوب في هذا النموذج');
}
