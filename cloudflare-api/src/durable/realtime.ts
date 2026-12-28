import { bySession } from '../repositories/accounts.ts';
import { directory } from '../repositories/users.ts';
import { sessionClaims } from '../services/sessions.ts';
import { ackFrame, eventFrame, namespaceConnect, readEvent, realtimeNamespace } from '../services/realtime-wire.ts';
import type { Bindings } from '../types/env.ts';

type Attachment = {
  id: string; openedAt: number; pongAt: number; session?: { userId: string; sid: string; expires: number };
  excludedRooms?: string[];
};

const pingInterval = 25000;
const pingTimeout = 20000;
const chatEvents = new Set(['chat:message', 'chat:inbox', 'chat:read', 'chat:conversation-updated', 'chat:message-edited', 'chat:message-deleted']);
const allowedOrigin = new Set(['https://quranschoolps.com', 'https://www.quranschoolps.com']);

export class SchoolRealtime {
  constructor(private readonly state: DurableObjectState, private readonly env: Bindings) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // The Worker only forwards the public Socket.IO path. Internal delivery uses the binding.
    if (url.pathname === '/online' && request.method === 'GET') {
      const online = new Set<string>();
      for (const socket of this.state.getWebSockets()) {
        const attachment = socket.deserializeAttachment() as Attachment;
        if (attachment.session && socket.readyState === WebSocket.OPEN && await this.user(socket, attachment)) online.add(attachment.session.userId);
      }
      return Response.json([...online]);
    }
    if (url.pathname === '/deliver' && request.method === 'POST') {
      const signal = await request.json<{ userId?: string; notification?: unknown; revision?: string; chat?: { event: string; room: string; payload: unknown; recipients?: string[] } }>();
      if (typeof signal.userId === 'string' && signal.notification) {
        await this.deliver('notification:new', { notification: signal.notification }, signal.userId);
      }
      if (typeof signal.revision === 'string' && /^\d+$/.test(signal.revision)) {
        await this.deliver('data:changed', { revision: signal.revision });
      }
      if (signal.chat && chatEvents.has(signal.chat.event) && typeof signal.chat.room === 'string') {
        const { event, room, payload, recipients } = signal.chat;
        await this.deliver(event, payload, undefined, room, undefined, recipients && new Set(recipients));
      }
      return new Response(null, { status: 204 });
    }
    const origin = request.headers.get('Origin');
    if (url.pathname.replace(/\/$/, '') !== '/socket.io' || url.searchParams.get('EIO') !== '4' ||
        url.searchParams.get('transport') !== 'websocket' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket transport required', { status: 400 });
    }
    if (origin && !allowedOrigin.has(origin)) return new Response('Forbidden origin', { status: 403 });
    if (this.state.getWebSockets().length >= 1000) return new Response('Connection limit', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    const id = crypto.randomUUID();
    const now = Date.now();
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ id, openedAt: now, pongAt: now } satisfies Attachment);
    server.send('0' + JSON.stringify({ sid: id, upgrades: [], pingInterval, pingTimeout, maxPayload: 8192 }));
    if (await this.state.storage.getAlarm() === null) await this.state.storage.setAlarm(now + pingInterval);
    return new Response(null, { status: 101, webSocket: client });
  }

  private async user(socket: WebSocket, attachment: Attachment) {
    const session = attachment.session;
    const account = session && session.expires > Date.now()
      ? await bySession(this.env.DB, session.userId, session.sid) : null;
    if (!account || account.mustChangePassword) {
      socket.close(1008, 'Session unavailable');
      return null;
    }
    return account;
  }

  private async joined(userId: string, conversationId: string) {
    return !!await this.env.DB.prepare('SELECT id FROM conversation_members WHERE conversationId = ? AND userId = ? AND leftAt IS NULL')
      .bind(conversationId, userId).first();
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string' || message.length > 8192) {
      socket.close(1003, 'Unsupported packet');
      return;
    }
    const attachment = socket.deserializeAttachment() as Attachment;
    if (message === '3') {
      attachment.pongAt = Date.now();
      socket.serializeAttachment(attachment);
      return;
    }
    if (!attachment.session) {
      const token = namespaceConnect(message);
      const claims = token && await sessionClaims(this.env, token);
      const account = claims && await bySession(this.env.DB, claims.userId, claims.sessionId);
      if (!claims || !account || account.mustChangePassword) {
        socket.send('44' + realtimeNamespace + ',' + JSON.stringify({ message: 'رمز الدخول غير صالح' }));
        socket.close(1008, 'Unauthorized');
        return;
      }
      attachment.session = { userId: account.id, sid: claims.sessionId, expires: claims.expiresAt };
      socket.serializeAttachment(attachment);
      const [contacts, revision] = await Promise.all([
        directory(this.env.DB, account),
        this.env.DB.prepare('SELECT CAST(COALESCE(max(seq),0) AS TEXT) AS revision FROM sync_changes').first<string>('revision'),
      ]);
      const online = new Set(this.state.getWebSockets().flatMap(peer => {
        const session = (peer.deserializeAttachment() as Attachment).session;
        return session && session.expires > Date.now() ? [session.userId] : [];
      }));
      const visibleIds = contacts.flatMap(row => typeof row.id === 'string' && online.has(row.id) ? [row.id] : []);
      const { results: visible } = await this.env.DB.prepare("SELECT userId FROM user_activity WHERE hidden = 0" +
        " AND julianday(lastActiveAt) BETWEEN julianday('now','-90 seconds') AND julianday('now')" +
        ' AND userId IN (SELECT value FROM json_each(?))').bind(JSON.stringify(visibleIds)).all<{ userId: string }>();
      socket.send('40' + realtimeNamespace + ',' + JSON.stringify({ sid: attachment.id }));
      socket.send(eventFrame('connected', { userId: account.id, onlineUsers: visible.map(row => row.userId) }));
      socket.send(eventFrame('data:changed', { revision: revision ?? '0' }));
      return;
    }
    if (message === '41' + realtimeNamespace + ',') {
      socket.close(1000, 'Disconnected');
      return;
    }
    const event = readEvent(message);
    if (!event) return;
    const user = await this.user(socket, attachment);
    if (!user) return;
    const value = event.value as { conversationId?: unknown; isTyping?: unknown } | undefined;
    const conversation = value?.conversationId;
    let ok = false;
    if (event.name === 'activity:ping') {
      await this.env.DB.prepare("INSERT INTO user_activity (userId,lastActiveAt) VALUES (?,?) ON CONFLICT(userId) DO UPDATE" +
        " SET lastActiveAt = excluded.lastActiveAt WHERE lastActiveAt IS NULL OR julianday(lastActiveAt) <= julianday('now','-30 seconds')")
        .bind(user.id, new Date().toISOString()).run();
      ok = true;
    } else if (event.name === 'activity:privacy-changed') {
      await this.presence(user.id);
      ok = true;
    } else if (typeof conversation === 'string' && conversation.length <= 64 &&
        ['conversation:join', 'conversation:leave', 'typing'].includes(event.name) && await this.joined(user.id, conversation)) {
      if (event.name === 'typing') {
        await this.deliver('typing', { conversationId: conversation, userId: user.id, fullName: user.fullName,
          isTyping: value?.isTyping === true }, undefined, conversation, socket);
      } else {
        const excluded = new Set(attachment.excludedRooms ?? []);
        if (event.name === 'conversation:leave' && excluded.size < 200) excluded.add(conversation);
        else if (event.name === 'conversation:join') excluded.delete(conversation);
        socket.serializeAttachment({ ...attachment, excludedRooms: [...excluded] });
      }
      ok = true;
    }
    if (event.ack) socket.send(ackFrame(event.ack, ok));
  }

  private async presence(userId: string) {
    const visible = await this.env.DB.prepare('SELECT 1 AS visible FROM user_activity WHERE userId = ? AND hidden = 0' +
      " AND julianday(lastActiveAt) BETWEEN julianday('now','-90 seconds') AND julianday('now')")
      .bind(userId).first<number>('visible');
    const peers = this.state.getWebSockets();
    const online = !!visible && peers.some(socket => socket.readyState === WebSocket.OPEN &&
      (socket.deserializeAttachment() as Attachment).session?.userId === userId);
    for (const peer of peers) {
      const attachment = peer.deserializeAttachment() as Attachment;
      if (!attachment.session || attachment.session.userId === userId || peer.readyState !== WebSocket.OPEN) continue;
      const account = await this.user(peer, attachment);
      if (account && (await directory(this.env.DB, account)).some(row => row.id === userId)) {
        peer.send(eventFrame('presence:update', { userId, online }));
      }
    }
  }

  private async deliver(event: string, payload: unknown, recipient?: string, room?: string, except?: WebSocket, recipients?: Set<string>) {
    const frame = eventFrame(event, payload);
    for (const socket of this.state.getWebSockets()) {
      if (socket === except || socket.readyState !== WebSocket.OPEN) continue;
      const attachment = socket.deserializeAttachment() as Attachment;
      if (!attachment.session || (recipient && attachment.session.userId !== recipient) ||
          (room && !recipients && attachment.excludedRooms?.includes(room)) ||
          (recipients && !recipients.has(attachment.session.userId))) continue;
      const user = await this.user(socket, attachment);
      if (!user || (room && !await this.joined(user.id, room))) continue;
      socket.send(frame);
    }
  }

  async webSocketClose(socket: WebSocket) {
    socket.close();
    const attachment = socket.deserializeAttachment() as Attachment;
    if (attachment.session) await this.presence(attachment.session.userId);
  }

  async alarm() {
    const now = Date.now();
    let remaining = false;
    for (const socket of this.state.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const attachment = socket.deserializeAttachment() as Attachment;
      if (now - attachment.pongAt > pingInterval + pingTimeout ||
          (attachment.session ? !await this.user(socket, attachment) : now - attachment.openedAt > pingInterval)) {
        socket.close(1008, 'Connection expired');
        continue;
      }
      socket.send('2');
      remaining = true;
    }
    if (remaining) await this.state.storage.setAlarm(now + pingInterval);
  }
}
