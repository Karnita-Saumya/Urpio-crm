import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';

/** Round unread counter. */
export function CountBadge({ count }: { count: number }) {
  const { colors } = useTheme();
  if (count <= 0) return null;
  const label = count > 99 ? '99+' : String(count);
  return (
    <View
      style={{
        minWidth: 20,
        height: 20,
        paddingHorizontal: 6,
        borderRadius: 10,
        backgroundColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <AppText variant="micro" tone="inverse" style={{ letterSpacing: 0 }}>
        {label}
      </AppText>
    </View>
  );
}

type PillTone = 'primary' | 'success' | 'warning' | 'neutral' | 'danger';

/** Small labelled chip, e.g. status or assignment. */
export function Pill({ label, tone = 'neutral', icon }: { label: string; tone?: PillTone; icon?: React.ReactNode }) {
  const { colors, radii } = useTheme();
  const map: Record<PillTone, { bg: string; fg: string }> = {
    primary: { bg: colors.primarySoft, fg: colors.primary },
    success: { bg: colors.successSoft, fg: colors.success },
    warning: { bg: colors.warningSoft, fg: colors.warning },
    danger: { bg: colors.dangerSoft, fg: colors.danger },
    neutral: { bg: colors.surfaceMuted, fg: colors.textMuted },
  };
  const { bg, fg } = map[tone];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: radii.pill,
        backgroundColor: bg,
        alignSelf: 'flex-start',
      }}
    >
      {icon}
      <AppText variant="micro" color={fg} numberOfLines={1} style={{ letterSpacing: 0.1 }}>
        {label}
      </AppText>
    </View>
  );
}
