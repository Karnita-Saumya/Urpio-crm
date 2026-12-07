import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/AppText';
import { missingEnv } from '@/lib/env';
import { AuthProvider, useAuth } from '@/providers/AuthProvider';
import { NotificationsProvider } from '@/providers/NotificationsProvider';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

// Keep the native splash up until fonts and the stored session are loaded,
// then hand over to the animated brand splash (src/app/index.tsx).
SplashScreen.preventAutoHideAsync().catch(() => {});

function SetupRequired({ missing }: { missing: string[] }) {
  const { colors } = useTheme();
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 28, paddingTop: 96, gap: 12 }}>
      <AppText variant="title">Configuration needed</AppText>
      <AppText tone="muted">
        Copy mobile/.env.example to mobile/.env, fill in these values, then restart Expo with a cleared cache
        (npx expo start -c):
      </AppText>
      {missing.map((name) => (
        <AppText key={name} variant="bodyStrong" tone="primary">
          {name}
        </AppText>
      ))}
    </ScrollView>
  );
}

function RootNavigator() {
  const { colors, scheme } = useTheme();
  const { ready, session } = useAuth();
  const signedIn = !!session;

  const navigationTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.background,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
      },
    };
  }, [scheme, colors]);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        {/* Animated brand splash; always reachable, it redirects onward. */}
        <Stack.Screen name="index" options={{ animation: 'fade' }} />

        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ animation: 'fade' }} />
        </Stack.Protected>

        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen name="conversation/[id]" />
          <Stack.Screen name="contact/[id]" />
          <Stack.Screen name="settings" />
        </Stack.Protected>
      </Stack>
    </NavigationThemeProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const missing = missingEnv();

  useEffect(() => {
    // With a font error the app still runs on the system font.
    if (missing.length && (fontsLoaded || fontError)) SplashScreen.hideAsync().catch(() => {});
  }, [missing.length, fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        {missing.length ? (
          <SetupRequired missing={missing} />
        ) : (
          <AuthProvider>
            <NotificationsProvider>
              <RootNavigator />
            </NotificationsProvider>
          </AuthProvider>
        )}
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
