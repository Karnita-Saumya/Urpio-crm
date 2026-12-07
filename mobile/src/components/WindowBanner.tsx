import { View } from 'react-native';
import { Clock, Lock } from 'lucide-react-native';

import { formatWindowRemaining, type WindowState } from '@/lib/template-logic';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';

/** WhatsApp 24-hour customer-service window status for the open chat. */
export function WindowBanner({ state }: { state: WindowState }) {
  const { colors } = useTheme();
  if (state.kind === 'unknown') return null;

  const closed = state.kind === 'closed';
  const warn = closed || (state.kind === 'open' && state.expiringSoon);
  const fg = closed ? colors.warning : warn ? colors.warning : colors.success;
  const bg = closed || warn ? colors.warningSoft : colors.successSoft;
  const text = closed
    ? state.reason === 'never'
      ? 'The customer has not messaged yet — start with an approved template.'
      : '24-hour reply window closed — only approved templates can be sent.'
    : `Reply window open · ${formatWindowRemaining(state.msLeft)}`;

  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 7, backgroundColor: bg }}
    >
      {closed ? <Lock size={14} color={fg} /> : <Clock size={14} color={fg} />}
      <AppText variant="label" color={fg} style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}
