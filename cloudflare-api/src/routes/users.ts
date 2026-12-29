import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { details, directory, listUsers, stats } from '../repositories/users.ts';
import { bulkDelete, createAccount, deleteAccount, resetPassword, setActive, updateAccount } from '../services/user-management.ts';
import type { ApiEnv } from '../types/env.ts';
import { jsonBody } from '../validators/accounts.ts';
import { currentProfile } from './auth.ts';

export const users = new Hono<ApiEnv>();
const admin = requireAccount(['ADMIN', 'FOUNDER']);
const staff = requireAccount(['ADMIN', 'SUPERVISOR']);

users.get('/me', requireAccount([], false, true), async c => c.json(await currentProfile(c.env.DB, c.get('account'))));
users.get('/directory', requireAccount(), async c => c.json(await directory(c.env.DB, c.get('account'), c.req.query('search'))));
users.get('/staff', staff, async c => c.json(await listUsers(c.env.DB, c.req.query(), true)));
users.get('/stats', admin, async c => c.json(await stats(c.env.DB)));
users.get('/', admin, async c => c.json(await listUsers(c.env.DB, c.req.query(), false)));
users.get('/:id', admin, async c => c.json(await details(c.env.DB, c.req.param('id'))));
users.post('/', admin, async c => c.json(await createAccount(c.env, c.get('account'), await jsonBody(c.req.raw)), 201));
users.post('/bulk-delete', admin, async c => c.json(await bulkDelete(c.env.DB, c.get('account'), (await jsonBody(c.req.raw)).ids), 201));
users.patch('/:id', admin, async c => c.json(await updateAccount(c.env, c.get('account'), c.req.param('id'), await jsonBody(c.req.raw))));
users.patch('/:id/reset-password', admin, async c => c.json(await resetPassword(c.env, c.get('account'), c.req.param('id'), (await jsonBody(c.req.raw)).newPassword)));
users.patch('/:id/activate', admin, async c => c.json(await setActive(c.env.DB, c.get('account'), c.req.param('id'), true)));
users.patch('/:id/deactivate', admin, async c => c.json(await setActive(c.env.DB, c.get('account'), c.req.param('id'), false)));
users.delete('/:id', admin, async c => c.json(await deleteAccount(c.env.DB, c.get('account'), c.req.param('id'))));
