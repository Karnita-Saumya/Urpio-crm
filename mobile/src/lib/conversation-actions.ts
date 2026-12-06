import { resolveAssignment, type ConversationStatus } from './conversation-logic';
import { supabase } from './supabase';

// Conversation updates, done the same way as the web inbox
// (message-thread.tsx handleStatusChange / handleAssignChange): a direct
// UPDATE on `conversations`, bounded by RLS (`conversations_update`: agent+).
//
// Each update reads the row back. RLS turns a forbidden UPDATE into "0 rows",
// not an error, so an empty read-back means "not allowed".

const NOT_ALLOWED = 'You do not have permission to change this conversation.';

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: string };

export async function updateConversationStatus(
  conversationId: string,
  status: ConversationStatus,
): Promise<ActionResult<ConversationStatus>> {
  const { data, error } = await supabase
    .from('conversations')
    .update({ status })
    .eq('id', conversationId)
    .select('status')
    .maybeSingle<{ status: ConversationStatus }>();
  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: NOT_ALLOWED };
  return { ok: true, value: data.status };
}

export async function assignConversation(
  conversationId: string,
  agentId: string | null,
): Promise<ActionResult<string | null>> {
  const { data, error } = await supabase
    .from('conversations')
    .update({ assigned_agent_id: agentId })
    .eq('id', conversationId)
    .select('assigned_agent_id')
    .maybeSingle<{ assigned_agent_id: string | null }>();
  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: NOT_ALLOWED };

  const { assignedAgentId, rejected } = resolveAssignment(agentId, data.assigned_agent_id);
  if (rejected) {
    return { ok: false, error: 'That teammate is no longer a member of this workspace.' };
  }
  return { ok: true, value: assignedAgentId };
}
