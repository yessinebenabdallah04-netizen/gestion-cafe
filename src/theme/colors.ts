/**
 * CaféManager palette. These five colours are mandatory (see README, section A).
 * Do not introduce other dominant colours; derived tints below are only for
 * borders, muted text and error feedback.
 */
export const palette = {
  white: '#FFFFFF',
  green: '#2E7D32',
  lightGreen: '#EAF4EA',
  darkBrown: '#3E2723',
  secondaryBrown: '#5D4037',
} as const;

export const colors = {
  background: palette.white,
  surface: palette.white,
  surfaceMuted: palette.lightGreen,
  primary: palette.green,
  primarySoft: palette.lightGreen,
  onPrimary: palette.white,
  text: palette.darkBrown,
  textSecondary: palette.secondaryBrown,
  textMuted: 'rgba(93, 64, 55, 0.7)',
  border: 'rgba(62, 39, 35, 0.12)',
  // Error feedback must stay distinguishable; kept muted to respect the palette.
  danger: '#B3261E',
  dangerSoft: '#FBEAEA',
} as const;

export type ColorName = keyof typeof colors;
