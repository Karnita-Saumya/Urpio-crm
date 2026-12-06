import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { isChannelDown, patchById, shouldCatchUp } from '@/lib/conversation-logic';
import { supabase } from '@/lib/supabase';
import type { Contact, Conversation, Tag } from '@/lib/types';

// Same embed the web inbox uses (src/lib/inbox/conversations.ts).
const CONVERSATION_SELECT = '*, contact:contacts(*, contact_tags(tags(*)))';

type RawContact = Contact & { contact_tags?: { tags: Tag | null }[] };
type RawConversation = Omit<Conversation, 'contact'> & { contact?: RawContact | null };

function flatten(row: RawConversation): Conversation {
  const { contact, ...rest } = row;
  if (!contact) return { ...rest, contact: null };
  const { contact_tags, ...c } = contact;
  return {
    ...rest,
    contact: { ...c, tags: (contact_tags ?? []).map((ct) => ct.tags).filter((t): t is Tag => !!t) },
  };
}

function fetchConversations(accountId: string) {
  return supabase
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('account_id', accountId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(200);
}

type Result = Awaited<ReturnType<typeof fetchConversations>>;

export function useConversations(accountId: string | null | undefined) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(({ data, error: err }: Result) => {
    if (err) setError(err.message);
    else {
      setError(null);
      setConversations(((data ?? []) as RawConversation[]).map(flatten));
    }
    setLoading(false);
  }, []);

  // Initial load, then live updates: any change to this account's
  // conversations (new message, assignment, read state) reloads the list.
  // RLS still filters what the realtime channel delivers.
  // A dropped channel or time in the background can miss changes, so the
  // list is re-fetched when the channel recovers and on return to foreground.
  const [channelStatus, setChannelStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    let lastStatus: string | null = null;
    const reload = () => {
      fetchConversations(accountId).then((result) => {
        if (active) apply(result);
      });
    };
    reload();
    const channel = supabase
      .channel(`mobile-conversations-${accountId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations', filter: `account_id=eq.${accountId}` },
        reload,
      )
      .subscribe((status) => {
        if (shouldCatchUp(lastStatus, status)) reload();
        lastStatus = status;
        if (active) setChannelStatus(status);
      });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    return () => {
      active = false;
      appState.remove();
      supabase.removeChannel(channel);
    };
  }, [accountId, apply]);

  const refresh = useCallback(async () => {
    if (!accountId) return;
    setRefreshing(true);
    apply(await fetchConversations(accountId));
    setRefreshing(false);
  }, [accountId, apply]);

  /** Quiet reload (no pull-to-refresh spinner), e.g. when the tab regains focus. */
  const reload = useCallback(async () => {
    if (!accountId) return;
    apply(await fetchConversations(accountId));
  }, [accountId, apply]);

  /** Optimistically clear a badge, then persist it (as the web inbox does). */
  const markRead = useCallback(async (conversationId: string) => {
    setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c)));
    await supabase.from('conversations').update({ unread_count: 0 }).eq('id', conversationId);
  }, []);

  /** Apply a local change (e.g. status/assignment saved from a thread) immediately. */
  const patchConversation = useCallback((id: string, patch: Partial<Conversation>) => {
    setConversations((prev) => patchById(prev, id, patch));
  }, []);

  return {
    conversations,
    loading,
    refreshing,
    error,
    refresh,
    reload,
    markRead,
    patchConversation,
    connectionDown: isChannelDown(channelStatus),
  };
}
