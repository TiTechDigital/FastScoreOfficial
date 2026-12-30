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

// The clubs whose badge is a single near-black mark, whichever feed it came from.
// Measured over ESPN's big leagues: these four are the only ones that vanish on a
// dark page and have a light version published.
const NIGHT_CREST: [RegExp, number][] = [
  [/^tottenham( hotspur)?$/i, 367], [/^swansea( city)?$/i, 318],
  [/^juventus( fc)?$/i, 111], [/^(hellas )?verona$/i, 119],
];
/** A light badge for a club by name, for dark pages. '' for everybody else. */
export function nightCrest(name: string | undefined): string {
  const id = NIGHT_CREST.find(([re]) => re.test(String(name || '').trim()))?.[1];
  const url = id ? `https://a.espncdn.com/i/teamlogos/soccer/500-dark/${id}.png` : '';
  return none.has(url) ? '' : url;
}

/** "2026/2027" as it is written everywhere in the app: "2026/27". */
export const shortSeason = (s: string | undefined): string =>
  String(s || '').replace(/\b(\d{4})[/-]\d{2}(\d{2})\b/g, '$1/$2');

/** The name a `name:Arsenal@England` link carries, for a page still loading. */
export const nameInNav = (id: string): string | undefined => /^name:([^@#]+)/.exec(id)?.[1].trim() || undefined;

// Win, draw and loss are one set of colours on every page.
const RESULT: Record<string, string> = { W: '#21B866', D: '#8C99AC', L: '#E0393E' };
export const resultColor = (r: string, other: string): string => RESULT[r] || other;

// Clubs whose full name is only ever cut off in a table, by the name papers and
// scoreboards use instead. A cut name can be two clubs ("Manchester …").
const SHORT_CLUB: Record<string, string> = {
  'manchester united': 'Man United', 'manchester utd': 'Man United', 'manchester city': 'Man City',
  'nottingham forest': "Nott'm Forest", 'nottingham': "Nott'm Forest", 'wolverhampton': 'Wolves',
  'wolverhampton wanderers': 'Wolves', 'tottenham hotspur': 'Tottenham', 'brighton & hove albion': 'Brighton',
  'west ham united': 'West Ham', 'newcastle united': 'Newcastle', 'crystal palace': 'Crystal Palace',
  'sheffield united': 'Sheff United', 'sheffield utd': 'Sheff United', 'sheffield wednesday': 'Sheff Wed',
  'west bromwich albion': 'West Brom', 'queens park rangers': 'QPR', 'preston north end': 'Preston',
  'bayern munich': 'Bayern', 'bayern münchen': 'Bayern', 'bayer leverkusen': 'Leverkusen',
  'borussia dortmund': 'Dortmund', 'borussia mönchengladbach': "M'gladbach", 'b. monchengladbach': "M'gladbach",
  'eintracht frankfurt': 'Frankfurt', 'union berlin': 'Union Berlin', 'werder bremen': 'Bremen',
  'atletico madrid': 'Atlético', 'atlético madrid': 'Atlético', 'athletic bilbao': 'Athletic Club',
  'shakhtar donetsk': 'Shakhtar', 'slovan bratislava': 'Slovan', 'paris saint-germain': 'PSG',
  'club brugge kv': 'Club Brugge', 'club brugge': 'Brugge', 'sporting cp': 'Sporting', 'olympiacos piraeus': 'Olympiacos',
  'psv eindhoven': 'PSV', 'red star belgrade': 'Red Star', 'crvena zvezda': 'Red Star', 'royale union sg': 'Union SG',
  'kairat almaty': 'Kairat', 'bodo/glimt': 'Bodø/Glimt',
};
/** The name to print where there is room for about twelve letters. */
export const tableName = (name: string, short?: string): string =>
  name.length <= 12 ? name : SHORT_CLUB[name.toLowerCase()] || short || name.replace(/\s+(FC|SC|CF|AFC|FK|KV|SK|AC)$/, '');

// The ten competitions everybody knows, by FotMob's id for them. Flashscore's own
// badge for a league is a small file on a white square, or dark purple.
const LEAGUE_ID: [RegExp, number][] = [
  [/^(world|international|)\|world (cup|championship)$/, 77],
  [/^england\|premier league$/, 47], [/^england\|championship$/, 48],
  [/^spain\|(la ?liga|primera divisi[oó]n)$/, 87], [/^germany\|bundesliga$/, 54],
  [/^italy\|serie a$/, 55], [/^france\|ligue 1$/, 53], [/^netherlands\|eredivisie$/, 57],
  [/^portugal\|(liga portugal|primeira liga)$/, 61],
  [/^(europe|international|world|)\|(uefa )?champions league$/, 42],
  [/^(europe|international|world|)\|(uefa )?europa league$/, 73],
  [/^(europe|international|world|)\|(uefa )?(europa )?conference league$/, 10216],
];
/** A clean badge for one of the big competitions, else the one the feed gave. */
export function leagueBadge(name: string, country: string, feed = ''): string {
  const key = `${(country || '').trim().toLowerCase()}|${(name || '').split(' - ')[0].trim().toLowerCase()}`;
  const id = LEAGUE_ID.find(([re]) => re.test(key))?.[1];
  return id ? `https://images.fotmob.com/image_resources/logo/leaguelogo/${id}.png` : feed;
}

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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "12 Jan" for a match this season, "19 Jul 2024" for one long gone. */
export function dayText(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const near = Math.abs(d.getTime() - Date.now()) < 300 * 86_400_000;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${near ? '' : ` ${d.getFullYear()}`}`;
}

/** A competition's name as people say it, without the feed's stage on the end. */
export const compTitle = (name: string): string =>
  name.replace(/ - (League phase|Play[ -]?Offs)$/i, '').replace(/^World Championship\b/, 'World Cup');

/**
 * A round as people say it: "1/16-finals" is the round of 32. `stage` is the
 * part of the competition it was filed under — a qualifying stage has a "Final"
 * and "Semi-finals" of its own, and without that word the FA Cup's last
 * qualifying round read as the final itself.
 */
export function roundName(round: string, stage = ''): string {
  const r = round.replace(/^1\/(\d+)-finals?$/i, (_, n) => `Round of ${Number(n) * 2}`);
  if (!/ - .*(qualif|preliminary)/i.test(stage)) return r;
  if (/^final$/i.test(r)) return 'Final qualifying round';
  return /qualif/i.test(r) || /^\d+$/.test(r) ? r : `Qualifying ${r.charAt(0).toLowerCase()}${r.slice(1)}`;
}
