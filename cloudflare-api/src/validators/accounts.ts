import { HTTPException } from 'hono/http-exception';

export const badRequest = (message = 'بيانات الطلب غير صالحة') => new HTTPException(400, { message });

export async function jsonBody(request: Request, optional = false): Promise<Record<string, unknown>> {
  try {
    const text = await request.text();
    if (optional && !text.trim()) return {};
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Invalid JSON follows the same contract as invalid fields.
  }
  throw badRequest();
}

export function requiredText(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.length || [...value].length > max) throw badRequest();
  return value;
}

export function newPassword(value: unknown) {
  const password = requiredText(value, 128);
  if (new TextEncoder().encode(password).length > 72) throw badRequest('كلمة المرور تتجاوز 72 بايت');
  return password;
}

export function profileFields(body: Record<string, unknown>) {
  const fields: Record<string, string | null> = {};
  if (body.fullName != null) fields.fullName = requiredText(body.fullName, 120);
  if (body.email != null || body.email === null) {
    const email = body.email === null || body.email === '' ? null : requiredText(body.email, 160).trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw badRequest('البريد الإلكتروني غير صالح');
    fields.email = email || null;
  }
  if (body.phone === null) fields.phone = null;
  if (body.phone != null) {
    let phone = typeof body.phone === 'string' && !body.phone.trim() ? '' : requiredText(body.phone, 64)
      .replace(/[\s\-()]/g, '').replace(/^\+/, '').replace(/^(00966|966)/, '');
    if (/^5\d{8}$/.test(phone)) phone = '0' + phone;
    if (phone && !/^05\d{8}$/.test(phone)) throw badRequest('رقم الجوال غير صالح');
    if (phone) fields.phone = phone;
  }
  if (body.avatarUrl !== undefined) {
    fields.avatarUrl = body.avatarUrl == null || body.avatarUrl === '' ? null : requiredText(body.avatarUrl, 500);
  }
  return fields;
}
