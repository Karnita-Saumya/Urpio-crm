import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors, radii, scheme } = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: colors.surface,
          borderRadius: radii.xl,
          borderWidth: scheme === 'dark' ? 1 : 0,
          borderColor: colors.border,
          shadowColor: '#14141F',
          shadowOpacity: scheme === 'dark' ? 0 : 0.06,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
          elevation: scheme === 'dark' ? 0 : 2,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
