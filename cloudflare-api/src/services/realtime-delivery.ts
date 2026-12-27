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
