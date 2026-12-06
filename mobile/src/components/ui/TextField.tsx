import { useState, type Ref } from 'react';
import { Pressable, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/tokens';

import { AppText } from './AppText';

interface Props extends TextInputProps {
  label: string;
  icon?: React.ReactNode;
  /** Adds a show/hide toggle and hides the text by default. */
  secure?: boolean;
  ref?: Ref<TextInputInstance>;
}

export function TextField({ label, icon, secure, style, onFocus, onBlur, ref, ...rest }: Props) {
  const { colors, radii } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);

  return (
    <View style={{ gap: 6 }}>
      <AppText variant="label" tone="muted">
        {label}
      </AppText>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          height: 52,
          paddingHorizontal: 14,
          gap: 10,
          borderRadius: radii.lg,
          borderWidth: 1.5,
          borderColor: focused ? colors.primary : colors.border,
          backgroundColor: colors.surface,
        }}
      >
        {icon}
        <TextInput
          ref={ref}
          {...rest}
          secureTextEntry={secure ? hidden : rest.secureTextEntry}
          placeholderTextColor={colors.textSubtle}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[{ flex: 1, fontFamily: fonts.regular, fontSize: 15, color: colors.text, paddingVertical: 0 }, style]}
        />
        {secure ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
          >
            {hidden ? <Eye size={20} color={colors.textSubtle} /> : <EyeOff size={20} color={colors.textSubtle} />}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
