// FastScore theme — colors + fonts extracted 1:1 from the HTML design.

export const colors = {
  // Brand
  blue: '#1450C4',
  blueBright: '#4F8FF0',
  blueLink: '#2E7CF6',
  navyDeep: '#0B2A55',
  navyDeeper: '#071A35',

  // Text
  ink: '#0B1626', // primary heading text
  slate: '#5B6B82', // body text
  grey: '#8C99AC', // muted / captions
  greyLight: '#9AA6B5',

  // Surfaces
  white: '#FFFFFF',
  bg: '#EEF1F6', // app background behind device
  surface: '#F4F7FB',
  surfaceAlt: '#EDF1F7',
  surface2: '#F0F3F8',

  // Lines
  border: '#E3E9F1',
  borderSoft: '#EDF1F7',
  divider: '#C7D0DD',

  // Status
  red: '#E0483E',
  redAlt: '#E63946',
  green: '#1F9D55',
  amber: '#F5A623',
} as const;

export const fonts = {
  // Body
  regular: 'Barlow_400Regular',
  medium: 'Barlow_500Medium',
  semibold: 'Barlow_600SemiBold',
  bold: 'Barlow_700Bold',
  // Display (headings, condensed uppercase)
  condMedium: 'BarlowCondensed_500Medium',
  condSemibold: 'BarlowCondensed_600SemiBold',
  condBold: 'BarlowCondensed_700Bold',
} as const;

export const radius = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
} as const;
