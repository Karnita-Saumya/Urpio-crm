import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { BrandLogo } from '@/components/BrandMark';
import { AppText } from '@/components/ui/AppText';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Splash screen. Plays a short brand animation once the native splash is
 * gone, then routes to the inbox (signed in) or the login screen.
 */
export default function Splash() {
  const { colors } = useTheme();
  const { session } = useAuth();
  const [logoScale] = useState(() => new Animated.Value(0.6));
  const [logoOpacity] = useState(() => new Animated.Value(0));
  const [textOpacity] = useState(() => new Animated.Value(0));
  const [textShift] = useState(() => new Animated.Value(12));
  const signedIn = !!session;

  useEffect(() => {
    const animation = Animated.sequence([
      Animated.parallel([
        Animated.spring(logoScale, { toValue: 1, useNativeDriver: true, speed: 10, bounciness: 10 }),
        Animated.timing(logoOpacity, { toValue: 1, duration: 320, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.timing(textOpacity, { toValue: 1, duration: 320, useNativeDriver: true }),
        Animated.timing(textShift, {
          toValue: 0,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.delay(450),
    ]);
    animation.start(({ finished }) => {
      if (finished) router.replace(signedIn ? '/inbox' : '/login');
    });
    return () => animation.stop();
  }, [signedIn, logoScale, logoOpacity, textOpacity, textShift]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
      <Animated.View style={{ opacity: logoOpacity, transform: [{ scale: logoScale }] }}>
        <BrandLogo size={96} />
      </Animated.View>
      <Animated.View style={{ alignItems: 'center', marginTop: 22, opacity: textOpacity, transform: [{ translateY: textShift }] }}>
        <AppText variant="display" style={{ letterSpacing: 6 }}>
          URPIO
        </AppText>
        <AppText variant="label" tone="muted" style={{ marginTop: 6 }}>
          Customer conversations, in one place
        </AppText>
      </Animated.View>
    </View>
  );
}
