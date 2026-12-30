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
  // Body — Inter: drawn for screens, clear at small sizes, and it has true
  // tabular figures, so a column of scores or times lines up digit for digit.
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  // Rating chips: the heaviest cut, which keeps two digits crisp at 11pt.
  heavy: 'Inter_800ExtraBold',
  // Match-list rows only (components/MatchRow.tsx): Roboto's digits, the plain,
  // sharp figures FotMob uses — chosen over the scoreboard face for a dense list.
  rowRegular: 'Roboto_400Regular',
  rowMedium: 'Roboto_500Medium',
  rowBold: 'Roboto_700Bold',
  // Wordmark only (components/Wordmark.tsx) — heavy and slanted, for speed.
  brand: 'BarlowCondensed_800ExtraBold_Italic',
} as const;

// Three steps, by size of the thing: a tag, a control, a container. Nothing in
// between, so two boxes on one screen never differ by a point or two.
export const radius = {
  sm: 6,
  md: 10,
  lg: 12,
} as const;
