import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount, forbidden } from '../middleware/access.ts';
import { badRequest, jsonBody, requiredText } from '../validators/accounts.ts';
import type { ApiEnv } from '../types/env.ts';

const auth = requireAccount();
const teachers = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']);
const admin = requireAccount(['ADMIN']);
const input = bodyLimit({ maxSize: 65536 });
const body = async (c: any) => await jsonBody(c.req.raw) as Record<string, any>;

export const preparations = new Hono<ApiEnv>();
preparations.get('/', auth, async c => c.json((await c.env.DB.prepare('SELECT * FROM preparation_assignments ORDER BY createdAt DESC LIMIT 500').all()).results));
preparations.post('/', teachers, input, async c => { const b=await body(c); const actor=c.get('account'); const row=await c.env.DB.prepare('INSERT INTO preparation_assignments(id,studentId,teacherId,fromSurah,fromAyah,toSurah,toAyah,note,dueDate,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING *').bind(crypto.randomUUID(),requiredText(b.studentId,64),requiredText(b.teacherId,64),requiredText(b.fromSurah,120),Number(b.fromAyah),requiredText(b.toSurah,120),Number(b.toAyah),typeof b.note==='string'?b.note:null,typeof b.dueDate==='string'?b.dueDate:null,new Date().toISOString()).first(); return c.json(row,201); });
preparations.patch('/:id', teachers, input, async c => { const b=await body(c); const r=await c.env.DB.prepare('UPDATE preparation_assignments SET fromSurah=COALESCE(?,fromSurah),fromAyah=COALESCE(?,fromAyah),toSurah=COALESCE(?,toSurah),toAyah=COALESCE(?,toAyah),note=?,dueDate=?,updatedAt=? WHERE id=?').bind(b.fromSurah??null,b.fromAyah??null,b.toSurah??null,b.toAyah??null,b.note??null,b.dueDate??null,new Date().toISOString(),c.req.param('id')).run(); if(!r.meta.changes) throw badRequest(); return c.json({updated:true}); });
preparations.delete('/:id', teachers, async c => { const r=await c.env.DB.prepare('DELETE FROM preparation_assignments WHERE id=?').bind(c.req.param('id')).run(); if(!r.meta.changes) throw badRequest(); return c.json({deleted:true}); });
for (const [path, completed] of [['complete', true], ['reopen', false]] as const) preparations.patch('/:id/'+path, teachers, async c => { await c.env.DB.prepare('UPDATE preparation_assignments SET completedAt=?,updatedAt=? WHERE id=?').bind(completed?new Date().toISOString():null,new Date().toISOString(),c.req.param('id')).run(); return c.json({completed}); });

export const profileReviews = new Hono<ApiEnv>();
profileReviews.get('/', auth, async c => { const a=c.get('account'); const sql=a.role==='ADMIN'?'SELECT * FROM profile_reviews ORDER BY createdAt DESC':'SELECT * FROM profile_reviews WHERE requesterId=? OR subjectId=? ORDER BY createdAt DESC'; const q=c.env.DB.prepare(sql); return c.json((await (a.role==='ADMIN'?q:q.bind(a.id,a.id)).all()).results); });
profileReviews.post('/', requireAccount(['STUDENT','TEACHER']), input, async c => { const b=await body(c); const a=c.get('account'); const row=await c.env.DB.prepare('INSERT INTO profile_reviews(id,kind,subjectId,requesterId,patch,base,reason,updatedAt) VALUES(?,?,?,?,?,?,?,?) RETURNING *').bind(crypto.randomUUID(),requiredText(b.kind,80),requiredText(b.subjectId,64),a.id,JSON.stringify(b.patch??{}),JSON.stringify(b.base??{}),typeof b.reason==='string'?b.reason:null,new Date().toISOString()).first(); return c.json(row,201); });
profileReviews.patch('/:id/decision', admin, input, async c => { const b=await body(c); if(!['APPROVED','REJECTED'].includes(b.status)) throw badRequest(); const r=await c.env.DB.prepare('UPDATE profile_reviews SET status=?,reason=?,reviewedById=?,reviewedAt=?,updatedAt=? WHERE id=?').bind(b.status,b.reason??null,c.get('account').id,new Date().toISOString(),new Date().toISOString(),c.req.param('id')).run(); if(!r.meta.changes) throw badRequest(); return c.json({status:b.status}); });

export const moderation = new Hono<ApiEnv>();
moderation.get('/reports', auth, async c => c.json((await c.env.DB.prepare('SELECT * FROM moderation_reports ORDER BY createdAt DESC LIMIT 500').all()).results));
moderation.post('/reports', auth, input, async c => { const b=await body(c); const type=String(b.targetType??''); if(!['POST','COMMENT','STORY','MESSAGE'].includes(type)) throw badRequest(); const row=await c.env.DB.prepare('INSERT INTO moderation_reports(id,reporterId,targetType,targetId,reason,details) VALUES(?,?,?,?,?,?) RETURNING *').bind(crypto.randomUUID(),c.get('account').id,type,requiredText(b.targetId,100),requiredText(b.reason,40),typeof b.details==='string'?b.details.slice(0,500):null).first(); return c.json(row,201); });
moderation.patch('/reports/:id/decision', requireAccount(['ADMIN','SUPERVISOR']), input, async c => { const b=await body(c); if(!['RESOLVED','DISMISSED'].includes(b.status)) throw badRequest(); const r=await c.env.DB.prepare('UPDATE moderation_reports SET status=?,reviewedById=?,reviewedAt=? WHERE id=?').bind(b.status,c.get('account').id,new Date().toISOString(),c.req.param('id')).run(); if(!r.meta.changes) throw badRequest(); return c.json({status:b.status}); });
moderation.get('/stats', requireAccount(['ADMIN','SUPERVISOR']), async c => c.json((await c.env.DB.prepare("SELECT status,count(*) count FROM moderation_reports GROUP BY status").all()).results));
