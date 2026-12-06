import { useCallback, useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';
import type { Notification } from '@/lib/types';

function fetchNotifications(userId: string) {
  return supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100)
    .overrideTypes<Notification[], { merge: false }>();
}

type Result = Awaited<ReturnType<typeof fetchNotifications>>;

/**
 * The signed-in user's in-app notifications (the existing `notifications`
 * table). `channelKey` keeps two users of this hook (the list screen and the
 * tab badge) on separate realtime channels.
 */
export function useNotifications(userId: string | null | undefined, channelKey = 'list') {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(({ data, error: err }: Result) => {
    if (err) setError(err.message);
    else {
      setError(null);
      setNotifications(data ?? []);
    }
    setLoading(false);
  }, []);

  const load = useCallback(async () => {
    if (!userId) return;
    apply(await fetchNotifications(userId));
  }, [userId, apply]);

  // Initial load, then reload on any change to this user's rows.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    const reload = () => {
      fetchNotifications(userId).then((result) => {
        if (active) apply(result);
      });
    };
    reload();
    const channel = supabase
      .channel(`mobile-notifications-${channelKey}-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        reload,
      )
      .subscribe();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [userId, channelKey, apply]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const markRead = useCallback(
    async (id: string) => {
      const now = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => (n.id === id && !n.read_at ? { ...n, read_at: now } : n)));
      const { error: err } = await supabase.from('notifications').update({ read_at: now }).eq('id', id).is('read_at', null);
      if (err) load();
    },
    [load],
  );

  const markAllRead = useCallback(async () => {
    if (!userId) return;
    const now = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: now })));
    const { error: err } = await supabase
      .from('notifications')
      .update({ read_at: now })
      .eq('user_id', userId)
      .is('read_at', null);
    if (err) load();
  }, [userId, load]);

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  return { notifications, unreadCount, loading, refreshing, error, refresh, markRead, markAllRead };
}
