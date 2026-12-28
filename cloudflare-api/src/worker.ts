import app from './index.ts';
import { drainFcm } from './services/push.ts';
import type { Bindings } from './types/env.ts';

export { SchoolRealtime } from './durable/realtime.ts';
export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Bindings) {
    await drainFcm(env);
  },
} satisfies ExportedHandler<Bindings>;
