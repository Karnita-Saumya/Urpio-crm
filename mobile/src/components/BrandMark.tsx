import { View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { AppText } from './ui/AppText';

/** The URPIO mark: a gradient tile with a chat-bubble "U". */
export function BrandLogo({ size = 72 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 72 72">
      <Defs>
        <LinearGradient id="urpio-g" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#A78BFA" />
          <Stop offset="0.55" stopColor="#7C3AED" />
          <Stop offset="1" stopColor="#5B21B6" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="72" height="72" rx="22" fill="url(#urpio-g)" />
      <Path
        d="M22 20v17c0 8 6 14 14 14s14-6 14-14V20"
        stroke="#FFFFFF"
        strokeWidth="7"
        strokeLinecap="round"
        fill="none"
      />
      <Path d="M44 51l8 6v-9" fill="#FFFFFF" />
    </Svg>
  );
}

export function BrandWordmark({ size = 72, inverse }: { size?: number; inverse?: boolean }) {
  return (
    <View style={{ alignItems: 'center', gap: 14 }}>
      <BrandLogo size={size} />
      <AppText variant="display" tone={inverse ? 'inverse' : 'default'} style={{ letterSpacing: 4 }}>
        URPIO
      </AppText>
    </View>
  );
}
