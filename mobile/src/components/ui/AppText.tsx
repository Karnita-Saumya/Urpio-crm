import { Text, type TextProps } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import type { TypographyVariant } from '@/theme/tokens';

type Tone = 'default' | 'muted' | 'subtle' | 'primary' | 'danger' | 'success' | 'inverse';

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  tone?: Tone;
  color?: string;
}

export function AppText({ variant = 'body', tone = 'default', color, style, ...rest }: AppTextProps) {
  const { colors, typography } = useTheme();
  const toneColor: Record<Tone, string> = {
    default: colors.text,
    muted: colors.textMuted,
    subtle: colors.textSubtle,
    primary: colors.primary,
    danger: colors.danger,
    success: colors.success,
    inverse: colors.onPrimary,
  };
  return <Text {...rest} style={[typography[variant], { color: color ?? toneColor[tone] }, style]} />;
}
