import { router } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { BellOff, CheckCheck, SearchX, UserCheck } from 'lucide-react-native';

import { AppText } from '@/components/ui/AppText';
import { EmptyState } from '@/components/ui/EmptyState';
import { PressableScale } from '@/components/ui/PressableScale';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useNotifications } from '@/hooks/useNotifications';
import { formatListTime } from '@/lib/format';
import type { Notification } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

export default function NotificationsScreen() {
  const { colors, radii, spacing } = useTheme();
  const { session } = useAuth();
  const { notifications, unreadCount, loading, refreshing, error, refresh, markRead, markAllRead } = useNotifications(
    session?.user.id,
  );

  const open = (n: Notification) => {
    if (!n.read_at) markRead(n.id).catch(() => {});
    if (n.conversation_id) {
      router.push({ pathname: '/conversation/[id]', params: { id: n.conversation_id } });
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader
        title="Notifications"
        subtitle={unreadCount ? `${unreadCount} new` : 'Nothing new'}
        right={
          unreadCount ? (
            <Pressable
              onPress={markAllRead}
              accessibilityRole="button"
              accessibilityLabel="Mark all as read"
              hitSlop={8}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: radii.pill,
                backgroundColor: pressed ? colors.primarySoft : colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
              })}
            >
              <CheckCheck size={16} color={colors.primary} />
              <AppText variant="label" tone="primary">
                Mark all read
              </AppText>
            </Pressable>
          ) : null
        }
      />

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 24, gap: spacing.sm, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />}
          renderItem={({ item }) => {
            const unread = !item.read_at;
            return (
              <PressableScale
                onPress={() => open(item)}
                scaleTo={0.98}
                accessibilityRole="button"
                accessibilityLabel={`${item.title}${unread ? ', unread' : ''}`}
                style={{
                  flexDirection: 'row',
                  gap: spacing.md,
                  padding: spacing.lg,
                  borderRadius: radii.xl,
                  backgroundColor: unread ? colors.surface : 'transparent',
                  borderWidth: 1,
                  borderColor: unread ? colors.border : 'transparent',
                }}
              >
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: unread ? colors.primarySoft : colors.surfaceMuted,
                  }}
                >
                  <UserCheck size={19} color={unread ? colors.primary : colors.textSubtle} />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <AppText variant="bodyStrong" numberOfLines={2} tone={unread ? 'default' : 'muted'} style={{ flex: 1 }}>
                      {item.title}
                    </AppText>
                    {unread ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary }} /> : null}
                  </View>
                  {item.body ? (
                    <AppText variant="label" tone="muted" numberOfLines={2}>
                      {item.body}
                    </AppText>
                  ) : null}
                  <AppText variant="caption" tone="subtle">
                    {formatListTime(item.created_at)}
                  </AppText>
                </View>
              </PressableScale>
            );
          }}
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={<SearchX size={30} color={colors.primary} />}
                title="Could not load notifications"
                message={error}
                actionLabel="Try again"
                onAction={refresh}
              />
            ) : (
              <EmptyState
                icon={<BellOff size={30} color={colors.primary} />}
                title="No notifications"
                message="You'll be notified here when a conversation is assigned to you."
              />
            )
          }
        />
      )}
    </View>
  );
}
