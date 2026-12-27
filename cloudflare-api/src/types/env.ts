import type { Account } from '../repositories/accounts.ts';

export interface Bindings {
  DB: D1Database;
  SCHOOL_STORAGE: R2Bucket;
  JWT_ACCESS_SECRET?: string;
  JWT_ACCESS_EXPIRES_IN?: string;
  JWT_REFRESH_EXPIRES_IN?: string;
  BCRYPT_ROUNDS?: string;
}

export type ApiEnv = { Bindings: Bindings; Variables: { account: Account } };
