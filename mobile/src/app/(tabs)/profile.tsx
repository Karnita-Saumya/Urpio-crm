import { router } from 'expo-router';
import { Alert, ScrollView, View } from 'react-native';
import { Building2, LogOut, Mail, Settings, ShieldCheck } from 'lucide-react-native';

import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { Pill } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ListRow } from '@/components/ui/ListRow';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  agent: 'Agent',
  viewer: 'Viewer',
};

export default function ProfileScreen() {
  const { colors, spacing } = useTheme();
  const { session, profile, accountName, signOut } = useAuth();
  const email = profile?.email || session?.user.email || '';
  const name = profile?.full_name || email || 'URPIO user';
  const role = profile?.account_role ? ROLE_LABELS[profile.account_role] ?? profile.account_role : null;

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You will need to sign in again to use URPIO on this device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader title="Profile" />
      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingTop: spacing.sm, gap: spacing.xl, paddingBottom: 40 }}>
        <Card style={{ padding: spacing.xxl, alignItems: 'center', gap: spacing.md }}>
          <Avatar name={name} uri={profile?.avatar_url} size={84} />
          <View style={{ alignItems: 'center', gap: 4 }}>
            <AppText variant="title" numberOfLines={1}>
              {name}
            </AppText>
            {email ? (
              <AppText tone="muted" numberOfLines={1}>
                {email}
              </AppText>
            ) : null}
          </View>
          {role ? <Pill tone="primary" label={role} icon={<ShieldCheck size={12} color={colors.primary} />} /> : null}
        </Card>

        <View style={{ gap: spacing.sm }}>
          <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
            WORKSPACE
          </AppText>
          <Card>
            <ListRow icon={<Building2 size={18} color={colors.primary} />} label="Account" value={accountName ?? '—'} />
            <ListRow icon={<Mail size={18} color={colors.primary} />} label="Email" value={email || '—'} last />
          </Card>
        </View>

        <View style={{ gap: spacing.sm }}>
          <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
            APP
          </AppText>
          <Card>
            <ListRow icon={<Settings size={18} color={colors.primary} />} label="Settings" onPress={() => router.push('/settings')} />
            <ListRow
              icon={<LogOut size={18} color={colors.danger} />}
              label="Sign out"
              destructive
              onPress={confirmSignOut}
              last
            />
          </Card>
        </View>
      </ScrollView>
    </View>
  );
}
