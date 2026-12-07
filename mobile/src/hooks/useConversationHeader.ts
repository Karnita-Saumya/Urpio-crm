import { useCallback, useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';
import type { Contact, Conversation } from '@/lib/types';

export type ConversationHeader = Pick<
  Conversation,
  'id' | 'account_id' | 'status' | 'unread_count' | 'assigned_agent_id' | 'contact_id'
> & {
  contact: Contact | null;
  /** Newest inbound (customer) message time; drives the 24-hour window. */
  last_inbound_at?: string | null;
};

const HEADER_SELECT =
  'id, account_id, status, unread_count, assigned_agent_id, contact_id, last_inbound_at, contact:contacts(id, account_id, phone, name, email, company, avatar_url, wa_username, created_at)';

function markRead(id: string) {
  supabase.from('conversations').update({ unread_count: 0 }).eq('id', id).then(() => {});
}

/**
 * The open conversation's own row (status, assignee, customer), kept live:
 * changes made elsewhere (web inbox, another agent, automations) arrive over
 * realtime. While the thread is open it stays read — a new inbound message
 * bumps `unread_count` and it is reset, as the web thread does.
 */
export function useConversationHeader(id: string | undefined) {
  const [header, setHeader] = useState<ConversationHeader | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!id) return;
    let active = true;
    supabase
      .from('conversations')
      .select(HEADER_SELECT)
      .eq('id', id)
      .maybeSingle<ConversationHeader>()
      .then(({ data, error }) => {
        if (!active) return;
        if (!data) {
          if (!error) setNotFound(true);
          return;
        }
        setHeader(data);
        if (data.unread_count > 0) markRead(id);
      });

    const channel = supabase
      .channel(`mobile-conversation-${id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'conversations', filter: `id=eq.${id}` },
        (payload) => {
          const row = payload.new as Partial<ConversationHeader>;
          setHeader((prev) =>
            prev
              ? {
                  ...prev,
                  status: row.status ?? prev.status,
                  assigned_agent_id: row.assigned_agent_id === undefined ? prev.assigned_agent_id : row.assigned_agent_id,
                  last_inbound_at: row.last_inbound_at === undefined ? prev.last_inbound_at : row.last_inbound_at,
                  unread_count: 0,
                }
              : prev,
          );
          if ((row.unread_count ?? 0) > 0) markRead(id);
        },
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [id]);

  const patchHeader = useCallback((patch: Partial<ConversationHeader>) => {
    setHeader((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  return { header, notFound, patchHeader };
}
