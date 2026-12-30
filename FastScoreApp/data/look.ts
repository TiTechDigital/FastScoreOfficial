// How a feed's badges and team colours are made to read on this app's own
// backgrounds. Presentation only: nothing here changes what a match is.

// The dark-background version of a badge, where its publisher has one. Spurs,
// Juventus and the Premier League publish near-black artwork that disappears on
// a navy page; ESPN and FotMob both serve a second file for exactly that.
// '' when the source publishes no such file.
const none = new Set<string>();
export function darkBadge(url: string): string {
  const alt = url
    .replace(/(a\.espncdn\.com\/i\/(?:teamlogos|leaguelogos)\/soccer\/500)\//, '$1-dark/')
    .replace(/(\/logo\/leaguelogo\/)(\d+\.png)/, '$1dark/$2');
  return alt === url || none.has(alt) ? '' : alt;
}
/** A dark file that turned out not to exist: never asked for again this session. */
export const noDarkBadge = (url: string) => { none.add(url); };

type HSL = { h: number; s: number; l: number };
const rgbOf = (hex: string): number[] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
};
const toHsl = ([r, g, b]: number[]): HSL => {
  const R = r / 255, G = g / 255, B = b / 255;
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return { h: 0, s: 0, l };
  const h = mx === R ? ((G - B) / d + 6) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
};
const toHex = ({ h, s, l }: HSL): string => {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const x = luminance(rgbOf(a)!), y = luminance(rgbOf(b)!);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/**
 * A club colour as a bar or a shirt can wear it on `bg`: the same hue, with the
 * feed's screen primaries calmed down (#0606FA is what ESPN calls Everton) and
 * the lightness moved until it stands 3:1 off the page.
 */
export function readable(hex: string, bg: string): string {
  const rgb = rgbOf(hex), back = rgbOf(bg);
  if (!rgb || !back) return hex;
  const c = toHsl(rgb);
  // Pure screen blue turns violet as it lightens; club blues do not.
  if (c.s > 0.7 && c.h >= 225 && c.h <= 250) c.h = 217;
  c.s = Math.min(c.s, 0.72);
  const step = luminance(back) < 0.3 ? 0.02 : -0.02;
  let out = toHex(c);
  for (let i = 0; i < 40 && contrast(out, bg) < 3; i++) {
    c.l = Math.max(0, Math.min(1, c.l + step));
    out = toHex(c);
  }
  return out;
}

const near = (a: string, b: string) => {
  const x = rgbOf(a), y = rgbOf(b);
  return !!x && !!y && Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 90;
};

const WHITE_KIT = '#D5DCE6';

/**
 * Both sides' colours for one page: each readable on it, and never alike.
 * `white` marks a club that plays in white (Spurs, Leeds): on a dark page it is
 * drawn white, on a light one it keeps the second colour the feed gave it.
 */
export function sideColors(
  home: string, away: string, bg: string, white: { home?: boolean; away?: boolean } = {},
): { home: string; away: string } {
  const dark = luminance(rgbOf(bg) || [0, 0, 0]) < 0.3;
  const h = dark && white.home ? WHITE_KIT : readable(home, bg);
  const a = dark && white.away && !white.home ? WHITE_KIT : readable(away, bg);
  if (!near(h, a)) return { home: h, away: a };
  // The clash is settled the way kits settle it: the away side changes.
  const change = dark ? WHITE_KIT : '#3A4658';
  return { home: h, away: near(h, change) ? (dark ? '#E0A23C' : '#B4690E') : change };
}
