// Pure conversation rules shared by the inbox and conversation screens.
// Deliberately import-free so it can be unit-tested with `node --test`.
// Mirrors the web CRM (src/components/inbox/message-thread.tsx,
// src/lib/inbox/assignment.ts) and the database's RLS policies.

export type ConversationStatus = 'open' | 'pending' | 'closed';
export type AccountRole = 'owner' | 'admin' | 'agent' | 'viewer';

export const STATUS_OPTIONS: readonly { value: ConversationStatus; label: string; description: string }[] = [
  { value: 'open', label: 'Open', description: 'Needs attention' },
  { value: 'pending', label: 'Pending', description: 'Waiting on the customer or a teammate' },
  { value: 'closed', label: 'Closed', description: 'Resolved' },
];

export function statusLabel(status: string | null | undefined): string {
  return STATUS_OPTIONS.find((s) => s.value === status)?.label ?? 'Open';
}

/**
 * The `conversations_update` RLS policy requires `agent` or above. A viewer's
 * UPDATE silently matches zero rows, so the app hides the controls instead.
 */
export function canManageConversations(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'agent';
}

/**
 * Same rule as the web's `resolveAssignmentResult`: the database trigger
 * (enforce_conversation_assignee_membership) can drop an assignee who is no
 * longer a member, so the value read back is the truth.
 */
export function resolveAssignment(
  requestedAgentId: string | null,
  storedAgentId: string | null | undefined,
): { assignedAgentId: string | null; rejected: boolean } {
  const assignedAgentId = storedAgentId ?? null;
  return { assignedAgentId, rejected: assignedAgentId !== requestedAgentId };
}

/** Display text for a conversation's assignee. */
export function assigneeLabel(
  assignedAgentId: string | null | undefined,
  currentUserId: string | null | undefined,
  names: Readonly<Record<string, string>>,
): string {
  if (!assignedAgentId) return 'Unassigned';
  if (assignedAgentId === currentUserId) return 'You';
  return names[assignedAgentId]?.trim() || 'Teammate';
}

/** Immutable patch of one conversation in a list. */
export function patchById<T extends { id: string }>(list: readonly T[], id: string, patch: Partial<T>): T[] {
  return list.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

/**
 * Supabase realtime channel states → "are live updates flowing?".
 * SUBSCRIBED is the only healthy state; CHANNEL_ERROR / TIMED_OUT / CLOSED
 * mean updates may be missed until the channel recovers.
 */
export function isLiveChannelStatus(status: string | null | undefined): boolean {
  return status === 'SUBSCRIBED';
}

/**
 * Whether to tell the user live updates are interrupted. `null` means "still
 * connecting for the first time", which is not shown as an outage.
 */
export function isChannelDown(status: string | null | undefined): boolean {
  return status != null && status !== 'SUBSCRIBED';
}

/**
 * Whether a channel transition should trigger a catch-up reload: it
 * (re)connected after having been unhealthy, so rows may have been missed.
 */
export function shouldCatchUp(previous: string | null | undefined, next: string): boolean {
  return next === 'SUBSCRIBED' && previous != null && previous !== 'SUBSCRIBED';
}
