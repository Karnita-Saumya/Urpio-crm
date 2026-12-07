import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { isChannelDown, shouldCatchUp } from '@/lib/conversation-logic';
import { supabase } from '@/lib/supabase';
import type { Message } from '@/lib/types';

const PAGE_SIZE = 40;
const MESSAGE_COLUMNS =
  'id, conversation_id, sender_type, sender_id, content_type, content_text, media_url, media_type, template_name, status, created_at';

function fetchPage(conversationId: string, before: string | null) {
  let query = supabase
    .from('messages')
    .select(MESSAGE_COLUMNS)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE);
  if (before) query = query.lt('created_at', before);
  return query.overrideTypes<Message[], { merge: false }>();
}

type Result = Awaited<ReturnType<typeof fetchPage>>;

/**
 * Messages for one conversation, NEWEST FIRST (the list renders inverted).
 * Older pages load on demand; new and updated rows arrive over realtime.
 */
export function useMessages(conversationId: string | undefined) {
  // Which conversation the current `rows` belong to. While it differs from
  // `conversationId`, the first page is still loading.
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [rows, setRows] = useState<Message[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const oldest = useRef<string | null>(null);

  const applyFirstPage = useCallback((id: string, { data, error: err }: Result) => {
    if (err) {
      setError(err.message);
    } else {
      const page = data ?? [];
      setError(null);
      // Keep this conversation's unsent/in-flight bubbles across a reload
      // (catch-up after reconnect, return to foreground).
      setRows((prev) => [...prev.filter((m) => isPendingId(m.id) && m.conversation_id === id), ...page]);
      setHasMore(page.length === PAGE_SIZE);
      oldest.current = page.at(-1)?.created_at ?? null;
    }
    setLoadedId(id);
  }, []);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    fetchPage(conversationId, null).then((result) => {
      if (active) applyFirstPage(conversationId, result);
    });
    return () => {
      active = false;
    };
  }, [conversationId, applyFirstPage]);

  const reload = useCallback(async () => {
    if (!conversationId) return;
    applyFirstPage(conversationId, await fetchPage(conversationId, null));
  }, [conversationId, applyFirstPage]);

  const loadOlder = useCallback(async () => {
    if (!conversationId || loadingOlder || !hasMore || !oldest.current) return;
    setLoadingOlder(true);
    const { data } = await fetchPage(conversationId, oldest.current);
    const page = data ?? [];
    setRows((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...page.filter((m) => !seen.has(m.id))];
    });
    setHasMore(page.length === PAGE_SIZE);
    if (page.length) oldest.current = page[page.length - 1].created_at;
    setLoadingOlder(false);
  }, [conversationId, hasMore, loadingOlder]);

  // ---- Receiving: realtime + catch-up --------------------------------------
  // New/updated rows arrive over realtime. If the channel drops (offline,
  // server restart) or the app was in the background, rows may have been
  // missed, so the first page is re-fetched when the channel recovers and
  // when the app returns to the foreground.
  const [channelStatus, setChannelStatus] = useState<string | null>(null);
  const lastStatus = useRef<string | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    return () => sub.remove();
  }, [conversationId, reload]);

  useEffect(() => {
    if (!conversationId) return;
    lastStatus.current = null;
    const channel = supabase
      .channel(`mobile-messages-${conversationId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const row = payload.new as Message;
          setRows((prev) => (prev.some((m) => m.id === row.id) ? prev : [row, ...prev]));
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const row = payload.new as Message;
          setRows((prev) => prev.map((m) => (m.id === row.id ? { ...m, ...row } : m)));
        },
      )
      .subscribe((status) => {
        if (shouldCatchUp(lastStatus.current, status)) reload();
        lastStatus.current = status;
        setChannelStatus(status);
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, reload]);

  // ---- Optimistic sending -------------------------------------------------
  // A sent message shows immediately as a "sending" bubble with a temporary
  // id. When the API answers with the saved row's id, the bubble takes that
  // id, or is dropped if realtime already delivered the real row.

  const addPending = useCallback(
    (text: string, extra?: Partial<Pick<Message, 'content_type' | 'template_name' | 'media_url' | 'media_type'>>): string => {
      const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const pending: Message = {
        id: tempId,
        conversation_id: conversationId ?? '',
        sender_type: 'agent',
        content_type: 'text',
        content_text: text,
        status: 'sending',
        created_at: new Date().toISOString(),
        ...extra,
      };
      setRows((prev) => [pending, ...prev]);
      return tempId;
    },
    [conversationId],
  );

  const confirmPending = useCallback((tempId: string, realId: string | undefined) => {
    setRows((prev) => {
      if (realId && prev.some((m) => m.id === realId)) return prev.filter((m) => m.id !== tempId);
      return prev.map((m) => (m.id === tempId ? { ...m, id: realId ?? m.id, status: 'sent' } : m));
    });
  }, []);

  const failPending = useCallback((tempId: string) => {
    setRows((prev) => prev.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m)));
  }, []);

  const removePending = useCallback((tempId: string) => {
    setRows((prev) => prev.filter((m) => m.id !== tempId));
  }, []);

  const current = !!conversationId && loadedId === conversationId;
  return {
    messages: current ? rows : [],
    loading: !current,
    loadingOlder,
    hasMore,
    error: current ? error : null,
    reload,
    loadOlder,
    connectionDown: isChannelDown(channelStatus),
    addPending,
    confirmPending,
    failPending,
    removePending,
  };
}

export function isPendingId(id: string): boolean {
  return id.startsWith('pending-');
}
