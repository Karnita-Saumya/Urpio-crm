import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { Inbox as InboxIcon, SearchX } from 'lucide-react-native';

import { ConnectionBanner } from '@/components/ConnectionBanner';
import { ConversationRow } from '@/components/ConversationRow';
import { WorkspaceGate } from '@/components/WorkspaceGate';
import { AppText } from '@/components/ui/AppText';
import { EmptyState } from '@/components/ui/EmptyState';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { SearchBar } from '@/components/ui/SearchBar';
import { useConversations } from '@/hooks/useConversations';
import { useTeam } from '@/hooks/useTeam';
import { contactDisplayName } from '@/lib/format';
import type { Conversation } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

type Filter = 'all' | 'unread' | 'mine' | 'unassigned';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'mine', label: 'Mine' },
  { key: 'unassigned', label: 'Unassigned' },
];

export default function InboxScreen() {
  const { colors, radii, spacing } = useTheme();
  const { session, profile } = useAuth();
  const userId = session?.user.id;
  const { conversations, loading, refreshing, error, refresh, reload, markRead, connectionDown } = useConversations(
    profile?.account_id,
  );
  const { names } = useTeam(profile?.account_id);

  // Coming back to the tab (e.g. from a conversation): refresh quietly, in
  // case a realtime update was missed. The first focus is the initial load.
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current) reload();
      focusedBefore.current = true;
    }, [reload]),
  );
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const totalUnread = conversations.reduce((sum, c) => sum + (c.unread_count > 0 ? 1 : 0), 0);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((c) => {
      if (filter === 'unread' && c.unread_count <= 0) return false;
      if (filter === 'mine' && c.assigned_agent_id !== userId) return false;
      if (filter === 'unassigned' && c.assigned_agent_id) return false;
      if (!q) return true;
      const hay = `${contactDisplayName(c.contact)} ${c.contact?.phone ?? ''} ${c.last_message_text ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [conversations, query, filter, userId]);

  const open = useCallback(
    (c: Conversation) => {
      if (c.unread_count > 0) markRead(c.id).catch(() => {});
      router.push({ pathname: '/conversation/[id]', params: { id: c.id, name: contactDisplayName(c.contact) } });
    },
    [markRead],
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader
        title="Inbox"
        subtitle={totalUnread ? `${totalUnread} unread conversation${totalUnread === 1 ? '' : 's'}` : 'You are all caught up'}
      >
        <SearchBar value={query} onChangeText={setQuery} placeholder="Search name, phone or message" />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <Pressable
                key={f.key}
                onPress={() => setFilter(f.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 7,
                  borderRadius: radii.pill,
                  backgroundColor: active ? colors.primary : colors.surface,
                  borderWidth: 1,
                  borderColor: active ? colors.primary : colors.border,
                }}
              >
                <AppText variant="label" color={active ? colors.onPrimary : colors.textMuted}>
                  {f.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </ScreenHeader>

      <ConnectionBanner visible={connectionDown} />
      <WorkspaceGate>
      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => (
            <ConversationRow
              conversation={item}
              currentUserId={userId}
              assigneeName={item.assigned_agent_id ? names[item.assigned_agent_id] : undefined}
              onPress={open}
            />
          )}
          ItemSeparatorComponent={() => (
            <View style={{ height: 1, backgroundColor: colors.border, marginLeft: 84, marginRight: 20 }} />
          )}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />}
          contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={<SearchX size={30} color={colors.primary} />}
                title="Could not load conversations"
                message={error}
                actionLabel="Try again"
                onAction={refresh}
              />
            ) : query || filter !== 'all' ? (
              <EmptyState
                icon={<SearchX size={30} color={colors.primary} />}
                title="No matches"
                message="Try a different search or filter."
              />
            ) : (
              <EmptyState
                icon={<InboxIcon size={30} color={colors.primary} />}
                title="No conversations yet"
                message="New WhatsApp conversations will appear here as customers message you."
              />
            )
          }
        />
      )}
      </WorkspaceGate>
    </View>
  );
}
