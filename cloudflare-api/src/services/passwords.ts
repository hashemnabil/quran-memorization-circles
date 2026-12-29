import bcrypt from 'bcryptjs';
import type { Bindings } from '../types/env.ts';

// Public dummy hash used for the same bcrypt comparison on unknown accounts.
const dummyHash = '$2a$10$' + 'abcdefghijklmnopqrstuu' + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export function verifyPassword(password: string, passwordHash?: string) {
  return bcrypt.compare(password, passwordHash ?? dummyHash);
}

export function hashPassword(env: Bindings, password: string) {
  const rounds = Number(env.BCRYPT_ROUNDS ?? '10');
  if (!Number.isInteger(rounds) || rounds < 10 || rounds > 14) throw new Error('Invalid BCRYPT_ROUNDS');
  return bcrypt.hash(password, rounds);
}
