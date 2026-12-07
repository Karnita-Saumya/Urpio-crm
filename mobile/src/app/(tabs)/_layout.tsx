import { router, usePathname } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';

import { TabBar } from '@/components/TabBar';
import { useNotifications } from '@/hooks/useNotifications';
import { useAuth } from '@/providers/AuthProvider';
import { useNotificationSettings } from '@/providers/NotificationsProvider';
import { useTheme } from '@/theme/ThemeProvider';

export default function TabsLayout() {
  const { colors } = useTheme();
  const { session } = useAuth();
  const { unreadCount } = useNotifications(session?.user.id, 'badge');

  // A tapped message notification: open its conversation. This layout only
  // exists once signed in and inside the navigator, so a tap that launched
  // the app waits here until the splash + sign-in have finished.
  const { pendingConversationId, consumePending } = useNotificationSettings();
  const pathname = usePathname();
  useEffect(() => {
    if (!pendingConversationId) return;
    consumePending();
    if (pathname === `/conversation/${pendingConversationId}`) {
      console.info('[notifications] tapped conversation is already open');
      return;
    }
    console.info('[notifications] opening the tapped conversation');
    router.push({ pathname: '/conversation/[id]', params: { id: pendingConversationId } });
  }, [pendingConversationId, consumePending, pathname]);

  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        animation: 'shift',
      }}
    >
      <Tabs.Screen name="inbox" options={{ title: 'Inbox' }} />
      <Tabs.Screen name="contacts" options={{ title: 'Contacts' }} />
      <Tabs.Screen
        name="notifications"
        options={{ title: 'Notifications', tabBarBadge: unreadCount > 0 ? unreadCount : undefined }}
      />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
