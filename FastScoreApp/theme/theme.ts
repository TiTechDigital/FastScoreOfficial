// Team-themed palette engine. Derives a two-colour accent scheme from a club's
// kit and applies it over a light or dark base. Falls back to brand blue.

import { TEAMS } from '../data/model';
import { colors } from './index';

export type Mode = 'light' | 'dark';

// Secondary kit colours for clubs whose identity is two-tone. Anything not listed
// derives a secondary by lightening the primary.
const SECONDARY: Record<string, string> = {
  fcb: '#A50044', // Barcelona — blaugrana (primary blue handled below)
  rma: '#FEBE10', // Real Madrid gold
  bay: '#0066B2', // Bayern blue
  ars: '#EFD26E', // Arsenal gold
  che: '#EF3340', // Chelsea red trim
  lfc: '#00B2A9', // Liverpool teal
  mci: '#1C2C5B', // City navy
  tot: '#132257', // Spurs navy
  psg: '#DA291C', // PSG red
  int: '#000000',
  dor: '#000000',
  lal: '#FDB927', // Lakers gold
  bos: '#BA9653', // Celtics gold
  gsw: '#FFC72C', // Warriors gold
  mia: '#F9A01B',
};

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
  // Header gradient (top of screens)
  headerA: string;
  headerB: string;
  // Status (constant)
  live: string;
  green: string;
  red: string;
  amber: string;
};

export function buildTheme(mode: Mode, teamId: string | null): Theme {
  const dark = mode === 'dark';
  const team = teamId ? TEAMS[teamId] : null;
  const base = team ? team.color : colors.blue;
  // On a dark base, brighten the accent so it reads; on light keep it rich.
  const accent = dark ? lighten(base, 0.18) : base;
  const accent2 = teamId && SECONDARY[teamId] ? (dark ? lighten(SECONDARY[teamId], 0.2) : SECONDARY[teamId]) : lighten(accent, 0.35);
  const onAccent = readable(accent);

  if (dark) {
    return {
      mode, dark, teamId,
      accent, accent2, onAccent, accentSoft: rgba(accent, 0.16),
      bg: '#0B0F16', card: '#141A24', cardBorder: '#212A38', surface: '#1B2330', divider: '#252F3E',
      text: '#EEF2F8', sub: '#9DA9BC', mute: '#6C7789',
      headerA: darken(base, 0.55), headerB: darken(base, 0.3),
      live: '#FF5A63', green: '#2ECC71', red: '#FF5A52', amber: '#F5A623',
    };
  }
  return {
    mode, dark, teamId,
    accent, accent2, onAccent, accentSoft: rgba(accent, 0.10),
    bg: colors.surface, card: colors.white, cardBorder: colors.surfaceAlt, surface: colors.surface, divider: colors.divider,
    text: colors.ink, sub: colors.slate, mute: colors.grey,
    headerA: colors.navyDeep, headerB: '#123B73',
    live: colors.redAlt, green: colors.green, red: colors.red, amber: colors.amber,
  };
}
