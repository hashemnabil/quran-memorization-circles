import { chat } from './routes/chat.ts';
import { settings } from './routes/settings.ts';
import { plans } from './routes/memorization-plans.ts';
import { staffAttendance } from './routes/staff-attendance.ts';
import { hadiths } from './routes/hadiths.ts';
import { examCommittees, meetings } from './routes/school-operations.ts';
import { mediaActivities } from './routes/media-activities.ts';
import { community } from './routes/community.ts';
import { Hono } from 'hono';
import { schoolCms, schoolDonations } from './routes/school-public.ts';
import { preparations, profileReviews, moderation } from './routes/reviews-preparations.ts';
import { recitations } from './routes/recitations.ts';
import { exams } from './routes/exams.ts';
import { reports } from './routes/reports.ts';
import { schedules } from './routes/schedules.ts';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { admissions } from './routes/admissions.ts';
import { announcements } from './routes/announcements.ts';
import { schoolMedia } from './routes/school-media.ts';
import { uploads } from './routes/uploads.ts';
import { schoolContent } from './routes/school-content.ts';
import { attendance } from './routes/attendance.ts';
import { circles } from './routes/circles.ts';
import { courses } from './routes/courses.ts';
import { dashboard } from './routes/dashboard.ts';
import { students } from './routes/students.ts';
import { auth } from './routes/auth.ts';
import { activityPrivacy, notifications } from './routes/notifications.ts';
import { health } from './routes/health.ts';
import { push } from './routes/push.ts';
import { legacySync, syncScope, syncWatermark } from './routes/sync-scope.ts';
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
app.route('/api/school-cms', schoolCms);
app.route('/api/school-donations', schoolDonations);
app.route('/api/preparations', preparations);
app.route('/api/profile-reviews', profileReviews);
app.route('/api/moderation', moderation);
app.route('/api/recitations', recitations);
app.route('/api/exams', exams);
app.route('/api/reports', reports);
app.route('/api/schedules', schedules);
app.route('/api/community', community);
app.route('/api/meetings', meetings);
app.route('/api/examCommittees', examCommittees);
app.route('/api/media-activities', mediaActivities);
app.route('/api/settings', settings);
app.route('/api/auth', auth);
app.route('/api/students', students);
app.route('/api/students', plans);
app.route('/api/dashboard', dashboard);
app.route('/api/courses', courses);
app.route('/api/circles', circles);
app.route('/api/attendance', attendance);
app.route('/api/staff-attendance', staffAttendance);
app.route('/api/hadiths', hadiths);
app.route('/api/announcements', announcements);
app.route('/api/school-admissions', admissions);
app.route('/api/school-content', schoolContent);
app.route('/api/chat', chat);
app.route('/api/users', users);
app.route('/api/sync', syncScope);
app.route('/api/offline-sync', legacySync);
app.route('/api/sync-all', syncWatermark);
app.route('/api/notifications', notifications);
app.route('/api/activity', activityPrivacy);
app.route('/api/uploads', uploads);
app.route('/api/push', push);
app.route('/api/school-media', schoolMedia);
app.get('/socket.io', c => {
  if (c.env.REALTIME_ENABLED !== 'true' || !c.env.REALTIME) return c.notFound();
  return c.env.REALTIME.get(c.env.REALTIME.idFromName('school')).fetch(c.req.raw);
});
export default app;
