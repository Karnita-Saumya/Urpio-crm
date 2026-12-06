// URPIO design tokens. The brand violet matches the web CRM's `--primary`
// (oklch 0.526 0.247 293), so the app and the website read as one product.

export type ColorScheme = 'light' | 'dark';

export interface Palette {
  background: string;
  surface: string;
  surfaceMuted: string;
  surfaceElevated: string;
  border: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  primary: string;
  primaryPressed: string;
  primarySoft: string;
  onPrimary: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  bubbleIn: string;
  bubbleInText: string;
  bubbleOut: string;
  bubbleOutText: string;
  overlay: string;
}

export const palettes: Record<ColorScheme, Palette> = {
  light: {
    background: '#F7F7FB',
    surface: '#FFFFFF',
    surfaceMuted: '#F0F0F6',
    surfaceElevated: '#FFFFFF',
    border: '#E6E6EF',
    text: '#14141F',
    textMuted: '#5C5C70',
    textSubtle: '#8E8EA3',
    primary: '#7C3AED',
    primaryPressed: '#6D28D9',
    primarySoft: 'rgba(124, 58, 237, 0.10)',
    onPrimary: '#FFFFFF',
    success: '#059669',
    successSoft: 'rgba(5, 150, 105, 0.12)',
    warning: '#D97706',
    warningSoft: 'rgba(217, 119, 6, 0.12)',
    danger: '#DC2626',
    dangerSoft: 'rgba(220, 38, 38, 0.10)',
    bubbleIn: '#FFFFFF',
    bubbleInText: '#14141F',
    bubbleOut: '#7C3AED',
    bubbleOutText: '#FFFFFF',
    overlay: 'rgba(20, 20, 31, 0.4)',
  },
  dark: {
    background: '#0B0B12',
    surface: '#15151F',
    surfaceMuted: '#1D1D2A',
    surfaceElevated: '#1F1F2D',
    border: '#2A2A3A',
    text: '#F4F4F8',
    textMuted: '#A3A3B8',
    textSubtle: '#6E6E85',
    primary: '#8B5CF6',
    primaryPressed: '#7C3AED',
    primarySoft: 'rgba(139, 92, 246, 0.16)',
    onPrimary: '#FFFFFF',
    success: '#34D399',
    successSoft: 'rgba(52, 211, 153, 0.14)',
    warning: '#FBBF24',
    warningSoft: 'rgba(251, 191, 36, 0.14)',
    danger: '#F87171',
    dangerSoft: 'rgba(248, 113, 113, 0.14)',
    bubbleIn: '#1F1F2D',
    bubbleInText: '#F4F4F8',
    bubbleOut: '#7C3AED',
    bubbleOutText: '#FFFFFF',
    overlay: 'rgba(0, 0, 0, 0.55)',
  },
};

/** 4-pt spacing scale. */
export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  pill: 999,
} as const;

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export const typography = {
  display: { fontFamily: fonts.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.4 },
  heading: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.2 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21 },
  label: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16 },
  micro: { fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 0.3 },
} as const;

export type TypographyVariant = keyof typeof typography;
