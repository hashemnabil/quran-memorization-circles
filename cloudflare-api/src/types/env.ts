import type { Account } from '../repositories/accounts.ts';

export interface Bindings {
  DB: D1Database;
  /** Neon PostgreSQL connection supplied by Cloudflare Hyperdrive.
   *  D1 remains required for local tests until repositories are migrated. */
  HYPERDRIVE?: Hyperdrive;
  REALTIME?: DurableObjectNamespace;
  REALTIME_ENABLED?: string;
  SCHOOL_STORAGE: R2Bucket;
  JWT_ACCESS_SECRET?: string;
  MEDIA_LINK_SECRET?: string;
  CLOUDINARY_CLOUD_NAME?: string;
  JWT_ACCESS_EXPIRES_IN?: string;
  JWT_REFRESH_EXPIRES_IN?: string;
  BCRYPT_ROUNDS?: string;
  PUSH_ENABLED?: string;
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
  PUSH_INCLUDE_CONTENT?: string;
}

export type ApiEnv = { Bindings: Bindings; Variables: { account: Account; sessionId: string } };
