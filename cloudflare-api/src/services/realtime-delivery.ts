import type { Context } from 'hono';
import type { ApiEnv } from '../types/env.ts';

export interface LiveNotice {
  userId: string;
  isRead: number;
  data: string | null;
}

export function deliverNotices(context: Context<ApiEnv>, notices: LiveNotice[]) {
  const { REALTIME, REALTIME_ENABLED } = context.env;
  if (!notices.length || REALTIME_ENABLED !== 'true' || !REALTIME) return;
  const hub = REALTIME.get(REALTIME.idFromName('school'));
  context.executionCtx.waitUntil(Promise.allSettled(notices.map(row => hub.fetch('https://realtime.internal/deliver', {
    method: 'POST',
    body: JSON.stringify({ userId: row.userId, notification: { ...row, isRead: !!row.isRead, data: JSON.parse(row.data ?? 'null') } }),
  }))));
}

type ChatEvent = 'chat:message' | 'chat:inbox' | 'chat:read' | 'chat:conversation-updated' | 'chat:message-edited' | 'chat:message-deleted';

export function deliverChat(context: Context<ApiEnv>, event: ChatEvent, room: string, payload: unknown, recipients?: string[]) {
  const { REALTIME, REALTIME_ENABLED } = context.env;
  if (REALTIME_ENABLED !== 'true' || !REALTIME) return;
  const hub = REALTIME.get(REALTIME.idFromName('school'));
  context.executionCtx.waitUntil(hub.fetch('https://realtime.internal/deliver', {
    method: 'POST', body: JSON.stringify({ chat: { event, room, payload, recipients } }),
  }));
}

export async function onlineChatUsers(context: Context<ApiEnv>): Promise<Set<string>> {
  const { REALTIME, REALTIME_ENABLED } = context.env;
  if (REALTIME_ENABLED !== 'true' || !REALTIME) return new Set();
  try {
    const response = await REALTIME.get(REALTIME.idFromName('school')).fetch('https://realtime.internal/online');
    return response.ok ? new Set(await response.json<string[]>()) : new Set();
  } catch {
    return new Set();
  }
}
