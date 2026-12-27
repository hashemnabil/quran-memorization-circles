import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { bySession } from '../repositories/accounts.ts';
import { sessionClaims } from '../services/sessions.ts';
import type { ApiEnv } from '../types/env.ts';

export const unauthorized = () => new HTTPException(401, { message: 'بيانات الدخول أو الجلسة غير صالحة' });
export const forbidden = () => new HTTPException(403, { message: 'لا تملك الصلاحية للقيام بهذا الإجراء' });

export function requireAccount(required: readonly string[] = [], sessionAction = false, authRoute = false) {
  return createMiddleware<ApiEnv>(async (context, next) => {
    const token = /^Bearer (\S+)$/i.exec(context.req.header('Authorization') ?? '')?.[1];
    if (!token) throw unauthorized();
    const claims = await sessionClaims(context.env, token);
    const user = claims && await bySession(context.env.DB, claims.userId, claims.sessionId);
    if (!user || !claims) throw unauthorized();
    context.set('sessionId', claims.sessionId);
    if (user.mustChangePassword && !sessionAction) throw forbidden();
    if (user.role === 'SUPERVISOR' && !['GET', 'HEAD', 'OPTIONS'].includes(context.req.method) && !sessionAction) {
      throw forbidden();
    }
    const elevated = user.role === 'ADMIN' || user.role === 'FOUNDER';
    if (required.length && !required.includes(user.role) && (required.includes('FOUNDER') || !elevated)) {
      throw forbidden();
    }
    const ownerOnly = required.includes('FOUNDER') && !required.includes('ADMIN');
    context.set('account', user.role === 'FOUNDER' && !authRoute && !ownerOnly ? { ...user, role: 'ADMIN' } : user);
    await next();
  });
}
