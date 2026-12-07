import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Switch, View } from 'react-native';
import { Bell, BellRing, Eye, ShieldAlert, ShieldCheck } from 'lucide-react-native';

import { permissionView } from '@/lib/notification-logic';
import { CHANNEL_MODE } from '@/lib/notifications';
import { useNotificationSettings } from '@/providers/NotificationsProvider';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';
import { Card } from './ui/Card';
import { ListRow } from './ui/ListRow';

/** Settings → Notifications (local notifications only). */
export function NotificationSettings() {
  const { colors, spacing } = useTheme();
  const n = useNotificationSettings();
  const [testing, setTesting] = useState(false);
  const view = n.permissionStatus === 'ready' && n.permission ? permissionView(n.permission) : null;

  // Re-read on open: picks up changes made in Android settings, and retries
  // after an earlier failure.
  const { refreshPermission } = n;
  useEffect(() => {
    refreshPermission();
  }, [refreshPermission]);

  const toggle = (value: boolean, onChange: (v: boolean) => void, label: string) => (
    <Switch
      value={value}
      onValueChange={onChange}
      accessibilityLabel={label}
      trackColor={{ true: colors.primary, false: colors.border }}
      thumbColor="#FFFFFF"
    />
  );

  const sendTest = async () => {
    if (!n.permission?.granted) {
      Alert.alert('Notifications are off', 'Allow notifications first, then send a test.');
      return;
    }
    setTesting(true);
    try {
      const target = await n.sendTestNotification();
      Alert.alert(
        'Test scheduled',
        `A test notification for ${target} will appear in 5 seconds. Switch to another app or lock the phone to see it, then tap it to open the conversation.`,
      );
    } catch (e) {
      Alert.alert('Could not send a test', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setTesting(false);
    }
  };

  const permissionRow =
    n.permissionStatus === 'error' ? (
      <View>
        <ListRow
          icon={<ShieldAlert size={18} color={colors.danger} />}
          label="Couldn't check permission — tap to retry"
          onPress={() => n.refreshPermission()}
        />
        <AppText variant="caption" tone="muted" style={{ paddingHorizontal: 16, paddingBottom: 10, marginTop: -6 }}>
          {n.permissionError}
        </AppText>
      </View>
    ) : view === 'granted' ? (
      <ListRow icon={<ShieldCheck size={18} color={colors.success} />} label="Permission" value="Allowed" />
    ) : view === 'ask' ? (
      <ListRow icon={<ShieldAlert size={18} color={colors.warning} />} label="Allow notifications" onPress={() => n.requestPermission()} />
    ) : view === 'blocked' ? (
      <ListRow
        icon={<ShieldAlert size={18} color={colors.danger} />}
        label="Blocked — open phone settings"
        onPress={() => Linking.openSettings().catch(() => {})}
      />
    ) : (
      <ListRow icon={<ShieldAlert size={18} color={colors.textMuted} />} label="Permission" right={<ActivityIndicator size="small" color={colors.primary} />} />
    );

  return (
    <View style={{ gap: spacing.sm }}>
      <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
        NOTIFICATIONS
      </AppText>
      <Card>
        {permissionRow}
        <ListRow
          icon={<Bell size={18} color={colors.primary} />}
          label="New customer messages"
          right={toggle(n.enabled, n.setEnabled, 'Notify me about new customer messages')}
        />
        <ListRow
          icon={<Eye size={18} color={colors.primary} />}
          label="Show message preview"
          right={toggle(n.showPreview, n.setShowPreview, 'Show the message text in notifications')}
        />
        <ListRow
          icon={<BellRing size={18} color={colors.primary} />}
          label="Send test notification"
          onPress={testing ? undefined : sendTest}
          right={testing ? <ActivityIndicator size="small" color={colors.primary} /> : undefined}
          last
        />
      </Card>
      <AppText variant="caption" tone="subtle" style={{ marginHorizontal: 4, marginTop: 4 }}>
        Notifications are shown by this phone while URPIO is open or recently in the background. They are not delivered
        when the app is fully closed.
      </AppText>
      {CHANNEL_MODE === 'expo-go-default' ? (
        <AppText variant="caption" tone="subtle" style={{ marginHorizontal: 4 }}>
          Running in Expo Go: Android notification channels are unavailable there (a known Expo Go issue), so
          notifications use Expo&apos;s default channel. The installed app uses its own &quot;Customer messages&quot; channel.
        </AppText>
      ) : null}
    </View>
  );
}
