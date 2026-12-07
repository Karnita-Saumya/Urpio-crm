import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, ChevronLeft, Info, Moon, Server, Smartphone, Sun } from 'lucide-react-native';

import { NotificationSettings } from '@/components/NotificationSettings';
import { AppText } from '@/components/ui/AppText';
import { Card } from '@/components/ui/Card';
import { ListRow } from '@/components/ui/ListRow';
import { env } from '@/lib/env';
import { useTheme, type ThemePreference } from '@/theme/ThemeProvider';

const APPEARANCE: { key: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { key: 'system', label: 'Match system', Icon: Smartphone },
  { key: 'light', label: 'Light', Icon: Sun },
  { key: 'dark', label: 'Dark', Icon: Moon },
];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url || '—';
  }
}

export default function SettingsScreen() {
  const { colors, spacing, preference, setPreference } = useTheme();
  const insets = useSafeAreaInsets();
  const version = Constants.expoConfig?.version ?? '1.0.0';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          paddingTop: insets.top + 8,
          paddingBottom: 8,
          paddingHorizontal: spacing.md,
        }}
      >
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/profile'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={8}
          style={({ pressed }) => ({
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
          })}
        >
          <ChevronLeft size={26} color={colors.text} />
        </Pressable>
        <AppText variant="title" accessibilityRole="header">
          Settings
        </AppText>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, gap: spacing.xl, paddingBottom: insets.bottom + 40 }}>
        <View style={{ gap: spacing.sm }}>
          <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
            APPEARANCE
          </AppText>
          <Card>
            {APPEARANCE.map(({ key, label, Icon }, i) => {
              const selected = preference === key;
              return (
                <ListRow
                  key={key}
                  icon={<Icon size={18} color={colors.primary} />}
                  label={label}
                  onPress={() => setPreference(key)}
                  right={selected ? <Check size={20} color={colors.primary} /> : <View style={{ width: 20 }} />}
                  last={i === APPEARANCE.length - 1}
                />
              );
            })}
          </Card>
        </View>

        <NotificationSettings />

        <View style={{ gap: spacing.sm }}>
          <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
            ABOUT
          </AppText>
          <Card>
            <ListRow icon={<Info size={18} color={colors.primary} />} label="Version" value={version} />
            <ListRow icon={<Server size={18} color={colors.primary} />} label="Server" value={hostOf(env.apiUrl)} last />
          </Card>
          <AppText variant="caption" tone="subtle" style={{ marginHorizontal: 4, marginTop: 4 }}>
            Notification preferences, team management and WhatsApp settings are managed in the URPIO web app.
          </AppText>
        </View>
      </ScrollView>
    </View>
  );
}
