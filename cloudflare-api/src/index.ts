import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { admissions } from './routes/admissions.ts';
import { announcements } from './routes/announcements.ts';
import { schoolContent } from './routes/school-content.ts';
import { attendance } from './routes/attendance.ts';
import { circles } from './routes/circles.ts';
import { courses } from './routes/courses.ts';
import { dashboard } from './routes/dashboard.ts';
import { students } from './routes/students.ts';
import { auth } from './routes/auth.ts';
import { health } from './routes/health.ts';
import { users } from './routes/users.ts';
import type { ApiEnv } from './types/env.ts';

const app = new Hono<ApiEnv>({ strict: false });
app.use('/api/*', cors({
  origin: ['https://quranschoolps.com', 'https://www.quranschoolps.com'],
  allowMethods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Authorization', 'Content-Type'],
  credentials: true,
}));
app.use('/api/*', async (context, next) => {
  context.header('Cache-Control', 'no-store');
  context.header('X-Content-Type-Options', 'nosniff');
  await next();
});
app.use('/api/auth/*', bodyLimit({ maxSize: 65536 }));
app.use('/api/users/*', bodyLimit({ maxSize: 65536 }));
app.onError((error, context) => {
  const status = error instanceof HTTPException ? error.status : 500;
  const message = error instanceof HTTPException ? error.message : 'حدث خطأ غير متوقع في الخادم';
  const retryAfter = error instanceof HTTPException ? error.res?.headers.get('Retry-After') : null;
  if (retryAfter) context.header('Retry-After', retryAfter);
  return context.json({ statusCode: status, message, path: context.req.path, timestamp: new Date().toISOString() }, status);
});
app.route('/api/health', health);
app.route('/api/auth', auth);
app.route('/api/students', students);
app.route('/api/dashboard', dashboard);
app.route('/api/courses', courses);
app.route('/api/circles', circles);
app.route('/api/attendance', attendance);
app.route('/api/announcements', announcements);
app.route('/api/school-admissions', admissions);
app.route('/api/school-content', schoolContent);
app.route('/api/users', users);
export default app;
