import { forbidden } from '../middleware/access.ts';
import { badRequest } from '../validators/accounts.ts';
import type { Account } from './accounts.ts';
import { pageOptions, pageResult } from './query.ts';
import { notFound } from './school-scope.ts';
import { directory } from './users.ts';

export interface Conversation {
  id: string; type: 'DIRECT' | 'GROUP'; title: string | null; description: string | null;
  avatarUrl: string | null; inviteCode: string | null; createdById: string | null;
  lastMessageAt: string | null; createdAt: string; updatedAt: string; adminOnly: number; isClosed: number;
}
export interface Member { id: string; userId: string; isAdmin: number; isMuted: number; lastReadAt: string | null }
type MemberResponse = { id: string; isAdmin: boolean; isMuted: boolean; lastReadAt: string | null;
  user: { id: string; fullName: string; role: string; avatarUrl: string | null } };
type Message = { id: string; body: string; conversationId: string; senderId: string; createdAt: string;
  attachmentUrl: string | null; editedAt: string | null; deletedAt: string | null; sender: string };

export const authorizedMember = 'EXISTS (SELECT 1 FROM conversation_members me WHERE me.conversationId=? AND me.userId=? AND me.leftAt IS NULL)';
export const authorizedGroupAdmin = "EXISTS (SELECT 1 FROM conversations gc JOIN conversation_members gm ON gm.conversationId=gc.id" +
  " WHERE gc.id=? AND gc.type='GROUP' AND gm.userId=? AND gm.leftAt IS NULL AND (gm.isAdmin=1 OR ?=1))";
export const systemAdmin = (actor: Account) => ['FOUNDER', 'ADMIN'].includes(actor.role);
export const groupControlArgs = (id: string, actor: Account) => [id, actor.id, Number(systemAdmin(actor))];

export async function conversation(db: D1Database, id: string) {
  const row = await db.prepare('SELECT * FROM conversations WHERE id=?').bind(id).first<Conversation>();
  if (!row) throw notFound();
  return row;
}

export async function participant(db: D1Database, actor: Account, id: string) {
  const member = await db.prepare('SELECT id,userId,isAdmin,isMuted,lastReadAt FROM conversation_members WHERE conversationId=? AND userId=? AND leftAt IS NULL')
    .bind(id, actor.id).first<Member>();
  if (!member) throw forbidden();
  return member;
}

export async function groupAdmin(db: D1Database, actor: Account, id: string) {
  if ((await conversation(db, id)).type !== 'GROUP') throw badRequest('هذا الإجراء متاح للمجموعات فقط');
  const member = await participant(db, actor, id);
  if (!member.isAdmin && !systemAdmin(actor)) throw forbidden();
  return member;
}

export async function activeMembers(db: D1Database, id: string) {
  return (await db.prepare('SELECT userId FROM conversation_members WHERE conversationId=? AND leftAt IS NULL')
    .bind(id).all<{ userId: string }>()).results.map(row => row.userId);
}
export async function contactIds(db: D1Database, actor: Account) {
  return new Set((await directory(db, actor)).flatMap(row => typeof row.id === 'string' ? [row.id] : []));
}
export async function assertContacts(db: D1Database, actor: Account, requested: string[]) {
  const allowed = await contactIds(db, actor);
  if (requested.some(id => id !== actor.id && !allowed.has(id))) throw forbidden();
  return allowed;
}

const memberRows = "SELECT m.conversationId,m.id,m.isAdmin,m.isMuted,m.lastReadAt,json_object('id',u.id,'fullName',u.fullName," +
  "'role',u.role,'avatarUrl',u.avatarUrl) AS user FROM conversation_members m JOIN users u ON u.id=m.userId WHERE m.leftAt IS NULL";
const memberOrder = ' ORDER BY m.isAdmin DESC,m.joinedAt,m.id';
type MemberRow = Omit<MemberResponse, 'user' | 'isAdmin' | 'isMuted'> & { conversationId: string; user: string; isAdmin: number; isMuted: number };
function memberResponse({ conversationId: _, ...row }: MemberRow): MemberResponse {
  return { ...row, user: JSON.parse(row.user), isAdmin: !!row.isAdmin, isMuted: !!row.isMuted };
}
const flags = (row: Conversation) => ({ ...row, isClosed: !!row.isClosed, adminOnly: !!row.adminOnly });

export async function rawConversation(db: D1Database, actor: Account, id: string) {
  const [rows, members] = await db.batch<Conversation & MemberRow>([
    db.prepare('SELECT * FROM conversations WHERE id=? AND ' + authorizedMember).bind(id, id, actor.id),
    db.prepare(memberRows + ' AND m.conversationId=? AND ' + authorizedMember + memberOrder).bind(id, id, actor.id),
  ]);
  const row = rows.results[0];
  if (!row) throw forbidden();
  return { ...flags(row), members: members.results.map(memberResponse) };
}

const sender = "json_object('id',u.id,'fullName',u.fullName,'role',u.role,'avatarUrl',u.avatarUrl) AS sender";
const messageSource = ' FROM messages msg JOIN users u ON u.id=msg.senderId WHERE msg.deletedAt IS NULL';
const messageResponse = (row: Message) => ({ ...row, sender: JSON.parse(row.sender) });

export async function messageById(db: D1Database, actor: Account, id: string, messageId: string) {
  const row = await db.prepare('SELECT msg.*,' + sender + messageSource +
    ' AND msg.conversationId=? AND msg.id=? AND ' + authorizedMember).bind(id, messageId, id, actor.id).first<Message>();
  if (!row) throw notFound();
  return messageResponse(row);
}

export async function messagePage(db: D1Database, actor: Account, id: string, query: Record<string, string>) {
  await participant(db, actor, id);
  const { page, offset, limit } = pageOptions(query);
  const where = messageSource + ' AND msg.conversationId=? AND ' + authorizedMember;
  const [rows, count] = await db.batch<Message & { total: number }>([
    db.prepare('SELECT msg.*,' + sender + where + ' ORDER BY julianday(msg.createdAt) DESC,msg.id DESC LIMIT ? OFFSET ?')
      .bind(id, id, actor.id, limit, offset),
    db.prepare('SELECT count(*) AS total' + where).bind(id, id, actor.id),
  ]);
  return pageResult(rows.results.reverse().map(messageResponse), count.results[0].total, page, limit);
}

export async function unreadTotal(db: D1Database, id: string) {
  return { count: await db.prepare('SELECT count(*) AS count FROM messages msg JOIN conversation_members m ON m.conversationId=msg.conversationId' +
    ' WHERE m.userId=? AND m.leftAt IS NULL AND msg.deletedAt IS NULL AND msg.senderId<>m.userId' +
    " AND (m.lastReadAt IS NULL OR julianday(msg.createdAt)>julianday(m.lastReadAt))").bind(id).first<number>('count') ?? 0 };
}

type PublicConversation = Awaited<ReturnType<typeof rawConversation>>;
async function withAccess(db: D1Database, actor: Account, row: PublicConversation, member: { isAdmin: boolean; isMuted: boolean },
  allowed: Set<string>, online: Set<string>) {
  const other = row.type === 'DIRECT' ? row.members.find(value => value.user.id !== actor.id)?.user ?? null : null;
  const restricted = row.members.some(value => value.user.id !== actor.id && !allowed.has(value.user.id));
  const activity = other && allowed.has(other.id) ? await db.prepare('SELECT hidden,lastActiveAt FROM user_activity WHERE userId=?')
    .bind(other.id).first<{ hidden: number; lastActiveAt: string | null }>() : null;
  const lastActiveAt = activity && !activity.hidden ? activity.lastActiveAt : null;
  const age = lastActiveAt ? Date.now() - Date.parse(lastActiveAt) : Infinity;
  return {
    title: row.title ?? other?.fullName ?? 'محادثة', avatarUrl: row.avatarUrl ?? other?.avatarUrl ?? null,
    otherUser: other, memberCount: row.members.length, isAdmin: member.isAdmin, contactRestricted: restricted,
    isOnline: !!other && online.has(other.id) && age >= 0 && age < 90000, lastActiveAt,
    canPost: !restricted && (row.type !== 'GROUP' || (!row.isClosed && !member.isMuted && (!row.adminOnly || member.isAdmin))),
  };
}

export async function detailConversation(db: D1Database, actor: Account, id: string, online: Set<string>) {
  const [raw, permitted] = await Promise.all([rawConversation(db, actor, id), contactIds(db, actor)]);
  const member = raw.members.find(row => row.user.id === actor.id);
  if (!member) throw forbidden();
  return { ...raw, ...await withAccess(db, actor, raw, member, permitted, online),
    inviteCode: member.isAdmin || systemAdmin(actor) ? raw.inviteCode : null };
}

export async function listConversations(db: D1Database, actor: Account, online: Set<string>) {
  const [conversations, members, counts, permitted] = await Promise.all([
    db.prepare("SELECT c.*, (SELECT json_object('id',m.id,'conversationId',m.conversationId,'senderId',m.senderId,'body',m.body," +
      "'attachmentUrl',m.attachmentUrl,'editedAt',m.editedAt,'createdAt',m.createdAt,'deletedAt',m.deletedAt," +
      "'sender',json_object('id',u.id,'fullName',u.fullName)) FROM messages m JOIN users u ON u.id=m.senderId" +
      ' WHERE m.conversationId=c.id AND m.deletedAt IS NULL ORDER BY julianday(m.createdAt) DESC,m.id DESC LIMIT 1) AS latest' +
      ' FROM conversations c JOIN conversation_members cm ON cm.conversationId=c.id WHERE cm.userId=? AND cm.leftAt IS NULL' +
      ' ORDER BY c.lastMessageAt IS NULL,julianday(c.lastMessageAt) DESC,julianday(c.createdAt) DESC,c.id')
      .bind(actor.id).all<Conversation & { latest: string | null }>(),
    db.prepare(memberRows + ' AND EXISTS (SELECT 1 FROM conversation_members me WHERE me.conversationId=m.conversationId' +
      ' AND me.userId=? AND me.leftAt IS NULL)' + memberOrder).bind(actor.id).all<MemberRow>(),
    db.prepare('SELECT m.conversationId,count(*) AS total FROM conversation_members m JOIN messages msg ON msg.conversationId=m.conversationId' +
      ' WHERE m.userId=? AND m.leftAt IS NULL AND msg.deletedAt IS NULL AND msg.senderId<>m.userId' +
      ' AND (m.lastReadAt IS NULL OR julianday(msg.createdAt)>julianday(m.lastReadAt)) GROUP BY m.conversationId')
      .bind(actor.id).all<{ conversationId: string; total: number }>(),
    contactIds(db, actor),
  ]);
  const byConversation = new Map<string, MemberResponse[]>();
  for (const member of members.results) {
    const group = byConversation.get(member.conversationId) ?? [];
    group.push(memberResponse(member));
    byConversation.set(member.conversationId, group);
  }
  const unread = new Map(counts.results.map(row => [row.conversationId, row.total]));
  const result = [];
  for (const { latest, ...row } of conversations.results) {
    const group = byConversation.get(row.id) ?? [];
    const me = group.find(member => member.user.id === actor.id);
    if (!me) continue;
    const common = await withAccess(db, actor, { ...flags(row), members: group }, me, permitted, online);
    result.push({ id: row.id, type: row.type, description: row.description, ...common, members: group,
      lastMessage: latest ? JSON.parse(latest) : null, lastMessageAt: row.lastMessageAt,
      unreadCount: unread.get(row.id) ?? 0, isClosed: !!row.isClosed, adminOnly: !!row.adminOnly });
  }
  return result;
}
