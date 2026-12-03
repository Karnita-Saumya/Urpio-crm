-- Urpio: messages are written by the server only.
--
-- `messages_modify` was FOR ALL to any agent. So a signed-in agent (or a stolen mobile
-- token) could PostgREST-insert a message that looks like it came from a teammate or
-- the AI, forge or flip `status`, `error_*` or `message_id`, or delete history, all
-- without ever going through /api/whatsapp/send, Meta, or the webhook.
--
-- Nothing legitimate does that. The browser only ever READS `messages` (the thread
-- view and realtime); every write is server-side:
--   * inbound + status updates  -> the Meta webhook (service role)
--   * agent sends               -> /api/whatsapp/send and /api/v1/messages
--                                  (service role, after the role + account checks)
--   * flows / automations / AI  -> their engines (service role)
--
-- So clients keep SELECT (messages_select, unchanged: any account member) and lose
-- INSERT/UPDATE/DELETE. `service_role` bypasses RLS and keeps its privileges.
-- Cascading deletes (deleting a conversation or contact) are performed by the
-- foreign-key machinery as the table owner and are not affected.

DROP POLICY IF EXISTS messages_modify ON messages;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.messages FROM anon, authenticated;
