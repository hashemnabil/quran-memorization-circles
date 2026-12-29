import { HTTPException } from 'hono/http-exception';
import { forbidden } from '../middleware/access.ts';
import type { Account } from '../repositories/accounts.ts';
import { activeMembers, assertContacts, authorizedGroupAdmin, authorizedMember, conversation, groupAdmin,
  groupControlArgs, messageById, participant, rawConversation, systemAdmin } from '../repositories/chat.ts';
import { assignments, type Scalar } from '../repositories/query.ts';
import { notFound } from '../repositories/school-scope.ts';
import { badRequest, requiredText } from '../validators/accounts.ts';
import type { LiveNotice } from './realtime-delivery.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function userId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw badRequest('معرّف المستخدم غير صالح');
  return value.toLowerCase();
}
export function memberIds(value: unknown) {
  if (!Array.isArray(value) || !value.length) throw badRequest('اختر عضوًا واحدًا على الأقل');
  return [...new Set(value.map(userId))];
}
const asMemberships = (members: string[]) => JSON.stringify(members.map(user => ({ userId: user, id: crypto.randomUUID() })));
const memberSource = "(SELECT json_extract(value,'$.userId') AS userId,json_extract(value,'$.id') AS id FROM json_each(?))";
const now = () => new Date().toISOString();
const conflict = (message: string) => new HTTPException(409, { message });
const contactGuard = 'NOT EXISTS (SELECT 1 FROM conversation_members active WHERE active.conversationId=?' +
  ' AND active.leftAt IS NULL AND active.userId<>? AND active.userId NOT IN (SELECT value FROM json_each(?)))';

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || [...value].length > max) throw badRequest();
  return value;
}
function notices(db: D1Database, targets: string[], title: string, body: string, id: string, data: object | null, guard: string, args: Scalar[]) {
  return db.prepare("INSERT INTO notifications (id,userId,type,title,body,link,data)" +
    " SELECT p.id,p.userId,'CHAT_MESSAGE',?,?,?,? FROM " + memberSource + ' p JOIN users recipient ON recipient.id=p.userId' +
    ' WHERE recipient.isActive=1 AND recipient.deletedAt IS NULL AND ' + guard + ' RETURNING *')
    .bind(title, body, '/chat/' + id, data ? JSON.stringify(data) : null, asMemberships(targets), ...args);
}

export async function createDirect(db: D1Database, actor: Account, target: string) {
  if (target === actor.id) throw forbidden();
  if (!await db.prepare('SELECT id FROM users WHERE id=? AND deletedAt IS NULL').bind(target).first()) throw notFound();
  await assertContacts(db, actor, [target]);
  const id = crypto.randomUUID();
  const query = "SELECT c.id FROM conversations c JOIN conversation_members a ON a.conversationId=c.id AND a.userId=? AND a.leftAt IS NULL" +
    " JOIN conversation_members b ON b.conversationId=c.id AND b.userId=? AND b.leftAt IS NULL WHERE c.type='DIRECT' ORDER BY c.createdAt,c.id LIMIT 1";
  const [prior, , , final] = await db.batch<{ id: string }>([
    db.prepare(query).bind(actor.id, target),
    db.prepare("INSERT INTO conversations (id,type,createdById,updatedAt) SELECT ?,'DIRECT',?,? WHERE NOT EXISTS (" +
      query + ')').bind(id, actor.id, now(), actor.id, target),
    db.prepare('INSERT INTO conversation_members (id,conversationId,userId) SELECT r.id,?,r.userId FROM ' + memberSource +
      ' r WHERE EXISTS (SELECT 1 FROM conversations WHERE id=?)')
      .bind(id, asMemberships([actor.id,target]), id),
    db.prepare(query).bind(actor.id, target),
  ]);
  const selected = prior.results[0] ?? final.results[0];
  if (!selected) throw conflict('تعذّر إنشاء المحادثة');
  return rawConversation(db, actor, selected.id);
}

export async function createGroup(db: D1Database, actor: Account, body: Record<string, unknown>) {
  const title = requiredText(body.title, 120);
  const description = body.description == null ? null : text(body.description, 500);
  const users = [...new Set([actor.id, ...memberIds(body.memberIds)])];
  const valid = await db.prepare('SELECT count(*) AS n FROM users WHERE isActive=1 AND deletedAt IS NULL AND id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(users)).first<number>('n');
  if (valid !== users.length) throw badRequest('بعض الأعضاء غير متاحين');
  await assertContacts(db, actor, users);
  const id = crypto.randomUUID();
  const [, , alerts] = await db.batch<LiveNotice>([
    db.prepare("INSERT INTO conversations (id,type,title,description,createdById,updatedAt) VALUES (?,'GROUP',?,?,?,?)")
      .bind(id,title,description,actor.id,now()),
    db.prepare('INSERT INTO conversation_members (id,conversationId,userId,isAdmin) SELECT r.id,?,r.userId,r.userId=? FROM ' + memberSource + ' r')
      .bind(id,actor.id,asMemberships(users)),
    notices(db, users.filter(value => value !== actor.id), 'تمت إضافتك إلى مجموعة', 'تمت إضافتك إلى مجموعة "' + title + '"',
      id, null, '1=1', []),
  ]);
  return { value: await rawConversation(db, actor, id), alerts: alerts.results };
}

async function attachment(db: D1Database, actor: Account, value: unknown) {
  if (value == null) return null;
  const link = text(value, 500);
  if (!link) return '';
  const media = /^community-media:([0-9a-f-]{36})$/i.exec(link);
  const post = /^community-post:([0-9a-f-]{36})$/i.exec(link);
  const available = media ? await db.prepare('SELECT id FROM "CommunityMedia" WHERE id=? AND ownerId=?').bind(media[1],actor.id).first()
    : post ? await db.prepare('SELECT id FROM "CommunityPost" WHERE id=? AND (authorId=? OR audience=\'ALL\' OR ' +
      "(audience='SELECTED' AND ? IN (SELECT value FROM json_each(recipientIds))))").bind(post[1],actor.id,actor.id).first() : null;
  if (!available) throw badRequest('المرفق غير صالح أو غير متاح لك');
  return link;
}

export async function sendMessage(db: D1Database, actor: Account, id: string, data: Record<string, unknown>) {
  const body = requiredText(data.body, 4000);
  const [group, member] = await Promise.all([conversation(db, id), participant(db, actor, id)]);
  if (group.type === 'GROUP') {
    if (member.isMuted) throw forbidden();
    if (group.isClosed) throw badRequest('هذه المجموعة مغلقة');
    if (group.adminOnly && !member.isAdmin) throw forbidden();
  }
  const recipients = (await activeMembers(db, id)).filter(user => user !== actor.id);
  const allowed = await assertContacts(db, actor, recipients);
  const attached = await attachment(db, actor, data.attachmentUrl);
  const messageId = crypto.randomUUID();
  const sentAt = now();
  const [inserted, , , alerts] = await db.batch<LiveNotice>([
    db.prepare("INSERT INTO messages (id,conversationId,senderId,body,attachmentUrl,createdAt) SELECT ?,c.id,?,?,?,? FROM conversations c" +
      " JOIN conversation_members m ON m.conversationId=c.id WHERE c.id=? AND m.userId=? AND m.leftAt IS NULL" +
      " AND (c.type='DIRECT' OR (c.isClosed=0 AND m.isMuted=0 AND (c.adminOnly=0 OR m.isAdmin=1))) AND " + contactGuard)
      .bind(messageId,actor.id,body,attached,sentAt,id,actor.id,id,actor.id,JSON.stringify([...allowed])),
    db.prepare('UPDATE conversations SET lastMessageAt=?,updatedAt=? WHERE id=? AND EXISTS (SELECT 1 FROM messages WHERE id=?)')
      .bind(sentAt,sentAt,id,messageId),
    db.prepare('UPDATE conversation_members SET lastReadAt=? WHERE conversationId=? AND userId=? AND leftAt IS NULL' +
      ' AND EXISTS (SELECT 1 FROM messages WHERE id=?)').bind(sentAt,id,actor.id,messageId),
    notices(db, recipients, group.type === 'GROUP' ? 'رسالة في "' + group.title + '"' : 'رسالة من ' + actor.fullName,
      body.slice(0, 120), id, { conversationId: id, messageId },
      "EXISTS (SELECT 1 FROM messages WHERE id=?) AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversationId=? AND m.userId=p.userId AND m.leftAt IS NULL)",
      [messageId,id]),
  ]);
  if (!inserted.meta.changes) throw forbidden();
  return { value: await messageById(db, actor, id, messageId), alerts: alerts.results, recipients };
}

export async function markRead(db: D1Database, actor: Account, id: string) {
  await participant(db, actor, id);
  const date = now();
  const [changed] = await db.batch([
    db.prepare('UPDATE conversation_members SET lastReadAt=? WHERE conversationId=? AND userId=? AND leftAt IS NULL').bind(date,id,actor.id),
    db.prepare("UPDATE notifications SET isRead=1,readAt=? WHERE userId=? AND type='CHAT_MESSAGE' AND isRead=0" +
      " AND julianday(createdAt)<=julianday(?) AND json_extract(data,'$.conversationId')=? AND changes()=1").bind(date,actor.id,date,id),
  ]);
  if (!changed.meta.changes) throw forbidden();
  return { message: 'تم تعليم الرسائل كمقروءة' };
}

export async function editMessage(db: D1Database, actor: Account, id: string, messageId: string, body: string) {
  const [parent, member] = await Promise.all([conversation(db, id), participant(db, actor, id)]);
  if (parent.type === 'GROUP' && member.isMuted) throw forbidden();
  const allowed = await assertContacts(db, actor, await activeMembers(db, id));
  const current = await messageById(db, actor, id, messageId);
  if (current.senderId !== actor.id) throw forbidden();
  const changed = await db.prepare("UPDATE messages SET body=?,editedAt=? WHERE id=? AND conversationId=? AND senderId=? AND deletedAt IS NULL" +
    " AND EXISTS (SELECT 1 FROM conversation_members m JOIN conversations c ON c.id=m.conversationId WHERE m.conversationId=? AND m.userId=?" +
    " AND m.leftAt IS NULL AND (c.type='DIRECT' OR m.isMuted=0)) AND " + contactGuard)
    .bind(body,now(),messageId,id,actor.id,id,actor.id,id,actor.id,JSON.stringify([...allowed])).run();
  if (!changed.meta.changes) throw forbidden();
  return messageById(db, actor, id, messageId);
}

export async function removeMessage(db: D1Database, actor: Account, id: string, messageId: string) {
  await participant(db, actor, id);
  await messageById(db, actor, id, messageId);
  const changed = await db.prepare('UPDATE messages SET deletedAt=? WHERE id=? AND conversationId=? AND deletedAt IS NULL AND EXISTS' +
    ' (SELECT 1 FROM conversation_members m WHERE m.conversationId=? AND m.userId=? AND m.leftAt IS NULL' +
    ' AND (m.isAdmin=1 OR messages.senderId=? OR ?=1))')
    .bind(now(),messageId,id,id,actor.id,actor.id,Number(actor.role === 'ADMIN')).run();
  if (!changed.meta.changes) throw forbidden();
  return { message: 'تم حذف الرسالة' };
}

export async function editGroup(db: D1Database, actor: Account, id: string, body: Record<string, unknown>) {
  await groupAdmin(db, actor, id);
  const fields: Record<string, Scalar> = { updatedAt: now() };
  for (const [name, max] of [['title',120],['description',500],['avatarUrl',1000]] as const) {
    if (body[name] !== undefined) fields[name] = body[name] === null && name !== 'title' ? null
      : name === 'title' ? requiredText(body[name], max) : text(body[name], max);
  }
  const avatar = fields.avatarUrl;
  if (typeof avatar === 'string' && avatar && !/^https:\/\/[^\s]+$|^\/uploads\/[^\s]+$/i.test(avatar)) throw badRequest();
  for (const key of ['isClosed','adminOnly']) {
    if (body[key] == null) continue;
    if (typeof body[key] !== 'boolean') throw badRequest();
    fields[key] = Number(body[key]);
  }
  const changed = await db.prepare('UPDATE conversations SET ' + assignments(fields) + ' WHERE id=? AND ' + authorizedGroupAdmin)
    .bind(...Object.values(fields),id,...groupControlArgs(id,actor)).run();
  if (!changed.meta.changes) throw forbidden();
  return rawConversation(db, actor, id);
}

export async function rotateInvite(db: D1Database, actor: Account, id: string, enabled: boolean) {
  await groupAdmin(db, actor, id);
  const inviteCode = enabled ? crypto.randomUUID() : null;
  const changed = await db.prepare('UPDATE conversations SET inviteCode=?,updatedAt=? WHERE id=? AND ' + authorizedGroupAdmin)
    .bind(inviteCode,now(),id,...groupControlArgs(id,actor)).run();
  if (!changed.meta.changes) throw forbidden();
  return { inviteCode };
}

export async function joinInvite(db: D1Database, actor: Account, code: string) {
  if (!uuid.test(code)) throw notFound();
  const record = await db.prepare("SELECT id FROM conversations WHERE inviteCode=? AND type='GROUP' AND isClosed=0")
    .bind(code.toLowerCase()).first<{ id: string }>();
  if (!record) throw notFound();
  const members = await activeMembers(db, record.id);
  if (!members.includes(actor.id)) {
    const allowed = await assertContacts(db, actor, members);
    const changed = await db.prepare("INSERT INTO conversation_members (id,conversationId,userId,joinedAt)" +
      " SELECT ?,c.id,?,? FROM conversations c WHERE c.id=? AND c.inviteCode=? AND c.type='GROUP' AND c.isClosed=0 AND " + contactGuard +
      ' ON CONFLICT(conversationId,userId) DO UPDATE SET leftAt=NULL,joinedAt=excluded.joinedAt,isMuted=0 WHERE conversation_members.leftAt IS NOT NULL')
      .bind(crypto.randomUUID(),actor.id,now(),record.id,code.toLowerCase(),record.id,actor.id,JSON.stringify([...allowed])).run();
    if (!changed.meta.changes && !(await activeMembers(db, record.id)).includes(actor.id)) throw forbidden();
  }
  return { id: record.id };
}

export async function addMembers(db: D1Database, actor: Account, id: string, members: string[]) {
  await groupAdmin(db, actor, id);
  await assertContacts(db, actor, members);
  await db.prepare('INSERT INTO conversation_members (id,conversationId,userId,joinedAt) SELECT r.id,?,r.userId,? FROM ' + memberSource +
    ' r WHERE ' + authorizedGroupAdmin +
    ' ON CONFLICT(conversationId,userId) DO UPDATE SET leftAt=NULL,joinedAt=excluded.joinedAt WHERE conversation_members.leftAt IS NOT NULL')
    .bind(id,now(),asMemberships(members),...groupControlArgs(id,actor)).run();
  await groupAdmin(db, actor, id);
}

const anotherAdmin = 'EXISTS (SELECT 1 FROM conversation_members other WHERE other.conversationId=? AND other.userId<>? AND other.leftAt IS NULL AND other.isAdmin=1)';
export async function changeMember(db: D1Database, actor: Account, id: string, target: string, action: 'admin' | 'mute' | 'remove', flag?: unknown) {
  await groupAdmin(db, actor, id);
  if (action !== 'admin' && target === actor.id) throw badRequest();
  if (action !== 'remove' && typeof flag !== 'boolean') throw badRequest();
  if (!(await activeMembers(db, id)).includes(target)) throw notFound();
  const field = action === 'admin' ? 'isAdmin' : action === 'mute' ? 'isMuted' : 'leftAt';
  const maintainAdmin = (action === 'admin' && !flag) || action === 'remove';
  const preventAdminMute = action === 'mute' && flag;
  const changed = await db.prepare('UPDATE conversation_members SET ' + field +
    '=? WHERE conversationId=? AND userId=? AND leftAt IS NULL AND ' + authorizedGroupAdmin +
    (maintainAdmin ? ' AND (isAdmin=0 OR ' + anotherAdmin + ')' : '') + (preventAdminMute ? ' AND isAdmin=0' : ''))
    .bind(action === 'remove' ? now() : Number(flag),id,target,...groupControlArgs(id,actor),...(maintainAdmin ? [id,target] : [])).run();
  if (!changed.meta.changes) throw badRequest(preventAdminMute ? 'أزل الإشراف عن العضو قبل كتمه' : 'يجب أن يبقى مشرف واحد على الأقل في المجموعة');
}

export async function leaveGroup(db: D1Database, actor: Account, id: string) {
  await participant(db, actor, id);
  const parent = await conversation(db, id);
  if (parent.type !== 'GROUP') throw badRequest('لا يمكن مغادرة محادثة فردية');
  await db.prepare('UPDATE conversation_members SET leftAt=? WHERE conversationId=? AND userId=? AND leftAt IS NULL')
    .bind(now(),id,actor.id).run();
  return { message: 'تمت مغادرة المجموعة' };
}
