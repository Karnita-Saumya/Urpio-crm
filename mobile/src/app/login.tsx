import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, Platform, ScrollView, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CircleAlert, Lock, Mail } from 'lucide-react-native';

import { BrandLogo } from '@/components/BrandMark';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

export default function Login() {
  const { colors, radii, spacing } = useTheme();
  const { signIn } = useAuth();
  const insets = useSafeAreaInsets();
  const passwordRef = useRef<TextInputInstance>(null);
  const [shake] = useState(() => new Animated.Value(0));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (message: string) => {
    setError(message);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    Animated.sequence(
      [10, -10, 6, -6, 0].map((toValue) => Animated.timing(shake, { toValue, duration: 60, useNativeDriver: true })),
    ).start();
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!email.trim() || !password) {
      fail('Enter your email and password.');
      return;
    }
    setBusy(true);
    const { error: signInError } = await signIn(email, password);
    setBusy(false);
    if (signInError) {
      fail(signInError === 'Invalid login credentials' ? 'That email and password do not match.' : signInError);
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    router.replace('/inbox');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          paddingHorizontal: spacing.xxl,
          paddingTop: insets.top + 32,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <View style={{ alignItems: 'center', marginBottom: 36 }}>
          <BrandLogo size={64} />
          <AppText variant="title" style={{ marginTop: 20 }}>
            Welcome back
          </AppText>
          <AppText tone="muted" style={{ marginTop: 6, textAlign: 'center' }}>
            Sign in to your URPIO workspace
          </AppText>
        </View>

        <Animated.View style={{ gap: 16, transform: [{ translateX: shake }] }}>
          {error ? (
            <View
              accessibilityLiveRegion="polite"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                padding: 14,
                borderRadius: radii.md,
                backgroundColor: colors.dangerSoft,
              }}
            >
              <CircleAlert size={18} color={colors.danger} />
              <AppText variant="label" tone="danger" style={{ flex: 1 }}>
                {error}
              </AppText>
            </View>
          ) : null}

          <TextField
            label="Email"
            icon={<Mail size={18} color={colors.textSubtle} />}
            value={email}
            onChangeText={setEmail}
            placeholder="you@company.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <TextField
            ref={passwordRef}
            label="Password"
            icon={<Lock size={18} color={colors.textSubtle} />}
            value={password}
            onChangeText={setPassword}
            placeholder="Your password"
            secure
            autoCapitalize="none"
            autoComplete="password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
          />

          <Button title="Sign in" onPress={submit} loading={busy} style={{ marginTop: 8 }} />
        </Animated.View>

        <AppText variant="caption" tone="subtle" style={{ textAlign: 'center', marginTop: 28 }}>
          Use the same account as the URPIO web app.{'\n'}Forgot your password? Reset it on the web.
        </AppText>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
