import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, Pressable, View } from 'react-native';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Bell, MessageSquare, UserRound, Users, type LucideIcon } from 'lucide-react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';

const ICONS: Record<string, LucideIcon> = {
  inbox: MessageSquare,
  contacts: Users,
  notifications: Bell,
  profile: UserRound,
};

function TabItem({
  label,
  routeName,
  focused,
  badge,
  onPress,
}: {
  label: string;
  routeName: string;
  focused: boolean;
  badge?: number;
  onPress: () => void;
}) {
  const { colors, radii } = useTheme();
  const [progress] = useState(() => new Animated.Value(focused ? 1 : 0));

  useEffect(() => {
    Animated.spring(progress, { toValue: focused ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 8 }).start();
  }, [focused, progress]);

  const Icon = ICONS[routeName] ?? MessageSquare;
  const color = focused ? colors.primary : colors.textSubtle;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6 }}
    >
      <View style={{ alignItems: 'center', justifyContent: 'center', width: 64, height: 34 }}>
        <Animated.View
          style={{
            position: 'absolute',
            width: 64,
            height: 34,
            borderRadius: radii.pill,
            backgroundColor: colors.primarySoft,
            opacity: progress,
            transform: [{ scaleX: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }],
          }}
        />
        <Icon size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
        {badge ? (
          <View
            style={{
              position: 'absolute',
              top: 1,
              right: 12,
              minWidth: 17,
              height: 17,
              paddingHorizontal: 4,
              borderRadius: 9,
              backgroundColor: colors.danger,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 2,
              borderColor: colors.surface,
            }}
          >
            <AppText variant="micro" tone="inverse" style={{ fontSize: 9, lineHeight: 11, letterSpacing: 0 }}>
              {badge > 9 ? '9+' : badge}
            </AppText>
          </View>
        ) : null}
      </View>
      <AppText variant="micro" color={color} style={{ marginTop: 4, letterSpacing: 0.1 }}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Rounded, floating-style bottom navigation for the four main tabs. */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { colors, scheme } = useTheme();

  return (
    <View
      style={{
        flexDirection: 'row',
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 10),
        paddingHorizontal: 8,
        backgroundColor: colors.surface,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        borderTopWidth: scheme === 'dark' ? 1 : 0,
        borderColor: colors.border,
        shadowColor: '#14141F',
        shadowOpacity: 0.08,
        shadowRadius: 20,
        shadowOffset: { width: 0, height: -4 },
        elevation: 16,
      }}
    >
      {state.routes.map((route, index) => {
        const focused = index === state.index;
        const { options } = descriptors[route.key];
        const label = typeof options.title === 'string' ? options.title : route.name;
        const badge = typeof options.tabBarBadge === 'number' ? options.tabBarBadge : undefined;

        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            Haptics.selectionAsync().catch(() => {});
            navigateToTab(route.key);
          }
        };

        return (
          <TabItem
            key={route.key}
            label={label}
            routeName={route.name}
            focused={focused}
            badge={badge}
            onPress={onPress}
          />
        );
      })}
    </View>
  );
}
