import { View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';
import { PressableScale } from './PressableScale';

interface Props {
  icon?: React.ReactNode;
  label: string;
  value?: string;
  onPress?: () => void;
  right?: React.ReactNode;
  destructive?: boolean;
  last?: boolean;
}

/** Settings-style row inside a Card. */
export function ListRow({ icon, label, value, onPress, right, destructive, last }: Props) {
  const { colors } = useTheme();
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingHorizontal: 16,
        gap: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
      }}
    >
      {icon ? (
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: destructive ? colors.dangerSoft : colors.primarySoft,
          }}
        >
          {icon}
        </View>
      ) : null}
      <AppText variant="bodyStrong" tone={destructive ? 'danger' : 'default'} style={{ flex: 1 }} numberOfLines={1}>
        {label}
      </AppText>
      {value ? (
        <AppText tone="muted" numberOfLines={1} style={{ maxWidth: '50%' }}>
          {value}
        </AppText>
      ) : null}
      {right}
      {onPress && !right && !destructive ? <ChevronRight size={18} color={colors.textSubtle} /> : null}
    </View>
  );

  if (!onPress) return content;
  return (
    <PressableScale onPress={onPress} scaleTo={0.985} accessibilityRole="button" accessibilityLabel={label}>
      {content}
    </PressableScale>
  );
}
