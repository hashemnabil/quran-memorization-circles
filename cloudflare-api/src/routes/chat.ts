import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import { detailConversation, listConversations, messagePage, unreadTotal } from '../repositories/chat.ts';
import { addMembers, changeMember, createDirect, createGroup, editGroup, editMessage, joinInvite, leaveGroup,
  markRead, memberIds, removeMessage, rotateInvite, sendMessage, userId } from '../services/chat-writes.ts';
import { deliverChat, deliverNotices, onlineChatUsers } from '../services/realtime-delivery.ts';
import type { ApiEnv } from '../types/env.ts';
import { jsonBody, requiredText } from '../validators/accounts.ts';

export const chat = new Hono<ApiEnv>();
chat.use('*', requireAccount(), bodyLimit({ maxSize: 65536 }));
chat.post('/join/:code', async c => {
  const result = await joinInvite(c.env.DB, c.get('account'), c.req.param('code'));
  deliverChat(c, 'chat:conversation-updated', result.id, { conversationId: result.id });
  return c.json(result, 201);
});
chat.get('/conversations', async c => c.json(await listConversations(c.env.DB, c.get('account'), await onlineChatUsers(c))));
chat.get('/unread-count', async c => c.json(await unreadTotal(c.env.DB, c.get('account').id)));
chat.get('/conversations/:id', async c => c.json(await detailConversation(c.env.DB, c.get('account'), c.req.param('id'), await onlineChatUsers(c))));
chat.get('/conversations/:id/messages', async c => c.json(await messagePage(c.env.DB, c.get('account'), c.req.param('id'), c.req.query())));
chat.post('/conversations/direct', async c => c.json(await createDirect(c.env.DB, c.get('account'), userId((await jsonBody(c.req.raw)).userId)), 201));
chat.post('/conversations/group', async c => {
  const result = await createGroup(c.env.DB, c.get('account'), await jsonBody(c.req.raw));
  deliverNotices(c, result.alerts);
  return c.json(result.value, 201);
});
chat.post('/conversations/:id/messages', async c => {
  const id = c.req.param('id');
  const result = await sendMessage(c.env.DB, c.get('account'), id, await jsonBody(c.req.raw));
  deliverChat(c, 'chat:message', id, result.value);
  deliverChat(c, 'chat:inbox', id, { conversationId: id, message: result.value }, result.recipients);
  deliverNotices(c, result.alerts);
  return c.json(result.value, 201);
});
chat.patch('/conversations/:id/read', async c => {
  const id = c.req.param('id');
  const actor = c.get('account');
  const result = await markRead(c.env.DB, actor, id);
  const payload = { conversationId: id, userId: actor.id };
  deliverChat(c, 'chat:read', id, payload);
  deliverChat(c, 'chat:read', id, payload, [actor.id]);
  return c.json(result);
});
chat.patch('/conversations/:id', async c => {
  const id = c.req.param('id');
  const result = await editGroup(c.env.DB, c.get('account'), id, await jsonBody(c.req.raw));
  deliverChat(c, 'chat:conversation-updated', id, { conversationId: id, title: result.title, isClosed: result.isClosed, adminOnly: result.adminOnly });
  return c.json(result);
});
chat.post('/conversations/:id/invite', async c => {
  const id = c.req.param('id');
  const result = await rotateInvite(c.env.DB, c.get('account'), id, (await jsonBody(c.req.raw)).enabled === true);
  deliverChat(c, 'chat:conversation-updated', id, { conversationId: id });
  return c.json(result, 201);
});
chat.post('/conversations/:id/members', async c => {
  const id = c.req.param('id');
  const actor = c.get('account');
  await addMembers(c.env.DB, actor, id, memberIds((await jsonBody(c.req.raw)).memberIds));
  deliverChat(c, 'chat:conversation-updated', id, { conversationId: id });
  return c.json(await detailConversation(c.env.DB, actor, id, await onlineChatUsers(c)), 201);
});
chat.patch('/conversations/:id/members/:userId/mute', async c => {
  const { id, userId: target } = c.req.param();
  const actor = c.get('account');
  await changeMember(c.env.DB, actor, id, target, 'mute', (await jsonBody(c.req.raw)).isMuted);
  deliverChat(c, 'chat:conversation-updated', id, { conversationId: id });
  return c.json(await detailConversation(c.env.DB, actor, id, await onlineChatUsers(c)));
});
chat.patch('/conversations/:id/members/:userId', async c => {
  const { id, userId: target } = c.req.param();
  const actor = c.get('account');
  await changeMember(c.env.DB, actor, id, target, 'admin', (await jsonBody(c.req.raw)).isAdmin);
  deliverChat(c, 'chat:conversation-updated', id, { conversationId: id });
  return c.json(await detailConversation(c.env.DB, actor, id, await onlineChatUsers(c)));
});
chat.delete('/conversations/:id/members/me', async c => c.json(await leaveGroup(c.env.DB, c.get('account'), c.req.param('id'))));
chat.delete('/conversations/:id/members/:userId', async c => {
  const { id, userId: target } = c.req.param();
  const actor = c.get('account');
  await changeMember(c.env.DB, actor, id, target, 'remove');
  deliverChat(c, 'chat:conversation-updated', id, { conversationId: id });
  return c.json(await detailConversation(c.env.DB, actor, id, await onlineChatUsers(c)));
});
chat.patch('/conversations/:id/messages/:messageId', async c => {
  const { id, messageId } = c.req.param();
  const result = await editMessage(c.env.DB, c.get('account'), id, messageId, requiredText((await jsonBody(c.req.raw)).body, 4000));
  deliverChat(c, 'chat:message-edited', id, result);
  return c.json(result);
});
chat.delete('/conversations/:id/messages/:messageId', async c => {
  const { id, messageId } = c.req.param();
  const result = await removeMessage(c.env.DB, c.get('account'), id, messageId);
  deliverChat(c, 'chat:message-deleted', id, { conversationId: id, messageId });
  return c.json(result);
});

