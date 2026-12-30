// Palette engine. Builds the brand-blue accent scheme over a light or dark base.

import type { ViewStyle } from 'react-native';
import { colors } from './index';

// Depth. Content is flat: a card is told apart from the page by its surface
// colour and by nothing else — a border and a shadow on top of that said the same
// thing three times. A shadow is kept for what really does sit over the content
// (`shadow2`), with iOS shadow* props and the Android `elevation`.
export type Elevation = Pick<ViewStyle, 'shadowColor' | 'shadowOffset' | 'shadowOpacity' | 'shadowRadius' | 'elevation'>;

export type Mode = 'light' | 'dark';

function clampHex(n: number) { return Math.max(0, Math.min(255, Math.round(n))); }
function toHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((v) => clampHex(v).toString(16).padStart(2, '0')).join('');
}
function parse(hex: string) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function mix(hex: string, withHex: string, t: number) {
  const [r1, g1, b1] = parse(hex), [r2, g2, b2] = parse(withHex);
  return toHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}
export function lighten(hex: string, t: number) { return mix(hex, '#FFFFFF', t); }
export function darken(hex: string, t: number) { return mix(hex, '#000000', t); }
export function rgba(hex: string, a: number) {
  const [r, g, b] = parse(hex);
  return `rgba(${r},${g},${b},${a})`;
}
// Relative luminance → pick readable on-colour.
export function readable(hex: string) {
  const [r, g, b] = parse(hex).map((v) => v / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? '#0B1626' : '#FFFFFF';
}

export type Theme = {
  mode: Mode;
  dark: boolean;
  teamId: string | null;
  // Accents
  accent: string;      // primary team colour (buttons, indicators, active)
  accent2: string;     // secondary team colour (highlights)
  onAccent: string;    // readable text on accent
  accentSoft: string;  // faint accent wash for chips/rows
  // Surfaces
  bg: string;          // screen background
  card: string;        // card surface
  cardBorder: string;
  surface: string;     // subtle inset (row dividers bg)
  divider: string;     // hairline
  // Text
  text: string;        // primary
  sub: string;         // secondary
  mute: string;        // captions
  // The bar at the top of every screen: one flat colour, always dark enough for
  // white text in both themes.
  header: string;
  // Status (constant)
  live: string;
  green: string;
  red: string;
  amber: string;
  // Depth
  shadow2: Elevation;  // raised surface (sheets, floating)
};

export function buildTheme(mode: Mode): Theme {
  const dark = mode === 'dark';
  const teamId = null;
  const base = colors.blue;
  // On a dark base, brighten the accent so it reads; on light keep it rich.
  const accent = dark ? lighten(base, 0.18) : base;
  const accent2 = lighten(accent, 0.35);
  const onAccent = readable(accent);

  if (dark) {
    return {
      mode, dark, teamId,
      accent, accent2, onAccent, accentSoft: rgba(accent, 0.16),
      bg: '#0B0F16', card: '#141A24', cardBorder: '#1A2230', surface: '#1B2330', divider: '#252F3E',
      text: '#EEF2F8', sub: '#9DA9BC', mute: '#6C7789',
      header: '#0F1E3C',
      live: '#FF5A63', green: '#2ECC71', red: '#FF5A52', amber: '#F5A623',
      shadow2: { shadowColor: '#000000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.5, shadowRadius: 14, elevation: 12 },
    };
  }
  return {
    mode, dark, teamId,
    accent, accent2, onAccent, accentSoft: rgba(accent, 0.10),
    // The page is a clear step off white, since that step is all that separates
    // a card from it.
    bg: '#EFF2F7', card: colors.white, cardBorder: '#E3E9F1', surface: '#E9EDF4', divider: '#DCE2EB',
    text: colors.ink, sub: colors.slate, mute: colors.grey,
    header: colors.navyDeep,
    live: colors.redAlt, green: colors.green, red: colors.red, amber: colors.amber,
    shadow2: { shadowColor: '#0B1626', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.12, shadowRadius: 16, elevation: 8 },
  };
}
