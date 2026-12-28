import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import type { ApiEnv } from '../types/env.ts';
export const reports = new Hono<ApiEnv>();
const admin=requireAccount(['ADMIN']);
reports.get('/',admin,async c=>{const [students,circles,courses,attendance,recitations]=await Promise.all(['students','circles','courses','attendance','recitations'].map(t=>c.env.DB.prepare(`SELECT count(*) count FROM ${t} WHERE deletedAt IS NULL`).first())); return c.json({students,circles,courses,attendance,recitations});});
reports.get('/export',admin,async c=>{const rows=(await c.env.DB.prepare('SELECT date,studentId,status FROM attendance ORDER BY date DESC LIMIT 10000').all()).results; return c.json({format:'json',rows});});
