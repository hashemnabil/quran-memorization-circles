import { Hono } from 'hono';
import { checkDatabase } from '../repositories/readiness.ts';
import type { Bindings } from '../types/env.ts';

export const health = new Hono<{ Bindings: Bindings }>().get('/', async (context) => {
  context.header('Cache-Control', 'no-store');
  try {
    await checkDatabase(context.env.DB);
    return context.json({ status: 'ok' });
  } catch {
    return context.json({ statusCode: 503, message: 'الخدمة غير جاهزة', error: 'Service Unavailable' }, 503);
  }
});
