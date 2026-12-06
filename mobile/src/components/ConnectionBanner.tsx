import { View } from 'react-native';
import { WifiOff } from 'lucide-react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';

/** Thin banner shown while realtime updates are interrupted (offline, server unreachable). */
export function ConnectionBanner({ visible }: { visible: boolean }) {
  const { colors } = useTheme();
  if (!visible) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 8,
        backgroundColor: colors.warningSoft,
      }}
    >
      <WifiOff size={15} color={colors.warning} />
      <AppText variant="label" color={colors.warning} style={{ flex: 1 }}>
        Connection lost — reconnecting. New messages will appear when you are back online.
      </AppText>
    </View>
  );
}
