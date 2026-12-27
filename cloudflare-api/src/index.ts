import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { health } from './routes/health.ts';
import type { Bindings } from './types/env.ts';

const app = new Hono<{ Bindings: Bindings }>();
app.use('/api/*', cors({
  origin: ['https://quranschoolps.com', 'https://www.quranschoolps.com'],
  allowMethods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Authorization', 'Content-Type'],
  credentials: true,
}));
app.route('/api/health', health);
export default app;
