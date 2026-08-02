// ESPN public soccer API — keyless, no quota, and the only source that carries
// everything the app needs in one place: day-by-day fixtures, a live clock,
// scorers/cards/subs, lineups with formations, team stats, commentary,
// standings. Docs: github.com/pseudo-r/Public-ESPN-API (docs/sports/soccer.md).
//
//   site   /apis/site/v2/sports/soccer/{league}/scoreboard?dates=YYYYMMDD
//   site   /apis/site/v2/sports/soccer/{league}/summary?event={id}
//   v2     /apis/v2/sports/soccer/{league}/standings
//
// Everything below is self-contained (client + endpoints + adapters) so the
// existing RapidAPI/Apify/sportdb layers stay untouched.

import type { Nav } from './nav';
import { formatMinuteLabel, type TimelineRow, type TableRowVM } from './logic';
import { ESPN_LEAGUE_BY_ID, ESPN_LEAGUE_BY_SLUG, leagueIdFromUid, type EspnLeagueMeta } from './espnLeagues';

export const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
export const ESPN_V2 = 'https://site.api.espn.com/apis/v2/sports/soccer';

// The hand-kept list of 33 league slugs that used to live here is gone: it was
// the reason most of a day's football never appeared. Every competition ESPN
// carries (220 of them) now comes from the generated map, and the day feed asks
// for all of them at once.

// ---- client ------------------------------------------------------------------

type Entry = { at: number; data: any };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<any>>();

export async function espnGet<T = any>(url: string, ttl = 60_000): Promise<T> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.data as T;
  if (inflight.has(url)) return inflight.get(url)!;
  const p = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`ESPN ${res.status} ${url}`);
    const data = await res.json();
    cache.set(url, { at: Date.now(), data });
    inflight.delete(url);
    return data;
  })().catch((e) => { inflight.delete(url); throw e; });
  inflight.set(url, p);
  return p;
}

export const espnEp = {
  scoreboard: (league: string, ymd?: string) => `${ESPN_SITE}/${league}/scoreboard${ymd ? `?dates=${ymd}` : ''}`,
  // Every soccer competition ESPN carries, in one response. Without an explicit
  // limit it caps at 100 events, which silently drops most of a busy Saturday.
  allScoreboard: (ymd: string) => `${ESPN_SITE}/all/scoreboard?dates=${ymd}&limit=1000`,
  summary: (league: string, event: string) => `${ESPN_SITE}/${league}/summary?event=${event}`,
  standings: (league: string) => `${ESPN_V2}/${league}/standings`,
  teams: (league: string) => `${ESPN_SITE}/${league}/teams`,
  roster: (league: string, teamId: string) => `${ESPN_SITE}/${league}/teams/${teamId}/roster`,
  teamSchedule: (league: string, teamId: string) => `${ESPN_SITE}/${league}/teams/${teamId}/schedule`,
  news: (league: string) => `${ESPN_SITE}/${league}/news`,
};

// ESPN serves some club/player names double-encoded ("VÃ¥lerenga"). Detect the
// latin1-wrapped UTF-8 and decode it back by hand (no TextDecoder in Hermes).
export function fixText(s: string | undefined | null): string {
  if (!s) return '';
  if (!/[Â-ô][-¿]/.test(s)) return s;
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xff) return s; // not a pure latin1 wrapper — leave alone
    bytes.push(c);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) { out += String.fromCharCode(b); continue; }
    if (b >= 0xc0 && b < 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f)); continue;
    }
    if (b >= 0xe0 && b < 0xf0 && i + 2 < bytes.length) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f)); continue;
    }
    out += String.fromCharCode(b);
  }
  return out;
}

// ---- shared helpers ----------------------------------------------------------

const GENERIC = '#5B7290';
const hex = (c?: string) => {
  if (!c) return GENERIC;
  const h = '#' + c.replace('#', '');
  if (!/^#[0-9a-f]{6}$/i.test(h)) return GENERIC;
  const l = h.toLowerCase();
  return l === '#ffffff' || l === '#000000' ? GENERIC : h;
};
export const mono = (s: string) =>
  (s || '?').replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || (s || '?').slice(0, 3).toUpperCase();

export const ymd = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// scoreboard status → { live, label }. `displayClock` is the running match
// minute — this is what makes the LIVE list tick.
function statusOf(comp: any): { live: boolean; label: string; state: string } {
  const st = comp?.status || {};
  const ty = st.type || {};
  const state = ty.state || 'pre';
  if (state === 'in') {
    const desc = String(ty.description || '');
    if (/halftime/i.test(desc)) return { live: true, label: 'HT', state };
    const clock = String(st.displayClock || '').trim();
    return { live: true, label: clock ? clock.replace(/'?$/, "'") : 'LIVE', state };
  }
  if (state === 'post') return { live: false, label: ty.completed ? 'FT' : (ty.shortDetail || 'FT'), state };
  return { live: false, label: hhmm(comp.date), state };
}

// ---- Home rows / sections ----------------------------------------------------

export type EspnRow = ReturnType<typeof espnRow>;

// One event → a MatchRow. `nav` carries `espn:{league}:{eventId}` so the detail
// screen knows which league to ask for the summary.
export function espnRow(ev: any, league: string) {
  const comp = ev.competitions?.[0] || {};
  const s = statusOf(comp);
  const cs: any[] = comp.competitors || [];
  const home = cs.find((c) => c.homeAway === 'home') || cs[0] || {};
  const away = cs.find((c) => c.homeAway === 'away') || cs[1] || {};
  const name = (c: any) => fixText(c?.team?.displayName || c?.team?.name);
  const logo = (c: any) => (c?.team?.logo ? { uri: c.team.logo } : undefined);
  const score = (c: any) => (s.state === 'pre' ? '–' : (c?.score ?? '–'));
  const reds = (c: any) => Number(c?.redCards ?? c?.cards?.red ?? 0);
  return {
    nav: { type: 'match', id: `espn:${league}:${ev.id}` } as Nav,
    eventId: String(ev.id), league,
    // Kick-off is what the FotMob merge pairs rows on (data/day.ts) — two
    // sources agree on the minute long before they agree on a club's name.
    kickoff: String(comp.date || ''),
    timeLabel: s.label, live: s.live,
    homeName: name(home), homeColor: hex(home?.team?.color), homeShort: home?.team?.abbreviation || mono(name(home)), homeLogo: logo(home),
    awayName: name(away), awayColor: hex(away?.team?.color), awayShort: away?.team?.abbreviation || mono(name(away)), awayLogo: logo(away),
    homeScore: score(home), awayScore: score(away),
    homeRedCards: reds(home), awayRedCards: reds(away),
  };
}

// `logo` is the competition's real badge, when any of the three sources has one.
// Only FotMob publishes one cheaply — ESPN's day-wide scoreboard carries no
// league logos at all and its per-league ids are a different numbering from the
// one its CDN files are named after — so an ESPN or Flashscore section gets its
// badge from FotMob when the merge pairs them (fillSectionGaps in data/day.ts),
// and falls back to the coloured monogram when nobody has one.
export type Sec = { name: string; country: string; mono: string; color: string; logo?: string; nav: Nav; rank: number; matches: ReturnType<typeof espnRow>[] };

const SECTION_COLORS = ['#123B73', '#0E7C86', '#8E1B45', '#1D3A6E', '#6E1638', '#1F8C4D', '#B0332C', '#54318C'];
export const colorFor = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return SECTION_COLORS[h % SECTION_COLORS.length]; };

// Every soccer event ESPN has for a day, across all 220 competitions, in one
// request. Never rejects — an empty day must not take the page down.
async function allEventsFor(day: string, ttl: number): Promise<any[]> {
  try {
    const d = await espnGet<any>(espnEp.allScoreboard(day), ttl);
    return Array.isArray(d?.events) ? d.events : [];
  } catch {
    return [];
  }
}

// The soccer-wide feed tags an event's competition only inside its uid, so the
// league is resolved through the generated id → slug map (data/espnLeagues.ts).
// An id the map has never seen still gets a section rather than being dropped —
// it just falls back to the league id for a name and can't deep-link.
function sectionsFrom(events: any[], filter?: (ev: any) => boolean): Sec[] {
  const groups = new Map<string, { meta: EspnLeagueMeta | undefined; id: string; events: any[] }>();
  for (const e of events) {
    if (filter && !filter(e)) continue;
    const id = leagueIdFromUid(e?.uid);
    const meta = ESPN_LEAGUE_BY_ID.get(id);
    const key = meta?.slug || 'id:' + id;
    const g = groups.get(key) || { meta, id, events: [] };
    g.events.push(e);
    groups.set(key, g);
  }
  const secs = [...groups.entries()].map(([key, g]) => {
    const name = g.meta?.name || `League ${g.id || '?'}`;
    return {
      name, country: g.meta?.country || '', mono: mono(name), color: colorFor(key),
      nav: { type: 'none' } as Nav,
      rank: g.meta?.rank ?? 999,
      matches: g.events.map((e) => espnRow(e, g.meta?.slug || key)),
    };
  });
  // Big leagues first (the generated `rank`), then everything else by name, so a
  // 380-match Saturday still opens on the competitions people came for.
  secs.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return secs;
}

// Day tab: every competition's fixtures for that date, grouped by league.
export async function espnDaySections(day: Date): Promise<Sec[]> {
  return sectionsFrom(await allEventsFor(ymd(day), 60_000));
}

// LIVE tab: only in-progress matches. Yesterday is included because a late
// kickoff crosses the local date boundary while still being live.
export async function espnLiveSections(now = new Date(), ttl = 15_000): Promise<Sec[]> {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const [a, b] = await Promise.all([allEventsFor(ymd(now), ttl), allEventsFor(ymd(y), ttl)]);
  const seen = new Set<string>();
  const events = [...a, ...b].filter((e) => (seen.has(String(e.id)) ? false : (seen.add(String(e.id)), true)));
  const isLive = (ev: any) => (ev.competitions?.[0]?.status?.type?.state || '') === 'in';
  return sectionsFrom(events, isLive);
}

// Find the ESPN event for a match already loaded from another provider, so a
// FotMob- or Flashscore-backed detail screen can borrow ESPN's stats, commentary
// and league table. The day feed carries every competition at once, and the
// neighbouring days cover the timezone disagreement between sources. `score` is
// the caller's fuzzy club-name comparison, passed in to avoid a cross-import.
// `score` compares two whole fixtures, not two club names — see pairScore() in
// data/bzz.ts for why one side agreeing is not enough. It is injected rather
// than imported because bzz.ts imports this module.
export async function espnFind(
  homeName: string, awayName: string, kickoff: Date,
  score: (homeA: string, awayA: string, homeB: string, awayB: string, apartMinutes: number | null) => number
): Promise<{ league: string; eventId: string } | null> {
  let best = 0, hit: { league: string; eventId: string } | null = null;
  for (const off of [0, -1, 1]) {
    const day = new Date(kickoff);
    day.setDate(day.getDate() + off);
    const secs = await espnDaySections(day).catch(() => [] as Sec[]);
    for (const s of secs) {
      for (const m of s.matches) {
        const apart = m.kickoff ? (Date.parse(m.kickoff) - kickoff.getTime()) / 60_000 : null;
        const v = score(homeName, awayName, m.homeName, m.awayName, isFinite(apart as number) ? apart : null);
        if (v > best) { best = v; hit = { league: m.league, eventId: m.eventId }; }
      }
    }
    if (hit) return hit; // a same-day hit wins over a neighbouring day
  }
  return hit;
}

// ---- Match detail ------------------------------------------------------------

export type EspnPlayer = {
  id: string;
  x: number; y: number; num: number; name: string; pos: string;
  rating: string; ratingBg: string; nav: Nav;
  goals: number; assists: number; subOff: boolean; subMin: number | null;
  // Optional extras: ESPN publishes a face shot for only a minority of soccer
  // players, so the pitch keeps the number badge and layers the photo on top
  // when (and only when) it actually loads.
  photo?: string; photoAlt?: string; flag?: string; country?: string;
};
export type EspnBenchPlayer = {
  id: string; num: string; name: string; subOn: boolean; subMin: number | null;
  flag?: string; country?: string;
  // A substitute who came on and scored is one of the more interesting rows on
  // the page, and the bench card was the only place that said nothing about it.
  // Same fields, same meaning, as the starters carry.
  goals?: number; assists?: number; rating?: string; ratingBg?: string;
  // `photo` is FotMob's face (see data/fmb.ts); `photoAlt` is ESPN's own headshot,
  // tried when the first one 404s so the two thin buckets add up.
  photo?: string; photoAlt?: string;
};
export type EspnStatGroup = { title: string; rows: { label: string; homeVal: string; awayVal: string; homePct: number; awayPct: number }[] };
export type EspnCommentary = { minute: string; text: string; isGoal: boolean };

export type EspnMatchView = {
  league: string; leagueName: string; leagueCountry: string; round: string;
  live: boolean; statusLabel: string; state: string; progress: number; minute: number | null;
  kickoff: string; // ISO — used to join against other providers
  home: { name: string; short: string; color: string; logo?: string; score: string; form?: string };
  away: { name: string; short: string; color: string; logo?: string; score: string; form?: string };
  homeScorers: string[]; awayScorers: string[];
  timeline: TimelineRow[];
  commentary: EspnCommentary[];
  statGroups: EspnStatGroup[]; possHome: number; possAway: number; hasStats: boolean;
  formationHome: string; formationAway: string;
  homeLineup: EspnPlayer[]; awayLineup: EspnPlayer[];
  benchHome: EspnBenchPlayer[];
  benchAway: EspnBenchPlayer[];
  substitutions: { min: string; on: string; off: string; color: string; isHome: boolean }[];
  hasLineups: boolean;
  info: { label: string; value: string }[];
  tableRows: TableRowVM[]; hasTable: boolean; tableNote: string; tableGroup: string;
};

const FORMATION_ROWS: Record<string, number[]> = {
  '4-3-3': [4, 3, 3], '4-4-2': [4, 4, 2], '4-2-3-1': [4, 2, 3, 1], '3-5-2': [3, 5, 2],
  '3-4-3': [3, 4, 3], '5-3-2': [5, 3, 2], '4-1-4-1': [4, 1, 4, 1], '4-5-1': [4, 5, 1],
  '5-4-1': [5, 4, 1], '4-4-1-1': [4, 4, 1, 1], '3-4-2-1': [3, 4, 2, 1], '4-2-2-2': [4, 2, 2, 2],
  '4-3-1-2': [4, 3, 1, 2], '3-5-1-1': [3, 5, 1, 1], '4-1-2-3': [4, 1, 2, 3], '5-2-3': [5, 2, 3],
};
export function rowsFor(formation: string): number[] {
  if (FORMATION_ROWS[formation]) return FORMATION_ROWS[formation];
  const parts = (formation || '').split('-').map((n) => parseInt(n, 10)).filter((n) => n > 0);
  const sum = parts.reduce((a, b) => a + b, 0);
  return sum === 10 ? parts : FORMATION_ROWS['4-3-3'];
}

// Same pitch geometry as the synthetic lineup(): GK on the goal line, outfield
// rows spread from the back line up towards the halfway line. The home side owns
// the TOP half of the pitch and the away side the bottom.
export function placeXY(rows: number[], isHome: boolean): { x: number; y: number }[] {
  // Spans and row spacing are sized so the widest row (5 across) still leaves a
  // gap between player cells at phone widths — see styles.player in Pitch.tsx.
  const out: { x: number; y: number }[] = [{ x: 50, y: isHome ? 6 : 94 }];
  rows.forEach((count, ri) => {
    const t = rows.length > 1 ? ri / (rows.length - 1) : 0;
    // Depth measured from the bottom goal line, then mirrored for the home team.
    const yBottom = 84 - t * 28;
    const y = isHome ? 100 - yBottom : yBottom;
    for (let j = 0; j < count; j++) {
      const span = count >= 5 ? 82 : count === 4 ? 78 : count === 3 ? 66 : count === 2 ? 40 : 0;
      const x = count > 1 ? 50 - span / 2 + (span * j) / (count - 1) : 50;
      out.push({ x: Math.round(x), y: Math.round(y) });
    }
  });
  return out;
}

// ---- lineup placement --------------------------------------------------------
//
// `formationPlace` looks like a pitch order but is really a shirt-slot number
// (2 = RB, 3 = LB, 4 = LM …), so filling formation rows in that order drops
// midfielders into defence. The position code is the reliable signal: ESPN
// publishes "CD-L", "AM-R", "LB", "CF-R" — a line plus a side.

// Depth of a position code. Ascending = own goal → opposition goal. The side
// markers are stripped first, so "CD-L", "LCB" and "CB" all read as defenders.
function lineOf(pos: string): number {
  const base = String(pos || '').toUpperCase().replace(/-[LRC]$/, '').replace(/^[LR](?=.)/, '');
  if (/^(G|GK)$/.test(base)) return 0;
  if (/^(B|D|SW|CB|CD|WB|CWB)$/.test(base)) return 10;
  if (/^(DM|CDM|DMF)$/.test(base)) return 20;      // holding mid — its own line
  if (/^(M|CM|WM|MF)$/.test(base)) return 25;
  if (/^(AM|CAM|SS|AMF)$/.test(base)) return 30;
  if (/^(F|CF|ST|W|FW|WF)$/.test(base)) return 40;
  return 25; // unknown code — treat as midfield rather than guessing a flank
}
// Lateral slot: wide flank ±2, half-space ±1, central 0. A trailing -L/-R marks
// one of a pair or trio ("CD-L"); a leading L/R is a flank role ("LB", "RW")
// unless a C follows, which makes it a half-space role ("RCF", "LCB").
function latOf(pos: string): number {
  const p = String(pos || '').toUpperCase();
  if (/-L$/.test(p)) return -1;
  if (/-R$/.test(p)) return 1;
  if (/^L/.test(p)) return /^LC/.test(p) ? -1 : -2;
  if (/^R/.test(p)) return /^RC/.test(p) ? 1 : 2;
  return 0;
}

// Order the XI into the formation's rows and hand each player a pitch slot.
// Players keep their declared line; a line holding more players than its row
// (a 3-4-2-1's three "forwards") spills the central ones into the row above,
// which is where a striker behind two wide attackers actually stands.
export function arrangeXI<T>(
  players: T[], meta: (p: T) => { pos: string; place: number }, formation: string, isHome: boolean
): { player: T; x: number; y: number }[] {
  const rows = rowsFor(formation);
  const coords = placeXY(rows, isHome);
  const tagged = players.map((player, i) => {
    const m = meta(player);
    return { player, line: lineOf(m.pos), lat: latOf(m.pos), place: m.place || i + 1, i };
  });

  const gkAt = tagged.findIndex((p) => p.line === 0);
  const gk = gkAt >= 0 ? tagged.splice(gkAt, 1)[0] : tagged.splice(0, 1)[0];
  // Within one line the sided players belong to the wider (deeper) row, so they
  // are consumed first and the central ones float up.
  tagged.sort((a, b) =>
    a.line - b.line || (b.lat !== 0 ? 1 : 0) - (a.lat !== 0 ? 1 : 0) || a.place - b.place);

  const out: { player: T; x: number; y: number }[] = [];
  const at = (idx: number, p: typeof tagged[number]) => {
    const c = coords[idx] || { x: 50, y: isHome ? 40 : 60 };
    // Both sides are drawn on one vertical pitch facing each other. The home team
    // attacks down the screen, so its own left flank is on the right of the view.
    out.push({ player: p.player, x: isHome ? 100 - c.x : c.x, y: c.y });
  };
  if (gk) at(0, gk);
  let taken = 0, slot = 1;
  for (const count of rows) {
    const row = tagged.slice(taken, taken + count);
    taken += count;
    row.sort((a, b) => a.lat - b.lat || a.place - b.place);
    for (const p of row) at(slot++, p);
  }
  for (const p of tagged.slice(taken)) at(slot++, p); // formation under-counted
  return out;
}

/**
 * Guarantee a drawable XI, whatever the provider published.
 *
 * Each of the three sources places its own players — data/fs.ts off the `LL` slot,
 * data/fmb.ts off verticalLayout or the positionId grid, this file off ESPN's
 * position codes — and each has a fallback of its own. A provider can still hand
 * over an eleven whose coordinates collapse anyway: a formation string that does
 * not add up to ten outfielders, a slot field present on only half the squad, a
 * side listed twice. Eleven shirts then land on one point and the pitch reads as
 * two lineups drawn over each other, which is what made the screen give up and
 * fall back to a plain two-column card.
 *
 * This is the one guard in front of the renderer, so it does not matter which
 * provider drew the side or whether a fourth is added later: if the coordinates
 * are not one distinct point per player they are discarded and rebuilt from the
 * formation and whatever position labels the players carry. arrangeXI always
 * yields distinct spots, so the result is always drawable.
 */
export const laidOut = (xi: { x: number; y: number }[]): boolean =>
  xi.length > 0 && new Set(xi.map((p) => `${Math.round(p.x)}|${Math.round(p.y)}`)).size === xi.length;

export function repitch<T extends { x: number; y: number; pos?: string; num?: number }>(
  xi: T[], formation: string, isHome: boolean
): T[] {
  if (laidOut(xi)) return xi;
  // Nothing to rebuild *from* is the one case this must not touch. Flashscore's
  // unlaid-out fixtures (data/fs.ts) arrive in alphabetical order with no position
  // field at all, and running them through the formation grid would spread them
  // into a confident, wrong shape rather than leaving them recognisably unplaced.
  //
  // The test is a majority, not "any": those sides still label their goalkeeper,
  // and one position among eleven is not enough to place the other ten from.
  const known = xi.filter((p) => String(p.pos || '').trim()).length;
  if (!formation && known * 2 <= xi.length) return xi;
  return arrangeXI(
    xi,
    (p) => ({ pos: String(p.pos || ''), place: Number(p.num) || 0 }),
    formation,
    isHome
  ).map((s) => ({ ...s.player, x: Math.round(s.x), y: Math.round(s.y) }));
}

const shortName = (a: any) => fixText(a?.shortName || a?.displayName || a?.fullName || '');
// keyEvents carry only { id, displayName } while rosters carry shortName/fullName,
// so athlete id is the only reliable key to join the two on.
const athId = (a: any) => String(a?.id ?? '');
// keyEvents only give the full name ("Saevar Atli Magnússon"), which is far too
// wide for a half-width timeline chip. Compress to the roster's own style
// ("S. Magnússon") so both views read the same and the text actually fits.
function abbrev(full: string): string {
  const parts = (full || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return full || '';
  return `${parts[0][0]}. ${parts[parts.length - 1]}`;
}
const eventName = (a: any) => abbrev(fixText(a?.displayName || a?.shortName || ''));
const ratingBg = (v: number) => (v >= 7.5 ? '#1F9D55' : v >= 6.5 ? '#3D7EDB' : v >= 6 ? '#8892A4' : '#E0483E');

// Per-player match rating. ESPN publishes no rating for soccer, so derive a
// readable one from the stats it does publish (goals, assists, cards, fouls).
function ratingFrom(stats: any[], goals: number, assists: number, red: boolean, yellow: boolean): string {
  const get = (n: string) => {
    const s = stats?.find((x) => x.name === n);
    return s ? Number(s.value) || 0 : 0;
  };
  let r = 6.4 + goals * 1.1 + assists * 0.7 + get('shotsOnTarget') * 0.12 + get('foulsSuffered') * 0.04
    - get('foulsCommitted') * 0.06 - (yellow ? 0.3 : 0) - (red ? 1.2 : 0) - get('ownGoals') * 1.0;
  r = Math.max(4, Math.min(10, r));
  return r.toFixed(1);
}

// All per-player facts pulled out of keyEvents, keyed by athlete id so the
// lineup can join against them. ESPN lists a substitution's participants as
// [player coming on, player going off] with no explicit direction field.
function keyEventBuckets(keyEvents: any[], homeTeamId: string) {
  const goals: Record<string, number> = {};
  const assists: Record<string, number> = {};
  const yellows = new Set<string>();
  const reds = new Set<string>();
  const subs: { min: number; onId: string; offId: string; on: string; off: string; isHome: boolean }[] = [];
  for (const e of keyEvents || []) {
    const type = String(e?.type?.type || '');
    const isHome = String(e?.team?.id || '') === homeTeamId;
    const parts: any[] = e.participants || [];
    if (type === 'substitution') {
      const on = parts[0]?.athlete, off = parts[1]?.athlete;
      subs.push({
        min: Math.round((e.clock?.value || 0) / 60),
        onId: athId(on), offId: athId(off),
        on: eventName(on), off: eventName(off), isHome,
      });
      continue;
    }
    const who = athId(parts[0]?.athlete);
    if (!who) continue;
    if (e.scoringPlay || /goal|penalty-scored/.test(type)) {
      if (/own/i.test(type)) continue;
      goals[who] = (goals[who] || 0) + 1;
      const ast = athId(parts[1]?.athlete);
      if (ast) assists[ast] = (assists[ast] || 0) + 1;
    } else if (/yellow/.test(type)) yellows.add(who);
    else if (/red/.test(type)) reds.add(who);
  }
  return { goals, assists, yellows, reds, subs };
}

function cancelledGoalDetail(text: string): string | undefined {
  const raw = fixText(text || '');
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (!/cancel|disallow|disallowed|var/i.test(lower) || !/goal/i.test(lower)) return undefined;
  const reason = raw
    .replace(/^.*?goal\s*[-:]*\s*/i, '')
    .replace(/\b(?:var|video assistant referee)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const label = /var/i.test(lower) ? 'Cancelled by VAR' : 'Goal disallowed';
  return reason ? `${label} · ${reason}` : label;
}

// keyEvents → the shared Timeline rows (goals with assist + running score,
// cards, substitutions), chronological, with a half-time divider.
function timelineFrom(keyEvents: any[], homeTeamId: string, homeColor: string, awayColor: string, homeName: string, awayName: string): TimelineRow[] {
  // `clock.value` is seconds and is the right key when it is there, but a good
  // number of competitions publish only `displayValue` ("45+2'"), and sorting
  // those on a value that is 0 for every event leaves the timeline in whatever
  // order the feed arrived — which is not always forwards. Period leads, so a
  // second-half event can never sort ahead of a first-half one.
  const clockOf = (e: any): number => {
    const v = Number(e?.clock?.value);
    if (isFinite(v) && v > 0) return v;
    const [base, added] = String(e?.clock?.displayValue ?? '').replace(/[^\d+]/g, '').split('+');
    const b = parseInt(base, 10);
    return isNaN(b) ? 0 : (b + (parseInt(added || '0', 10) || 0) / 100) * 60;
  };
  const evs = [...(keyEvents || [])].sort(
    (a, b) => (a.period?.number || 0) - (b.period?.number || 0) || clockOf(a) - clockOf(b));
  const rows: TimelineRow[] = [];
  let hg = 0, ag = 0, htDone = false;
  for (const e of evs) {
    const type = String(e?.type?.type || '');
    const isHome = String(e?.team?.id || '') === homeTeamId;
    const accent = isHome ? homeColor : awayColor;
    const side = isHome ? homeName : awayName;
    const period = e.period?.number || 1;
    if (period >= 2 && !htDone) { rows.push({ kind: 'divider', label: 'Half time' }); htDone = true; }
    const minute = formatMinuteLabel(e.clock?.displayValue || e.clock?.value) || `${Math.round((e.clock?.value || 0) / 60)}'`;
    const parts: any[] = e.participants || [];
    if (type === 'substitution') {
      const on = eventName(parts[0]?.athlete);
      const off = eventName(parts[1]?.athlete);
      if (!on) continue;
      rows.push({
        kind: 'event', isHome, minute, player: on, detail: off ? 'for ' + off : undefined, hasDetail: !!off,
        isGoal: false, eventType: 'sub', scoreAfter: '', assist: null, accent, side,
      });
      continue;
    }
    const cancelled = /cancel|disallow|disallowed/i.test(type) || /cancel|disallow|disallowed/i.test(String(e.text || ''));
    if (cancelled) {
      const detail = cancelledGoalDetail(String(e.text || '')) || 'Cancelled by VAR';
      rows.push({
        kind: 'event', isHome, minute, player: eventName(parts[0]?.athlete) || fixText(e.shortText),
        detail, hasDetail: true, isGoal: false, eventType: 'goal-cancelled', scoreAfter: '', assist: null, accent, side,
      });
      continue;
    }
    const scoring = !!e.scoringPlay || /goal|penalty-scored/.test(type);
    const who = eventName(parts[0]?.athlete) || fixText(e.shortText);
    if (scoring) {
      const own = /own/i.test(type) || /own goal/i.test(String(e.text || ''));
      // The event's team is the side the goal is credited to, own goals
      // included — same convention FotMob uses (see data/fmb.ts). Flipping it
      // here counted an own goal for the team that conceded it, so 2-0 became
      // 3-0 instead of 2-1.
      if (isHome) hg++; else ag++;
      const assist = eventName(parts[1]?.athlete) || null;
      const pen = /penalty/i.test(type) || /penalty/i.test(String(e.text || ''));
      rows.push({
        kind: 'event', isHome, minute, player: who,
        detail: own ? 'Own goal' : pen ? 'Penalty' : assist ? 'Assist · ' + assist : undefined,
        hasDetail: !!(own || pen || assist), isGoal: true, eventType: 'goal',
        scoreAfter: `${hg}-${ag}`, assist: own || pen ? null : assist, accent, side,
      });
      continue;
    }
    if (/yellow|red/.test(type)) {
      const red = /red/.test(type);
      // No detail line — the coloured card icon already says "Yellow Card".
      rows.push({
        kind: 'event', isHome, minute, player: who,
        hasDetail: false, isGoal: false,
        eventType: red ? 'red' : 'yellow', scoreAfter: '', assist: null, accent, side,
      });
    }
  }
  return rows;
}

const STAT_GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Attacking', keys: ['totalShots', 'shotsOnTarget', 'shotsOffTarget', 'blockedShots', 'wonCorners', 'offsides'] },
  { title: 'Passing', keys: ['totalPasses', 'accuratePasses', 'passPct', 'totalCrosses', 'accurateCrosses', 'totalLongBalls', 'accurateLongBalls'] },
  { title: 'Discipline', keys: ['foulsCommitted', 'yellowCards', 'redCards'] },
  { title: 'Defending', keys: ['effectiveTackles', 'totalTackles', 'interceptions', 'saves', 'goalAssists'] },
];

function statsFrom(boxscore: any): { groups: EspnStatGroup[]; possHome: number; possAway: number } {
  const teams: any[] = boxscore?.teams || [];
  const h = teams[0]?.statistics || [];
  const a = teams[1]?.statistics || [];
  const pick = (list: any[], name: string) => list.find((s: any) => s.name === name);
  const num = (v: any) => {
    const n = parseFloat(String(v ?? '').replace('%', ''));
    return isNaN(n) ? 0 : n;
  };
  const poss = num(pick(h, 'possessionPct')?.displayValue);
  const possHome = poss ? Math.round(poss) : 50;
  const groups: EspnStatGroup[] = [];
  for (const g of STAT_GROUPS) {
    const rows = g.keys.map((k) => {
      const hs = pick(h, k), as = pick(a, k);
      if (!hs && !as) return null;
      const hv = num(hs?.displayValue), av = num(as?.displayValue);
      const tot = hv + av;
      const hp = tot ? Math.round((hv / tot) * 100) : 50;
      return {
        label: hs?.label || as?.label || k,
        homeVal: String(hs?.displayValue ?? '0'), awayVal: String(as?.displayValue ?? '0'),
        homePct: Math.max(hp, 5), awayPct: Math.max(100 - hp, 5),
      };
    }).filter(Boolean) as EspnStatGroup['rows'];
    if (rows.length) groups.push({ title: g.title, rows });
  }
  return { groups, possHome, possAway: 100 - possHome };
}

// athlete id → nationality, filled from the two teams' rosters (see espnNations).
export type Nation = { flag: string; country: string };
export type NationMap = Record<string, Nation>;

// ESPN's soccer headshot bucket is thin — 4 of 40 roster entries in a sampled
// Premier League match carry a headshot href — so it is never the primary face.
// It is still kept as `photoAlt`: FotMob answers ~86% in the lower divisions and
// these two buckets miss different players, so the union beats either alone.
const headshotOf = (a: any): string | undefined => {
  const h = a?.headshot;
  const url = typeof h === 'string' ? h : h?.href;
  return url ? String(url) : undefined;
};

function lineupFrom(
  side: any, isHome: boolean, buckets: ReturnType<typeof keyEventBuckets>, teamKey: string,
  nations: NationMap = {}
): { formation: string; xi: EspnPlayer[]; bench: EspnBenchPlayer[] } {
  const formation = String(side?.formation || '4-3-3');
  const roster: any[] = side?.roster || [];
  const starters = roster.filter((r) => r.starter).slice(0, 11);
  const subMinOf = (id: string, dir: 'on' | 'off') => {
    const s = buckets.subs.find((x) => (dir === 'on' ? x.onId : x.offId) === id);
    return s ? s.min : null;
  };
  const placed = arrangeXI(
    starters,
    (r: any) => ({
      pos: r.position?.abbreviation || r.position?.name || '',
      place: parseInt(r.formationPlace, 10) || 99,
    }),
    formation, isHome
  );
  const xi: EspnPlayer[] = placed.map(({ player: r, x, y }, i) => {
    const name = shortName(r.athlete);
    const id = athId(r.athlete);
    const goals = buckets.goals[id] || 0;
    const assists = buckets.assists[id] || 0;
    const rt = ratingFrom(r.stats, goals, assists, buckets.reds.has(id), buckets.yellows.has(id));
    const nat = nations[id];
    return {
      id,
      x, y, num: parseInt(r.jersey, 10) || i + 1, name,
      pos: r.position?.displayName || r.position?.name || '',
      rating: rt, ratingBg: ratingBg(parseFloat(rt)),
      nav: { type: 'player', name, teamId: teamKey, num: parseInt(r.jersey, 10) || i + 1, pos: r.position?.displayName || '' } as Nav,
      goals, assists, subOff: !!r.subbedOut, subMin: subMinOf(id, 'off'),
      flag: nat?.flag, country: nat?.country, photoAlt: headshotOf(r.athlete),
    };
  });
  const bench: EspnBenchPlayer[] = roster.filter((r) => !r.starter).map((r) => {
    const id = athId(r.athlete);
    const nat = nations[id];
    return {
      id,
      num: String(r.jersey || ''),
      name: shortName(r.athlete),
      subOn: !!r.subbedIn,
      subMin: subMinOf(id, 'on'),
      flag: nat?.flag, country: nat?.country, photoAlt: headshotOf(r.athlete),
    };
  });
  return { formation, xi, bench };
}

// Standings entries carry no team colour, so the club crest palette has to come
// from /teams (cached for a day — it never really changes).
export async function espnTeamColors(league: string): Promise<Record<string, string>> {
  try {
    const d = await espnGet<any>(espnEp.teams(league), 24 * 60 * 60 * 1000);
    const list: any[] = d?.sports?.[0]?.leagues?.[0]?.teams || [];
    const map: Record<string, string> = {};
    for (const t of list) if (t?.team?.id) map[String(t.team.id)] = hex(t.team.color);
    return map;
  } catch {
    return {};
  }
}

// The match summary's roster entries carry no nationality at all, but the team
// roster endpoint does (citizenship + a country flag image) — two calls per
// match, cached for a day since squads barely move.
export async function espnNations(league: string, teamIds: string[]): Promise<NationMap> {
  const map: NationMap = {};
  await Promise.all(teamIds.filter(Boolean).map(async (id) => {
    try {
      const d = await espnGet<any>(espnEp.roster(league, id), 24 * 60 * 60 * 1000);
      for (const a of d?.athletes || []) {
        const flag = a?.flag?.href || '';
        const country = fixText(a?.citizenship || a?.flag?.alt || '');
        if (a?.id && (flag || country)) map[String(a.id)] = { flag, country };
      }
    } catch {
      // no nationality for this team — rows just render without a flag
    }
  }));
  return map;
}

function tableFrom(
  standings: any, homeName: string, awayName: string, colors: Record<string, string>
): { rows: TableRowVM[]; groupName: string } {
  // /apis/v2/.../standings nests the table under children[].standings.entries.
  // Leagues split into conferences (MLS) expose one child per conference, so
  // prefer the group that actually contains one of the two teams playing.
  const kids: any[] = standings?.children || standings?.groups || [];
  const withEntries = kids.filter((c: any) => (c?.standings?.entries || []).length);
  const holdsTeam = (c: any) => (c.standings.entries || []).some((e: any) => {
    const n = fixText(e.team?.displayName || e.team?.name);
    return n === homeName || n === awayName;
  });
  const group = withEntries.find(holdsTeam) || withEntries[0];
  const entries: any[] = group?.standings?.entries || standings?.standings?.entries || [];
  const val = (e: any, n: string) => {
    const s = (e.stats || []).find((x: any) => x.name === n);
    return s?.displayValue ?? '0';
  };
  const rank = (e: any) => parseInt(val(e, 'rank'), 10) || 999;
  const rows = [...entries].sort((a, b) => rank(a) - rank(b)).map((e, i) => {
    const name = fixText(e.team?.displayName || e.team?.name);
    return {
      pos: parseInt(val(e, 'rank'), 10) || i + 1,
      name,
      // ESPN tags qualification/relegation places on the entry itself, which is
      // accurate per competition — far better than assuming top 4 / bottom 3.
      color: colors[String(e.team?.id)] || hex(e.team?.color),
      played: parseInt(val(e, 'gamesPlayed'), 10) || 0,
      w: parseInt(val(e, 'wins'), 10) || 0,
      l: parseInt(val(e, 'losses'), 10) || 0,
      gd: String(val(e, 'pointDifferential')),
      pts: parseInt(val(e, 'points'), 10) || 0,
      // note.color arrives both as "B5E7CE" and "#B5E7CE" depending on the
      // competition, so strip any leading # before adding our own.
      zone: e.note?.color ? '#' + String(e.note.color).replace(/^#+/, '') : 'transparent',
      zoneLabel: fixText(e.note?.description || ''),
      logo: e.team?.logos?.[0]?.href || e.team?.logo || '',
      form: [],
      highlight: name === homeName || name === awayName,
      nav: { type: 'none' } as Nav,
    };
  });
  const groupName = withEntries.length > 1 ? fixText(group?.name || '') : '';
  return { rows, groupName };
}

// One summary payload → everything the detail screen renders.
export function espnMatchView(
  sum: any, league: string, standings?: any, teamColors: Record<string, string> = {},
  nations: NationMap = {}
): EspnMatchView {
  const meta = ESPN_LEAGUE_BY_SLUG.get(league);
  const comp = sum?.header?.competitions?.[0] || {};
  const cs: any[] = comp.competitors || [];
  const homeC = cs.find((c) => c.homeAway === 'home') || cs[0] || {};
  const awayC = cs.find((c) => c.homeAway === 'away') || cs[1] || {};
  const homeTeamId = String(homeC?.team?.id || '');
  const s = statusOf(comp);
  const homeName = fixText(homeC?.team?.displayName || homeC?.team?.name);
  const awayName = fixText(awayC?.team?.displayName || awayC?.team?.name);
  const homeColor = hex(homeC?.team?.color);
  const awayColor = hex(awayC?.team?.color);
  const logoOf = (c: any) => c?.team?.logos?.[0]?.href || c?.team?.logo;

  const keyEvents: any[] = sum?.keyEvents || [];
  const buckets = keyEventBuckets(keyEvents, homeTeamId);
  const timeline = timelineFrom(keyEvents, homeTeamId, homeColor, awayColor, homeName, awayName);

  // Scorer chips under the score, "Name 23'" grouped per side.
  const scorers = (isHome: boolean) =>
    timeline.filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal && r.isHome === isHome)
      .map((r) => `${r.player} ${r.minute}`);

  const rosters: any[] = sum?.rosters || [];
  const homeSide = rosters.find((r) => r.homeAway === 'home') || rosters[0];
  const awaySide = rosters.find((r) => r.homeAway === 'away') || rosters[1];
  const hl = homeSide ? lineupFrom(homeSide, true, buckets, homeName, nations) : null;
  const al = awaySide ? lineupFrom(awaySide, false, buckets, awayName, nations) : null;

  const st = statsFrom(sum?.boxscore);

  const minute = s.live ? Math.round((comp?.status?.clock || 0) / 60) : null;
  const progress = s.state === 'post' ? 100 : s.state === 'pre' ? 0 : Math.min(100, Math.round(((minute || 0) / 90) * 100));

  const gi = sum?.gameInfo || {};
  const ref = (gi.officials || []).find((o: any) => /referee/i.test(o.position?.name || ''))?.displayName;
  const info: { label: string; value: string }[] = [];
  const kickoff = comp.date ? new Date(comp.date) : null;
  if (kickoff) info.push({ label: 'Kick-off', value: kickoff.toLocaleString() });
  if (gi.venue?.fullName) info.push({ label: 'Stadium', value: fixText(gi.venue.fullName) });
  const city = [gi.venue?.address?.city, gi.venue?.address?.country].filter(Boolean).join(', ');
  if (city) info.push({ label: 'Location', value: fixText(city) });
  if (ref) info.push({ label: 'Referee', value: fixText(ref) });
  if (gi.attendance) info.push({ label: 'Attendance', value: String(gi.attendance) });
  if (meta) info.push({ label: 'Competition', value: `${meta.name} · ${meta.country}` });

  const commentary: EspnCommentary[] = (sum?.commentary || []).map((c: any) => ({
    minute: String(c.time?.displayValue || '').replace(/'?$/, "'"),
    text: fixText(c.text),
    isGoal: !!c.play?.scoringPlay,
  })).reverse(); // newest first

  const table = standings ? tableFrom(standings, homeName, awayName, teamColors) : { rows: [], groupName: '' };
  const tableRows = table.rows;
  // Between seasons every row is legitimately 0-0-0 in alphabetical order —
  // say so, otherwise a correct table reads as broken placeholder data.
  const tableNote = tableRows.length && tableRows.every((r) => r.played === 0)
    ? 'New season — no matches played yet.' : '';

  return {
    league, leagueName: meta?.name || league, leagueCountry: meta?.country || '',
    round: fixText(sum?.header?.season?.name || comp.notes?.[0]?.headline || ''),
    live: s.live, statusLabel: s.label, state: s.state, progress, minute,
    kickoff: comp.date || '',
    home: { name: homeName, short: homeC?.team?.abbreviation || mono(homeName), color: homeColor, logo: logoOf(homeC), score: String(homeC?.score ?? '0'), form: homeC?.form },
    away: { name: awayName, short: awayC?.team?.abbreviation || mono(awayName), color: awayColor, logo: logoOf(awayC), score: String(awayC?.score ?? '0'), form: awayC?.form },
    homeScorers: scorers(true), awayScorers: scorers(false),
    timeline, commentary,
    statGroups: st.groups, possHome: st.possHome, possAway: st.possAway, hasStats: st.groups.length > 0,
    formationHome: hl?.formation || '', formationAway: al?.formation || '',
    homeLineup: hl?.xi || [], awayLineup: al?.xi || [],
    benchHome: hl?.bench || [], benchAway: al?.bench || [],
    substitutions: buckets.subs.map((x) => ({ min: String(x.min), on: x.on, off: x.off, color: x.isHome ? homeColor : awayColor, isHome: x.isHome })),
    hasLineups: !!(hl && hl.xi.length),
    info,
    tableRows, hasTable: tableRows.length > 0, tableNote, tableGroup: table.groupName,
  };
}

// Load a match. Summary is polled while live, so its TTL is short; the league
// table barely moves, so it gets a long one and never blocks the render.
// Score + clock for one fixture, off its league's scoreboard rather than its own
// summary: the summary is 376 KB and takes the better part of a second, the
// league scoreboard is 12 KB on the wire and answers in ~40ms. Fast enough to sit
// in the 2-second poll loop (see data/pulse.ts); the summary is not.
export async function espnPulse(league: string, eventId: string, ttl = 1_000): Promise<{ score: string; minute: number | null; live: boolean; label: string } | null> {
  try {
    const d = await espnGet<any>(espnEp.scoreboard(league), ttl);
    const ev = (d?.events || []).find((e: any) => String(e?.id) === String(eventId));
    const comp = ev?.competitions?.[0];
    if (!comp) return null;
    const cs: any[] = comp.competitors || [];
    const h = cs.find((c) => c.homeAway === 'home'), a = cs.find((c) => c.homeAway === 'away');
    if (!h || !a) return null;
    const clock = comp?.status?.clock;
    const st = statusOf(comp);
    return {
      score: `${h.score ?? ''}-${a.score ?? ''}`,
      minute: st.state === 'in' && clock != null ? Math.round(clock / 60) : null,
      // Carried so a starred match can tell the final whistle from a lull, which
      // is the only signal any provider gives for full time (see data/notify.ts).
      live: st.live, label: st.label,
    };
  } catch {
    return null;
  }
}

export async function espnMatch(league: string, eventId: string, live = true): Promise<EspnMatchView> {
  const sum = await espnGet<any>(espnEp.summary(league, eventId), live ? 8_000 : 5 * 60_000);
  const teamIds: string[] = (sum?.header?.competitions?.[0]?.competitors || [])
    .map((c: any) => String(c?.team?.id || '')).filter(Boolean);
  const [standings, colors, nations] = await Promise.all([
    espnGet<any>(espnEp.standings(league), 30 * 60_000).catch(() => null),
    espnTeamColors(league),
    espnNations(league, teamIds),
  ]);
  return espnMatchView(sum, league, standings, colors, nations);
}
