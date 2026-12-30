// FotMob public endpoints — the third leg of the data mix. ESPN is the primary
// source for fixtures/scores/stats/standings and Bzzoiro fills coaches, form and
// assists; this module covers what neither of them has for every match:
//
//   • player photos  — ESPN's soccer headshot bucket is effectively empty (1 hit
//     in 4 sampled Premier League starters); Bzzoiro exposes no image at all.
//   • nationality    — ESPN reports citizenship only on a team's *current*
//     roster, so transferred/loaned players come back blank (57% coverage
//     measured over 1063 players; with FotMob merged in it is 100%).
//   • player ratings — ESPN publishes none, so the app was deriving its own.
//   • a whole lineup — when the primary source has no lineup for a fixture
//     (common on Bzzoiro-only leagues, and on ESPN before kickoff).
//   • coaches        — a fallback for when the Bzzoiro fixture join misses.
//
// Sofascore carries the same data but sits behind a bot wall that rejects any
// non-browser TLS handshake, so it is unusable from the app. FotMob answers a
// plain fetch.
//
//   /api/data/matches?date=YYYYMMDD     → every league's fixtures for a day
//   /api/data/matchDetails?matchId=…    → lineups, ratings, coaches, events
//   images.fotmob.com/image_resources/playerimages/{id}.png
//
// Best-effort throughout: the fixture join is fuzzy and every call is wrapped, so
// a miss simply leaves each screen with whatever its primary source gave it.

import { kickoffText } from './status';
import { FMB_DATA, FMB_TABLE_BASE } from './config';
import { fmbFetch } from './fmbgate';
import { fixText, mono, colorFor, ymd, arrangeXI, type Sec, type EspnMatchView, type EspnStatGroup } from './espn';
import { matchScore, pairScore, minutesApart } from './bzz';
import type { Nav } from './nav';
import type { TimelineRow, TableRowVM } from './logic';
import { momentumFromFotmob, type MomentumSeries } from './momentum';
import { ratingScale } from './rating';

const FMB = FMB_DATA;
const FMB_IMG = 'https://images.fotmob.com/image_resources/playerimages';
const FMB_TEAM = 'https://images.fotmob.com/image_resources/logo/teamlogo';

type Entry = { at: number; data: any };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<any>>();

// When the response now in the cache was actually fetched.
//
// This matters for exactly one caller: the live clock. Pairing seconds that are
// up to a cache-lifetime old with a fresh `Date.now()` makes the clock rewind by
// that much every time the cache is hit — which is what made a match read 80:25,
// then 80:20 on coming back to the screen.
export const fmbFetchedAt = (path: string): number => cache.get(path)?.at ?? 0;

export async function fmbGet<T = any>(path: string, ttl = 30 * 60_000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.data as T;
  if (inflight.has(path)) return inflight.get(path)!;
  const p = (async () => {
    const res = await fmbFetch(FMB + path);
    if (!res.ok) throw new Error(`FMB ${res.status} ${path}`);
    const data = await res.json();
    cache.set(path, { at: Date.now(), data });
    inflight.delete(path);
    return data;
  })().catch((e) => { inflight.delete(path); throw e; });
  inflight.set(path, p);
  return p;
}

// FotMob reports FIFA-style country codes (NED, SUI, DEN). Flags are drawn from
// ESPN's bucket, which takes the same codes and serves the flag as a rectangle
// (components/ui.tsx Flag crops it out of its 500×500 canvas). FotMob's bucket
// is a disc, so it is only the fallback — for the few codes ESPN does not have
// (GRL 404s) — where a round flag is still better than none.
const ESPN_FLAG = 'https://a.espncdn.com/i/teamlogos/countries/500';
const FMB_FLAG = 'https://images.fotmob.com/image_resources/logo/teamlogo';
// FotMob's own spellings of a code ESPN files under the FIFA one.
const ESPN_CODE: Record<string, string> = { kvx: 'kos' };
export const flagUrl = (code: string): string => {
  const c = String(code || '').toLowerCase();
  return /^[a-z]{3}$/.test(c) ? `${ESPN_FLAG}/${ESPN_CODE[c] || c}.png` : '';
};
/** The FotMob flag for the same country as an ESPN flag URL, or ''. */
export const flagFallback = (url: string): string => {
  const m = /\/countries\/500\/([a-z]{3})\.png$/.exec(String(url || ''));
  if (!m) return '';
  const code = Object.keys(ESPN_CODE).find((k) => ESPN_CODE[k] === m[1]) || m[1];
  return `${FMB_FLAG}/${code}.png`;
};
/** Is this one of the flag URLs flagUrl hands out? */
export const isFlagUrl = (url: string): boolean => /\/countries\/500\/[a-z]{3}\.png$/.test(String(url || ''));

// One scale for the whole app (data/rating.ts).
const ratingBg = ratingScale;

export type FmbPerson = {
  /** FotMob's own player id — the same id `playerData?id=` takes, so a lineup tap
   *  reaches the right profile without any name matching at all. */
  id: string;
  num: string; last: string; name: string;
  /** FotMob's unabbreviated name ("Thibaut Courtois"), where `name` is the roster
   *  form ("T. Courtois"). It is what a directory can actually be searched on. */
  full: string;
  photo: string; country: string; flag: string;
  /**
   * The club this player plays for week to week, and its crest.
   *
   * FotMob publishes `primaryTeamId`/`primaryTeamName` on a lineup ONLY when the
   * side is a representative one — measured on Spain v Belgium (World Cup,
   * 2026-07-10): every starter carried a club ("Athletic Club", "Real Madrid"),
   * while the same fields are absent on every starter of Bournemouth v Liverpool
   * the same week. So the feed itself says which kind of fixture this is, and no
   * competition-name guessing is needed: a club here means an international, and
   * the crest is what belongs on the shirt badge instead of the country flag —
   * on a national-team sheet every flag is the same flag and says nothing.
   */
  clubId: string; clubName: string; clubCrest: string;
  rating: string; goals: number; assists: number;
  subOnMin: number | null; subOffMin: number | null;
};
// A placed starter, shaped for <Pitch /> so a fallback lineup renders unchanged.
export type FmbSlot = FmbPerson & {
  x: number; y: number; numInt: number; pos: string; ratingBg: string; nav: Nav;
  subOff: boolean; subMin: number | null;
};
/**
 * One goal off FotMob's shot map — everything the commentary's goal card draws.
 *
 * Pitch coordinates are metres on a 105×68 pitch with the scorer attacking
 * x = 105. `goalY` / `goalZ` are where the ball crossed the line, already
 * turned into fractions of the goal's width and height (0..1), so the drawing
 * never needs the goal's dimensions.
 */
/** One number on a player's match sheet, as FotMob files it. */
export type FmbStatItem = { label: string; value: number | null; total?: number | null; kind: string };
/**
 * A player's own numbers for one match — the sheet Sofascore and Flashscore open
 * when a player is tapped on the lineup. Straight from matchDetails'
 * content.playerStats, grouped as FotMob groups them ("Top stats", "Attack",
 * "Defense", "Duels", "Goalkeeping"…).
 */
export type FmbMatchPlayer = {
  id: string; name: string; isHome: boolean; shirt: string; isGK: boolean;
  rating: number | null;
  groups: { title: string; items: FmbStatItem[] }[];
  /** ESPN's short list rather than FotMob's full sheet: too thin to explain a rating. */
  brief?: boolean;
  /** Named in the squad and never came on. */
  unused?: boolean;
};

export type FmbGoalShot = {
  min: number; minAdded: number; isHome: boolean; player: string;
  x: number; y: number;
  goalY: number | null; goalZ: number | null;
  xg: number | null; xgot: number | null;
  shotType: string; situation: string;
  insideBox: boolean; ownGoal: boolean;
};

/**
 * Every shot in the match, not only the ones that went in — the full shot map
 * Sofascore and FotMob draw. `outcome` is folded from FotMob's `eventType` into
 * the five states a shot map colours by. `x`/`y` are metres on a 105×68 pitch
 * with the shooter attacking x = 105 (same frame as FmbGoalShot).
 */
export type ShotOutcome = 'goal' | 'saved' | 'missed' | 'blocked' | 'post';
export type FmbShot = {
  min: number; minAdded: number; isHome: boolean; player: string;
  x: number; y: number;
  xg: number | null; xgot: number | null;
  outcome: ShotOutcome; situation: string; insideBox: boolean; ownGoal: boolean;
  onTarget: boolean;
};

export type FmbPenalty = {
  player: string;
  isHome: boolean;
  scored: boolean;
  /** The shootout tally after this kick. */
  home: number;
  away: number;
};

// `coach` stays a plain name so every existing reader keeps working; the id and
// the photo are additive. Coaches live in the same image bucket as players
// (playerimages/{id}.png — verified on Iraola 33025 and Rudi Garcia 176580).
export type FmbSide = {
  formation: string; xi: FmbSlot[]; bench: FmbPerson[];
  coach: string; coachId: string; coachPhoto: string;
};
export type FmbSupplement = {
  home: FmbSide | null; away: FmbSide | null;
  /**
   * The match clock as FotMob actually publishes it.
   *
   * `liveTime.long` is "83:47" — real seconds, which no other source here has:
   * ESPN's `status.clock` is 0 for football throughout and its `displayClock` is
   * whole minutes.
   *
   * `addedTime` reads as the board figure but is not one: measured 2026-08-26
   * across 43 live fixtures it was 0 on every single one, including a match
   * playing its fifth minute past ninety. FotMob simply counts on ("95'") rather
   * than splitting the period. It is carried anyway because it costs nothing and
   * may start being populated, but nothing depends on it — the added minutes on
   * screen come from ESPN's displayClock and from `basePeriod` (see
   * components/EspnMatch.tsx).
   *
   * `at` is when this was read, so the screen can count on from it rather than
   * freezing between refreshes.
   */
  clock: { seconds: number; addedTime: number; basePeriod: number; at: number } | null;
  /** Every player's numbers for this match, for the player match sheet. */
  matchPlayers?: FmbMatchPlayer[];
  /** Every goal's shot, for the commentary's goal cards. */
  goalShots?: FmbGoalShot[];
  /** Every shot in the match, for the shot map and the xG totals. */
  shots?: FmbShot[];
  /** Added time announced per half (the "AddedTime" events), null until shown. */
  added?: { first: number | null; second: number | null };
  /**
   * Every kick of a penalty shootout, in order.
   *
   * The only source that has them. ESPN's keyEvents carry two period-5 entries —
   * "Penalty Shootout begins" and "Penalty Shootout ends, Bradford City 0(4),
   * Burnley 0(2)" — and no takers at all; Flashscore publishes none.
   */
  shootout: FmbPenalty[];
  // Whether FotMob is reporting a team sheet the clubs have actually published,
  // or its own guess at one.
  //
  // `lineupType` is the contract, verified against the live feed on 2026-08-23:
  //   "standard"       source "enetpulse"          → confirmed, as published
  //   "lastStarting11" source "lastStartingLineups" → predicted from the last XI
  //
  // A confirmed sheet appears roughly an hour before kick-off; before that only
  // the prediction exists. The screen has to say which one it is drawing.
  predicted: boolean;
  // "minute|h" / "minute|a" → assisting player, same key space as bzzAssists.
  assists: Record<string, string>;
  /**
   * The ground, with its capacity.
   *
   * ESPN names the stadium and its city and stops there — no capacity on any of
   * the fixtures sampled — so an attendance figure on the match screen had
   * nothing to be read against. FotMob publishes capacity and surface on the
   * same response the lineups already come from, which makes this free.
   */
  venue: { name: string; city: string; capacity: number; surface: string } | null;
};

// Surname key for the fallback join — accents and punctuation differ between
// providers ("Doucouré" vs "Doucoure"), shirt numbers do not. The combining-mark
// class is built from an escape string so no raw marks land in the source.
// Trailing initials are dropped before the surname is taken, and that is not a
// nicety: the three sources write a name three different ways.
//
//   FotMob      "Thibaut Courtois"   → courtois
//   ESPN        "Thibaut Courtois"   → courtois
//   Flashscore  "Courtois T."        → courtois   ← only once initials are dropped
//
// Flashscore's is surname-*first*, with the forename cut to an initial (its
// lineup feed publishes `LI÷Briasco N.`), so popping the last word returned that
// initial — "t" — for every player it names. Two things went wrong with that: the
// key stopped joining to FotMob at all, and, far worse, it was the *same* key for
// everyone in a squad sharing a forename initial. Real Madrid's sheet made "t" of
// both Courtois and Alexander-Arnold, and a lookup on it handed the keeper's
// photo and rating to the right back.
const COMBINING = new RegExp('[\\u0300-\\u036f]', 'g');
// A match's players keyed by surname → their FotMob photo URL, for the scorer's
// face on a goal alert (and cards/subs). Built from the same matchDetails the
// event watcher already reads, so it is a cache hit — no extra request. Empty
// until FotMob publishes playerStats (roughly twenty minutes in), in which case
// the alert falls back to the club crest.
export async function fmbFaces(matchId: number | string, ttl = 60_000): Promise<Record<string, string>> {
  try {
    const d = await fmbGet<any>(`/matchDetails?matchId=${matchId}`, ttl);
    const out: Record<string, string> = {};
    // Keyed by side + surname, so "home|silva" and "away|silva" are two players.
    const add = (side: 'home' | 'away', name: string, id: string) => {
      if (!id || !name) return;
      const k = `${side}|${lastKey(name)}`;
      if (k.length > 2 && !out[k]) out[k] = `${FMB_IMG}/${id}.png`;
    };
    // The lineup first — team sheets land about an hour before kick-off, so a
    // scorer has a face from the start rather than only once stats are published.
    const lu = d?.content?.lineup;
    for (const [side, team] of [['home', lu?.homeTeam], ['away', lu?.awayTeam]] as const) {
      for (const p of [...(team?.starters || []), ...(team?.subs || [])]) {
        add(side, String(p?.name || [p?.firstName, p?.lastName].filter(Boolean).join(' ')), String(p?.id ?? ''));
      }
    }
    // Player stats fill in anyone the lineup missed.
    const homeId = String(d?.general?.homeTeam?.id ?? '');
    for (const ps of Object.values(d?.content?.playerStats || {}) as any[]) {
      add(String(ps?.teamId) === homeId ? 'home' : 'away', fixText(String(ps?.name || '')), String(ps?.id ?? ''));
    }
    return out;
  } catch {
    return {};
  }
}

export const lastKey = (s: string) => {
  const parts = fixText(s).toLowerCase().normalize('NFD').replace(COMBINING, '')
    .replace(/[^a-z ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  // Only ever initials, never the whole name: a one-word name is the surname.
  while (parts.length > 1 && parts[parts.length - 1].length === 1) parts.pop();
  return parts.pop() || '';
};

// "Jordan Pickford" → "J. Pickford", matching the roster style ESPN and Bzzoiro
// both use, so a fallback lineup reads the same as a primary one.
function shortName(first: string, last: string, full: string): string {
  const f = fixText(first), l = fixText(last);
  if (f && l) return `${f[0]}. ${l}`;
  const parts = fixText(full).trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0][0]}. ${parts[parts.length - 1]}` : (parts[0] || '');
}

const subMinOf = (p: any, kind: 'subIn' | 'subOut'): number | null => {
  const e = (p?.performance?.substitutionEvents || []).find((x: any) => x?.type === kind);
  return e && e.time != null ? Number(e.time) : null;
};

// Only when FotMob actually named a club. A 0 or a missing field is "this is a
// club fixture", not "this player has no club", and must not produce a crest URL
// that 404s behind every shirt on the pitch.
const clubIdOf = (p: any): string => {
  const id = p?.primaryTeamId;
  return id === 0 || id == null || id === '' ? '' : String(id);
};

function personFrom(p: any, goals: Record<string, number>, assists: Record<string, number>): FmbPerson {
  const id = String(p?.id ?? '');
  const rating = Number(p?.performance?.rating);
  return {
    id,
    num: String(p?.shirtNumber ?? ''),
    last: lastKey(p?.lastName || p?.name || ''),
    name: shortName(p?.firstName, p?.lastName, p?.name),
    full: fixText(p?.name || [p?.firstName, p?.lastName].filter(Boolean).join(' ')),
    photo: id ? `${FMB_IMG}/${id}.png` : '',
    country: fixText(p?.countryName || ''),
    flag: flagUrl(p?.countryCode || ''),
    clubId: clubIdOf(p),
    clubName: fixText(p?.primaryTeamName || ''),
    clubCrest: clubIdOf(p) ? `${FMB_TEAM}/${clubIdOf(p)}.png` : '',
    rating: isFinite(rating) && rating > 0 ? rating.toFixed(1) : '',
    goals: goals[id] || 0,
    assists: assists[id] || 0,
    subOnMin: subMinOf(p, 'subIn'),
    subOffMin: subMinOf(p, 'subOut'),
  };
}

// FotMob lays each team out attacking "down" in its own 0..1 box. The app draws
// the home side at the TOP of the pitch and the away side at the bottom, so the
// home box is used as-is and the away one is flipped on both axes.
// FotMob gives each side its own full-depth 0..1 box: 0 is that team's own goal
// line, 1 is the opposition's. <Pitch /> works in whole-pitch percentages, with
// the home team in the top half and the away team in the bottom.
//
// So the depth is halved, not just mirrored. Multiplying by 100 spread each side
// across the entire pitch — measured on finished fixtures, home came out at
// y 10..87 and away at y 13..90, i.e. both elevens drawn on top of each other
// over the whole field, which is exactly what the green pitch looked like. ESPN's
// own placement, for comparison, lands home at 6..44 and away at 56..94.
const HALF = 50;
const place = (v: any, isHome: boolean) => {
  const x = Number(v?.x), y = Number(v?.y);
  if (!isFinite(x) || !isFinite(y)) return { x: 50, y: isHome ? 25 : 75 };
  return isHome
    ? { x: Math.round(x * 100), y: Math.round(y * HALF) }
    : { x: Math.round(100 - x * 100), y: Math.round(100 - y * HALF) };
};

// Back out of place() to FotMob's own 0..1 depth, for the line label.
const ownDepth = (y: number, isHome: boolean) => (isHome ? y : 100 - y) / HALF;

// A coarse line label from pitch depth — enough for the player-page subtitle.
const posLabel = (yOwn: number) =>
  yOwn < 0.2 ? 'Goalkeeper' : yOwn < 0.45 ? 'Defender' : yOwn < 0.72 ? 'Midfielder' : 'Forward';

// FotMob's own pitch grid, recovered from `positionId`.
//
// Measured over 18 fixtures on 2026-08-02 by correlating positionId against the
// verticalLayout coordinates FotMob published next to it: the id is a slot
// address, not an opaque enum. Its last digit is the lateral column and the
// leading digits the row, and each maps onto a fixed ladder.
//
// A back four is 32/34/36/38 → x .13/.36/.64/.87, against the .13/.38/.63/.88
// FotMob itself drew; a back three is 33/35/37 → .22/.50/.78 against .22/.50/.78.
// Reproducing it is what puts a lineup FotMob laid out internally but did not
// publish coordinates for onto the right spots, rather than in shirt-number order.
//
// Row 1 is the keeper and is always central, so it does not take a column — 11
// measures at x .50, not the .11 its last digit would otherwise mean.
const SLOT_ROW_Y: Record<number, number> = { 1: 0.10, 2: 0.22, 3: 0.33, 4: 0.35, 5: 0.37, 6: 0.48, 7: 0.61, 8: 0.68, 9: 0.78, 10: 0.87, 11: 0.87 };
const SLOT_COL_X: Record<number, number> = { 1: 0.11, 2: 0.13, 3: 0.22, 4: 0.36, 5: 0.50, 6: 0.64, 7: 0.78, 8: 0.87, 9: 0.89 };

const slotXY = (id: any): { x: number; y: number } | null => {
  const n = parseInt(String(id ?? ''), 10);
  if (!isFinite(n) || n < 10) return null;
  const row = Math.floor(n / 10), col = n % 10;
  const y = SLOT_ROW_Y[row];
  if (y == null) return null;
  if (row === 1) return { x: 0.5, y };
  const x = SLOT_COL_X[col];
  return x == null ? null : { x, y };
};

// The four lines `usualPlayingPositionId` distinguishes (0 keeper, 1 defender,
// 2 midfielder, 3 forward), at the depth FotMob draws each of them — averaged
// over the same sample.
const LINE_Y = [0.10, 0.36, 0.59, 0.80];

// Same lateral spacing rule as placeXY() in data/espn.ts, in FotMob's 0..1 space:
// a wider line is given a wider span so the cells stay apart at phone widths.
const spanFor = (count: number) => (count >= 5 ? 0.82 : count === 4 ? 0.78 : count === 3 ? 0.66 : count === 2 ? 0.40 : 0);

// Last resort before the formation grid: put every player on the line their
// position id names, and spread each line evenly. Shirt number is the only
// ordering signal left, so a back four may read right-to-left — but the lines
// themselves are right, which is the difference between a readable lineup and
// eleven players in an arbitrary order.
function spreadByLine(lines: number[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = new Array(lines.length);
  for (let line = 0; line < LINE_Y.length; line++) {
    const idx = lines.map((l, i) => [l, i]).filter(([l]) => l === line).map(([, i]) => i);
    const span = spanFor(idx.length);
    idx.forEach((i, j) => {
      out[i] = {
        x: idx.length > 1 ? 0.5 - span / 2 + (span * j) / (idx.length - 1) : 0.5,
        y: LINE_Y[line],
      };
    });
  }
  return out;
}

function sideFrom(side: any, isHome: boolean, teamKey: string, goals: Record<string, number>, assists: Record<string, number>): FmbSide | null {
  if (!side) return null;
  // Capped at eleven for the same reason data/fs.ts caps its own: a side with
  // more starters than the pitch has slots leaves the overflow stacked on one
  // point, which reads as two lineups drawn over each other. The extras keep
  // their place among the substitutes.
  const allStarters: any[] = side.starters || [];
  const starters = allStarters.slice(0, 11);
  const overflow = allStarters.slice(11);

  // Where each starter stands, from the best signal this fixture actually carries.
  //
  // FotMob only publishes `verticalLayout` on the fixtures its editors laid out.
  // Everything else used to fall through to one hardcoded point per side, which
  // stacked eleven shirts on one spot and read as two lineups drawn over each
  // other — and the guard was `some`, so a *single* laid-out player was enough to
  // condemn the other ten to it. Measured over 38 sides on 2026-08-02: 30 fully
  // laid out, 8 with no coordinates at all *and* no formation string, which is
  // why the formation grid alone was not enough to rescue them. Those eight do
  // carry a position slot, so they are placed from that instead of given up on.
  //
  // Every step returns coordinates in FotMob's own 0..1 own-goal-up space and
  // goes through place(), which is what mirrors the away side onto the far half.
  const slots = starters.map((p: any) => slotXY(p?.positionId));
  const lines = starters.map((p: any) => Number(p?.usualPlayingPositionId));
  const distinct = (cs: { x: number; y: number }[]) =>
    new Set(cs.map((c) => `${c.x.toFixed(3)}|${c.y.toFixed(3)}`)).size === cs.length;

  let own: { x: number; y: number }[] | null = null;
  if (starters.every((p: any) => isFinite(Number(p?.verticalLayout?.x)) && isFinite(Number(p?.verticalLayout?.y)))) {
    own = starters.map((p: any) => p.verticalLayout);
  } else if (slots.every(Boolean) && distinct(slots as { x: number; y: number }[])) {
    own = slots as { x: number; y: number }[];
  } else if (lines.every((n) => isFinite(n) && n >= 0 && n < LINE_Y.length)) {
    own = spreadByLine(lines);
  }
  const coords = own
    ? own.map((c) => place(c, isHome))
    // Nothing positional at all: the formation string through the shared ESPN
    // geometry, which at least guarantees eleven distinct spots.
    : arrangeXI(
        starters,
        (p: any) => ({ pos: String(p?.role || p?.position || ''), place: Number(p?.shirtNumber) || 0 }),
        String(side.formation || ''),
        isHome
      ).reduce((m, s) => m.set(s.player, { x: Math.round(s.x), y: Math.round(s.y) }), new Map<any, { x: number; y: number }>());

  const xi: FmbSlot[] = starters.map((p: any, i: number) => {
    const base = personFrom(p, goals, assists);
    const c = (Array.isArray(coords) ? coords[i] : coords.get(p)) || { x: 50, y: isHome ? 40 : 60 };
    const numInt = parseInt(base.num, 10) || i + 1;
    // Read back off the placed depth rather than off verticalLayout, so a player
    // positioned by slot or by line still gets the right label instead of every
    // one of them reading "Midfielder".
    const pos = posLabel(ownDepth(c.y, isHome));
    return {
      ...base, x: c.x, y: c.y, numInt, pos,
      ratingBg: ratingBg(parseFloat(base.rating) || 0),
      nav: { type: 'player', name: base.name, teamId: teamKey, num: numInt, pos, pid: base.id ? `fmb:${base.id}` : '', photo: base.photo, country: base.country, flag: base.flag, rating: base.rating, goals: base.goals, assists: base.assists } as Nav,
      subOff: base.subOffMin != null, subMin: base.subOffMin,
    };
  });
  return {
    formation: String(side.formation || ''),
    xi,
    bench: [...overflow, ...(side.subs || [])].map((p: any) => personFrom(p, goals, assists)),
    coach: fixText(side.coach?.name || ''),
    coachId: side.coach?.id ? String(side.coach.id) : '',
    coachPhoto: side.coach?.id ? `${FMB_IMG}/${side.coach.id}.png` : '',
  };
}

const ymdCompact = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

// Find the FotMob fixture for a match already loaded from another provider. The
// day index carries every league at once, so the kickoff day plus its neighbours
// covers the timezone disagreement between sources.
export async function findMatch(homeName: string, awayName: string, kickoff: Date): Promise<number | null> {
  let bestId = 0, bestScore = 0;
  for (const off of [0, -1, 1]) {
    const day = new Date(kickoff);
    day.setDate(day.getDate() + off);
    let d: any;
    try {
      d = await fmbGet<any>(`/matches?date=${ymdCompact(day)}`, 6 * 60 * 60_000);
    } catch {
      continue;
    }
    for (const lg of d?.leagues || []) {
      for (const m of lg?.matches || []) {
        const h = m?.home?.longName || m?.home?.name || '';
        const a = m?.away?.longName || m?.away?.name || '';
        const s = pairScore(homeName, awayName, h, a, minutesApart(kickoff, m?.status?.utcTime));
        if (s > bestScore) { bestScore = s; bestId = Number(m.id) || 0; }
      }
    }
    if (bestId) return bestId; // a same-day hit wins over a neighbouring day
  }
  return bestId || null;
}

export async function fmbSupplement(
  homeName: string, awayName: string, kickoff: Date | null
): Promise<FmbSupplement | null> {
  if (!kickoff) return null;
  try {
    const id = await findMatch(homeName, awayName, kickoff);
    if (!id) return null;
    const d = await fmbGet<any>(`/matchDetails?matchId=${id}`, 20_000);
    const lu = d?.content?.lineup;

    // Goals and assists are only in the event feed, not on the player records.
    const goals: Record<string, number> = {};
    const assists: Record<string, number> = {};
    const assistAt: Record<string, string> = {};
    for (const e of d?.content?.matchFacts?.events?.events || []) {
      if (e?.type !== 'Goal') continue;
      const scorer = String(e.player?.id ?? e.playerId ?? '');
      if (scorer && !e.ownGoal) goals[scorer] = (goals[scorer] || 0) + 1;
      const aid = String(e.assistPlayerId ?? '');
      if (aid) assists[aid] = (assists[aid] || 0) + 1;
      // "assist by Antoine Semenyo" → the name alone, keyed like bzzAssists.
      const who = fixText(String(e.assistStr || '')).replace(/^assist by\s*/i, '').trim();
      if (who && e.time != null) assistAt[`${e.time}|${e.isHome ? 'h' : 'a'}`] = who;
    }

    const home = sideFrom(lu?.homeTeam, true, homeName, goals, assists);
    const away = sideFrom(lu?.awayTeam, false, awayName, goals, assists);
    if (!home && !away && !Object.keys(assistAt).length) return null;
    const kind = String(lu?.lineupType || '');
    // "83:47" -> 5027. Anything else (a word, an empty string at half time) means
    // there is no clock running to report.
    const lt = d?.header?.status?.liveTime || {};
    const mmss = /^(\d{1,3}):(\d{2})$/.exec(String(lt.long || '').trim());
    // `at` is when this reading was fetched, which is not the same as now: the
    // response behind it is cached for 20s, so stamping it with Date.now() on a
    // cache hit pairs stale seconds with a fresh timestamp and the clock jumps
    // backwards.
    const at = fmbFetchedAt(`/matchDetails?matchId=${id}`) || Date.now();
    const clock = mmss
      ? {
          seconds: Number(mmss[1]) * 60 + Number(mmss[2]),
          addedTime: Number(lt.addedTime) || 0,
          basePeriod: Number(lt.basePeriod) || 0,
          at,
        }
      : null;
    // `type` is "Goal" or "MissedPenalty", and penShootoutScore is the running
    // tally — which is what makes the sudden-death ending readable.
    const shootout: FmbPenalty[] = (d?.content?.matchFacts?.events?.penaltyShootoutEvents || [])
      .map((e: any): FmbPenalty => ({
        player: fixText(String(e?.nameStr || e?.player?.name || '')),
        isHome: !!e?.isHome,
        scored: String(e?.type || '') !== 'MissedPenalty',
        home: Number(e?.penShootoutScore?.[0]) || 0,
        away: Number(e?.penShootoutScore?.[1]) || 0,
      }))
      .filter((p: FmbPenalty) => p.player);

    const st = d?.content?.matchFacts?.infoBox?.Stadium || {};
    const venue = st?.name
      ? {
          name: fixText(String(st.name)),
          city: fixText(String(st.city || '')),
          capacity: Number(st.capacity) || 0,
          surface: fixText(String(st.surface || '')),
        }
      : null;

    // The fourth official's board: an "AddedTime" event per half, "+ 3 minutes
    // added" at 90. The one place FotMob publishes it — `liveTime.addedTime`
    // stays 0 (see `clock` above).
    const added = { first: null as number | null, second: null as number | null };
    for (const e of d?.content?.matchFacts?.events?.events || []) {
      if (e?.type !== 'AddedTime') continue;
      const n = Number(e.minutesAddedInput) || parseInt(String(e.minutesAddedStr || '').replace(/\D+/g, ''), 10) || 0;
      if (n <= 0) continue;
      if (Number(e.time) <= 45) added.first = n;
      else if (Number(e.time) <= 90) added.second = n;
    }

    // The goal posts sit 3.66 m either side of the pitch's centre line (y = 34)
    // and the bar is 2.44 m up; FotMob gives the crossing point in metres.
    const homeId = String(d?.general?.homeTeam?.id ?? '');
    const num = (v: any) => (v == null || !isFinite(Number(v)) ? null : Number(v));
    const goalShots: FmbGoalShot[] = (d?.content?.shotmap?.shots || [])
      .filter((s: any) => s?.eventType === 'Goal')
      .map((s: any): FmbGoalShot => {
        const gy = num(s.goalCrossedY), gz = num(s.goalCrossedZ);
        return {
          min: Number(s.min) || 0,
          minAdded: Number(s.minAdded) || 0,
          isHome: String(s.teamId) === homeId,
          player: fixText(String(s.fullName || s.playerName || '')),
          x: Number(s.x) || 0,
          y: Number(s.y) || 0,
          goalY: gy == null ? null : Math.min(1, Math.max(0, (gy - 30.34) / 7.32)),
          goalZ: gz == null ? null : Math.min(1, Math.max(0, gz / 2.44)),
          xg: num(s.expectedGoals),
          xgot: num(s.expectedGoalsOnTarget),
          shotType: String(s.shotType || ''),
          situation: String(s.situation || ''),
          insideBox: !!s.isFromInsideBox,
          ownGoal: !!s.isOwnGoal,
        };
      });

    // The whole shot map, every attempt, not just the ones that scored. FotMob's
    // `eventType` is one of Goal / AttemptSaved / Miss / Post / Blocked; it folds
    // to the five states a shot map is coloured by. An own goal is the shooter's
    // attempt on his own net — kept, marked, so it is not a phantom miss.
    const OUTCOME: Record<string, ShotOutcome> = {
      goal: 'goal', attemptsaved: 'saved', save: 'saved', miss: 'missed',
      post: 'post', woodwork: 'post', blocked: 'blocked', block: 'blocked',
    };
    const shots: FmbShot[] = (d?.content?.shotmap?.shots || [])
      .map((s: any): FmbShot | null => {
        const et = String(s?.eventType || '').toLowerCase().replace(/[^a-z]/g, '');
        const outcome = s?.isOwnGoal ? 'goal' : OUTCOME[et];
        if (!outcome) return null;
        return {
          min: Number(s.min) || 0,
          minAdded: Number(s.minAdded) || 0,
          isHome: String(s.teamId) === homeId,
          player: fixText(String(s.fullName || s.playerName || '')),
          x: Number(s.x) || 0,
          y: Number(s.y) || 0,
          xg: num(s.expectedGoals),
          xgot: num(s.expectedGoalsOnTarget),
          outcome,
          situation: String(s.situation || ''),
          insideBox: !!s.isFromInsideBox,
          ownGoal: !!s.isOwnGoal,
          onTarget: outcome === 'goal' || outcome === 'saved',
        };
      })
      .filter((s: FmbShot | null): s is FmbShot => s != null);

    const matchPlayers: FmbMatchPlayer[] = Object.values(d?.content?.playerStats || {}).map((ps: any): FmbMatchPlayer => {
      const groups = (ps?.stats || []).map((g: any) => ({
        title: fixText(String(g?.title || g?.key || '')),
        items: Object.entries(g?.stats || {})
          .map(([label, v]: [string, any]): FmbStatItem => {
            const st = v?.stat ?? v;
            return {
              label: fixText(label),
              value: st?.value == null || !isFinite(Number(st.value)) ? null : Number(st.value),
              total: st?.total == null || !isFinite(Number(st.total)) ? null : Number(st.total),
              kind: String(st?.type || ''),
            };
          })
          // The shot map flag and the rating (shown large) are not rows.
          .filter((it: FmbStatItem) => it.kind !== 'boolean' && !/rating/i.test(it.label) && it.value != null),
      })).filter((g: { items: FmbStatItem[] }) => g.items.length);
      const top = (ps?.stats || [])[0]?.stats || {};
      const ratingEntry = Object.entries(top).find(([k]) => /rating/i.test(k)) as [string, any] | undefined;
      const rv = Number(ratingEntry?.[1]?.stat?.value);
      return {
        id: String(ps?.id ?? ''),
        name: fixText(String(ps?.name || '')),
        isHome: String(ps?.teamId) === homeId,
        shirt: String(ps?.shirtNumber ?? ''),
        isGK: !!ps?.isGoalkeeper,
        rating: isFinite(rv) && rv > 0 ? rv : null,
        groups,
      };
    });

    return { home, away, assists: assistAt, predicted: !!kind && kind !== 'standard', clock, shootout, venue, added, goalShots, shots, matchPlayers };
  } catch {
    return null; // every consumer treats null as "nothing extra to show"
  }
}

export const ratingColor = (rating: string | number) => ratingBg(parseFloat(String(rating)) || 0);

// FotMob's own lineup, in the shapes <Pitch /> and the Bench card already take,
// for screens whose primary source has no lineup for the fixture.
export const asPitch = (side: FmbSide | null | undefined) =>
  (side?.xi || []).map((p) => ({
    x: p.x, y: p.y, num: p.numInt, name: p.name, pos: p.pos,
    rating: p.rating || '–', ratingBg: p.ratingBg, nav: p.nav,
    goals: p.goals, assists: p.assists, subOff: p.subOff, subMin: p.subMin,
    photo: p.photo, flag: p.flag, country: p.country,
    // The club he plays for — FotMob fills it on a national side's sheet only,
    // and the badge on his face shows that crest instead of his country's flag.
    clubCrest: p.clubCrest || undefined, clubName: p.clubName || undefined,
  }));
export const asBench = (side: FmbSide | null | undefined) =>
  (side?.bench || []).map((p) => ({
    id: '', num: p.num, name: p.name,
    subOn: p.subOnMin != null, subMin: p.subOnMin,
    flag: p.flag, country: p.country, photo: p.photo,
    clubCrest: p.clubCrest || undefined, clubName: p.clubName || undefined,
  }));

// day feed
//
// ESPN carries 37 competitions on a typical day; FotMob's day index carries 116
// (413 matches vs 144, measured 2026-08-01), and Flashscore 237. All three are
// merged in data/day.ts — this half supplies the lower divisions ESPN has never
// heard of, and data/fs.ts the regional tiers below those.

// The unsuffixed file, not `_small`. Measured 2026-08-02: `_small` is 150×150 and
// the plain one 192×192 for about a third more bytes (8 KB against 6 KB). The
// match header draws a 58pt crest, which is 174px on a 3× screen — above what the
// small file has, so it was being upscaled and looked soft.
// `_large` is 256×256; the bare id is 192×192 and `_xsmall` 35×35. The detail
// screen draws a crest at 70pt, which is 210 device pixels on a 3× phone, so the
// default was already being upscaled there. Same file otherwise — measured
// 2026-08-23, ~17 KB against ~12 KB.
// An id is required. A row whose club FotMob did not identify was still being
// handed `.../undefined_large.png`, which is a URL that looks like a badge to
// everything downstream: the merge in data/day.ts saw a logo and stopped
// filling one in from the other feeds, and data/crest.ts saw a non-Flashscore
// host and left it alone. The image then 404d and the row fell back to a
// monogram it could never climb out of. No id, no URL.
// `large` asks for the 256×256 file, which is not published for every club —
// see the fallback in data/crest.ts. The plain id is 192×192 and always there.
export const fmbTeamLogo = (id: number | string | null | undefined, large = true) =>
  (id || id === 0 ? `${FMB_TEAM}/${id}${large ? '_large' : ''}.png` : '');

// The competition badge, on the same CDN and keyed by FotMob's own league id.
// This is the only real league crest any of the three sources gives up cheaply,
// so it ends up on the ESPN and Flashscore sections too (data/day.ts).
export const fmbLeagueLogo = (id: number | string) =>
  (id || id === 0 ? `https://images.fotmob.com/image_resources/logo/leaguelogo/${id}.png` : '');

// The day feed's `id` is the *season stage*, not the competition: Major League
// Soccer is 913550 there and 130 everywhere else, and the badge bucket only knows
// the competition — leaguelogo/913550.png is a 403, leaguelogo/130.png is the
// crest. Measured 2026-08-02: 105 of 116 sections on the day feed carried a stage
// id, so almost every competition on the Home list was drawing a monogram with
// its real badge one field away. `primaryId` is the competition; `parentLeagueId`
// is the same value on the sections that have it, and the raw id is only right
// for the handful that never had a stage wrapper.
export const fmbLeagueBadgeId = (lg: any): number | string =>
  lg?.primaryId ?? lg?.parentLeagueId ?? lg?.id;

// FotMob labels a league by its FIFA-style country code. Spelling out the ones
// that actually appear keeps the section subtitle readable; anything unmapped
// falls back to the code itself rather than an empty line.
export const CCODE: Record<string, string> = {
  INT: 'International', ENG: 'England', ESP: 'Spain', ITA: 'Italy', GER: 'Germany', FRA: 'France',
  NED: 'Netherlands', POR: 'Portugal', BEL: 'Belgium', SCO: 'Scotland', TUR: 'Turkey', GRE: 'Greece',
  AUT: 'Austria', SUI: 'Switzerland', DEN: 'Denmark', NOR: 'Norway', SWE: 'Sweden', FIN: 'Finland',
  ISL: 'Iceland', IRL: 'Ireland', NIR: 'Northern Ireland', WAL: 'Wales', POL: 'Poland', CZE: 'Czechia',
  SVK: 'Slovakia', HUN: 'Hungary', ROU: 'Romania', BUL: 'Bulgaria', SRB: 'Serbia', CRO: 'Croatia',
  SVN: 'Slovenia', BIH: 'Bosnia', MKD: 'North Macedonia', ALB: 'Albania', UKR: 'Ukraine', RUS: 'Russia',
  BLR: 'Belarus', LTU: 'Lithuania', LVA: 'Latvia', EST: 'Estonia', CYP: 'Cyprus', ISR: 'Israel',
  USA: 'USA', CAN: 'Canada', MEX: 'Mexico', BRA: 'Brazil', ARG: 'Argentina', CHI: 'Chile',
  COL: 'Colombia', URU: 'Uruguay', PER: 'Peru', ECU: 'Ecuador', PAR: 'Paraguay', BOL: 'Bolivia',
  VEN: 'Venezuela', JPN: 'Japan', KOR: 'South Korea', CHN: 'China', IND: 'India', AUS: 'Australia',
  KSA: 'Saudi Arabia', UAE: 'UAE', QAT: 'Qatar', IRN: 'Iran', IRQ: 'Iraq', EGY: 'Egypt',
  MAR: 'Morocco', TUN: 'Tunisia', ALG: 'Algeria', RSA: 'South Africa', NGA: 'Nigeria', GHA: 'Ghana',
  // The rest of FotMob's codes. Kosovo is "KVX" there, and with no entry every
  // Kosovar club failed the country check that hands it to Flashscore — so all
  // of them opened FotMob's empty record (FC Prishtina: no squad, no fixtures,
  // no league) instead of a page with something on it.
  KVX: 'Kosovo', MNE: 'Montenegro', MDA: 'Moldova', GEO: 'Georgia', ARM: 'Armenia', AZE: 'Azerbaijan',
  KAZ: 'Kazakhstan', LUX: 'Luxembourg', MLT: 'Malta', AND: 'Andorra', FRO: 'Faroe Islands', GIB: 'Gibraltar',
  SMR: 'San Marino', LIE: 'Liechtenstein', UZB: 'Uzbekistan', KGZ: 'Kyrgyzstan', TJK: 'Tajikistan',
  TKM: 'Turkmenistan', CRC: 'Costa Rica', HON: 'Honduras', GUA: 'Guatemala', SLV: 'El Salvador',
  PAN: 'Panama', NCA: 'Nicaragua', JAM: 'Jamaica', TRI: 'Trinidad and Tobago', HAI: 'Haiti', CUB: 'Cuba',
  DOM: 'Dominican Republic', PUR: 'Puerto Rico', THA: 'Thailand', VIE: 'Vietnam', IDN: 'Indonesia',
  MAS: 'Malaysia', SIN: 'Singapore', PHI: 'Philippines', HKG: 'Hong Kong', TPE: 'Chinese Taipei',
  MYA: 'Myanmar', CAM: 'Cambodia', BAN: 'Bangladesh', NEP: 'Nepal', SRI: 'Sri Lanka', PAK: 'Pakistan',
  JOR: 'Jordan', LBN: 'Lebanon', SYR: 'Syria', KUW: 'Kuwait', BHR: 'Bahrain', OMA: 'Oman', YEM: 'Yemen',
  PLE: 'Palestine', NZL: 'New Zealand', CMR: 'Cameroon', CIV: 'Ivory Coast', SEN: 'Senegal', MLI: 'Mali',
  BFA: 'Burkina Faso', GUI: 'Guinea', BEN: 'Benin', TOG: 'Togo', NIG: 'Niger', KEN: 'Kenya', UGA: 'Uganda',
  TAN: 'Tanzania', RWA: 'Rwanda', ETH: 'Ethiopia', SUD: 'Sudan', LBY: 'Libya', ZAM: 'Zambia', ZIM: 'Zimbabwe',
  MOZ: 'Mozambique', ANG: 'Angola', COD: 'DR Congo', CGO: 'Congo', GAB: 'Gabon', BOT: 'Botswana',
  NAM: 'Namibia', MWI: 'Malawi', MAD: 'Madagascar', SWZ: 'Eswatini', LES: 'Lesotho', GAM: 'Gambia',
  SLE: 'Sierra Leone', LBR: 'Liberia', MTN: 'Mauritania', CPV: 'Cape Verde', EQG: 'Equatorial Guinea',
  BDI: 'Burundi', MRI: 'Mauritius', FIJ: 'Fiji', MNG: 'Mongolia',
};

// FotMob's live minute arrives wrapped in bidi marks ("16‎'‎"), which
// render as boxes on Android — keep the digits and the apostrophe, drop the rest.
const liveLabel = (s: any) => {
  const raw = String(s?.liveTime?.short || '').replace(/[^\d+]/g, '');
  // FotMob counts straight on through added time ("48'" in first-half stoppage)
  // and only says which period it is in `basePeriod`. Written the way ESPN and a
  // scoreboard write it — "45+3'" — so a FotMob row reads like every other one.
  // More than fifteen past is a stale period, not stoppage (see MAX_ADDED in
  // data/fs.ts), and is left as it came.
  const base = Number(s?.liveTime?.basePeriod) || 0;
  const min = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if ((base === 45 || base === 90) && min > base && min - base <= 15) return `${base}+${min - base}'`;
  if (raw) return `${raw}'`;
  // No digits means FotMob is publishing a word where the clock goes — "HT",
  // "Pen". Showing that beats a bare "LIVE" with nothing next to it, which is what
  // every clockless state used to render as.
  const txt = fixText(String(s?.liveTime?.short || '')).replace(/[^A-Za-z0-9+ ]/g, '').trim();
  return txt || 'LIVE';
};

// A match FotMob has stopped reporting a clock for because play stopped.
//
// `started`, `finished` and `cancelled` do not describe this: an abandoned fixture
// keeps `started: true`, `finished: false`, `cancelled: false` and even
// `ongoing: true` indefinitely, so those three fields alone report it as live for
// ever. Seen on Chattanooga Red Wolves v Spokane Velocity, abandoned at 17' on
// 2026-08-01 and still `ongoing` the next day — the row read "LIVE" with an empty
// clock, because there is no minute to show either.
//
// The only field that carries the state is liveTime's machine key, so that is what
// decides it. ESPN and Flashscore both call the same fixture off (STATUS_ABANDONED
// / AC=37), which is what this brings FotMob into line with.
// A stoppage comes in two kinds and they must not be treated alike:
//
//   interrupted / suspended / delayed — play is expected to resume. The fixture
//     belongs in the day's list with its score and no clock, and goes back to
//     being live by itself the moment FotMob drops the key again.
//   abandoned / cancelled / postponed — it is over. Final, like a full-time.
//
// Both stop the match counting as live, which is what keeps an abandoned fixture
// out of the LIVE tab and stops it advertising a minute it does not have.
const HALT_FINAL = /abandon|cancel|postpon|await/i;
const HALT_PAUSED = /interrupt|suspend|delay/i;

const haltOf = (st: any): { label: string; final: boolean } | null => {
  const key = String(st?.liveTime?.longKey || st?.liveTime?.shortKey || '');
  const final = HALT_FINAL.test(key);
  if (!final && !HALT_PAUSED.test(key)) return null;
  const short = fixText(String(st?.liveTime?.short || '')).replace(/[^A-Za-z0-9 ]/g, '').trim();
  return { label: short || (final ? 'ABN' : 'INT'), final };
};

const hhmmLocal = (utc: string) => {
  const d = new Date(utc);
  // An unparseable date is not 00:00 and it is certainly not "NaN:NaN", which is
  // what getHours() on an Invalid Date renders into the time column. A feed that
  // filed no kick-off gets an empty label, which every status helper downstream
  // (started/finished/notStarted in data/day.ts) already reads as "unknown".
  if (!isFinite(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// One FotMob fixture → the same row shape espnRow() produces, so MatchRow and
// the merge treat both sources identically. `nav` is `fmb:{matchId}`, which
// app/match/[id].tsx routes to the FotMob-backed detail screen.
// A shootout only names the result when it actually settled it.
//
// A pre-season friendly holds one whatever the score — Arsenal 2-3 Dortmund on
// 2026-08-09 was won by Dortmund inside ninety and then went to spot kicks
// anyway, and every provider files it with the shootout attached:
//
//   FotMob  reason.short "Pen", reason.long "Pen 5 - 4"   on a 2-3
//   ESPN    shortDetail carrying "PEN"                    on the same fixture
//
// Labelling that "PEN" tells the reader the tie was decided on penalties, which
// is the one thing that did not happen. It is only the result when the score it
// was played from was level; otherwise the ninety decided it and the label is FT.
const penDecided = (home: any, away: any): boolean => {
  const h = parseInt(String(home ?? ''), 10), a = parseInt(String(away ?? ''), 10);
  return isFinite(h) && isFinite(a) && h === a;
};

export function fmbRow(m: any) {
  const st = m?.status || {};
  const started = !!st.started, finished = !!st.finished, cancelled = !!st.cancelled;
  const halt = haltOf(st);
  const live = started && !finished && !cancelled && !halt;
  const ended = fixText(st.reason?.short) || 'FT';
  const label = cancelled ? (fixText(st.reason?.short) || 'CANC')
    : finished ? (/pen/i.test(ended) && !penDecided(m?.home?.score, m?.away?.score) ? 'FT' : ended)
    : halt ? halt.label
    : live ? liveLabel(st)
    : hhmmLocal(st.utcTime || '');
  const nm = (t: any) => fixText(t?.longName || t?.name || '');
  const sc = (t: any) => (started || finished ? String(t?.score ?? '–') : '–');
  const reds = (t: any) => Number(t?.redCards ?? t?.redCard ?? 0);
  // Nothing rather than a URL built from a missing id — see fmbTeamLogo().
  const badge = (t: any) => { const u = fmbTeamLogo(t?.id); return u ? { uri: u } : undefined; };
  return {
    nav: { type: 'match', id: `fmb:${m.id}` } as Nav,
    eventId: String(m.id), league: '',
    kickoff: String(st.utcTime || ''),
    timeLabel: label, live,
    homeName: nm(m.home), homeColor: colorFor(nm(m.home)), homeShort: mono(nm(m.home)), homeLogo: badge(m.home),
    awayName: nm(m.away), awayColor: colorFor(nm(m.away)), awayShort: mono(nm(m.away)), awayLogo: badge(m.away),
    homeScore: sc(m.home), awayScore: sc(m.away),
    homeRedCards: reds(m.home), awayRedCards: reds(m.away),
  };
}

// Every fixture FotMob has for a day, grouped by competition. Never rejects —
// the merge treats an empty result as "ESPN only".
export async function fmbDaySections(day: Date, ttl = 60_000): Promise<Sec[]> {
  try {
    const d = await fmbGet<any>(`/matches?date=${ymd(day)}`, ttl);
    const secs: Sec[] = [];
    for (const lg of d?.leagues || []) {
      const matches = (lg?.matches || []).map(fmbRow);
      if (!matches.length) continue;
      const name = fixText(lg.name || '');
      const code = String(lg.ccode || '').toUpperCase();
      secs.push({
        name, country: CCODE[code] || code, mono: mono(name), color: colorFor(name),
        logo: fmbLeagueLogo(fmbLeagueBadgeId(lg)) || undefined,
        // The section opens its competition. FotMob's own league id makes this
        // exact; the other two feeds have to resolve their competition by name,
        // and the merge prefers whichever nav is not "none" (fillSectionGaps in
        // data/day.ts), so a section carried by ESPN or Flashscore still gets
        // FotMob's id whenever the merge pairs them.
        nav: { type: 'competition', id: `fmb:${fmbLeagueBadgeId(lg)}` } as Nav,
        // FotMob-only competitions sort after everything ESPN ranked, then by
        // name — data/day.ts lifts a section to ESPN's rank when they merge.
        rank: 950,
        // FotMob's own word on how well it covers this competition. Its
        // internalRank is 0 for the leagues it only lists — the Albanian, Armenian
        // and Bosnian top flights, Greece's second tier — where a match has no
        // lineups, no stats and a handful of events, and above 0 for the ones it
        // covers properly. data/day.ts hands the former to Flashscore.
        low: !(Number(lg.internalRank) > 0),
        matches,
      } as Sec);
    }
    return secs;
  } catch {
    return [];
  }
}

// match detail
//
// FotMob carries a fixture ESPN has never heard of about 270 times a day, and
// those rows used to open a blank screen because nothing routed `fmb:` ids. This
// builds the same view model the ESPN detail screen renders, so one component
// serves both. The league table is the only block FotMob does not answer here —
// it lives behind a separate gzipped endpoint — so data/detail.ts borrows that
// one from ESPN.

const CCODE_INV: Record<string, string> = CCODE;

// Country name → flag, for the sources that name a nationality instead of coding
// it. Flashscore's lineup feed publishes `LQ` as plain text ("Argentina", "Ghana",
// "USA"), so its players had a country and no flag while FotMob's had both.
//
// The flag host answers for any three-letter IOC code, verified 2026-08-02 on
// codes outside the table below (hon, civ, crc all return 192px), so the map only
// has to name the country — it does not have to be a list the host knows about.
// CCODE covers the confederations' bigger nations; these are the football-playing
// countries beyond it that turn up in a day's lineups.
const EXTRA_CODES: Record<string, string> = {
  Honduras: 'hon', 'Costa Rica': 'crc', Panama: 'pan', Jamaica: 'jam', 'Ivory Coast': 'civ',
  "Cote d'Ivoire": 'civ', Senegal: 'sen', Cameroon: 'cmr', Mali: 'mli', Guinea: 'gui',
  'Burkina Faso': 'bfa', Zambia: 'zam', Angola: 'ang', Congo: 'cgo', 'DR Congo': 'cod',
  Uganda: 'uga', Kenya: 'ken', 'Cape Verde': 'cpv', Gabon: 'gab', Togo: 'tog', Benin: 'ben',
  Guatemala: 'gua', 'El Salvador': 'slv', Haiti: 'hai', 'Trinidad and Tobago': 'tri',
  'New Zealand': 'nzl', Georgia: 'geo', Armenia: 'arm', Azerbaijan: 'aze', Kazakhstan: 'kaz',
  Uzbekistan: 'uzb', Montenegro: 'mne', Kosovo: 'kos', Moldova: 'mda', Luxembourg: 'lux',
  Malta: 'mlt', Thailand: 'tha', Vietnam: 'vie', Indonesia: 'idn', Philippines: 'phi',
  Syria: 'syr', Jordan: 'jor', Lebanon: 'lbn', Kuwait: 'kuw', Bahrain: 'brn', Oman: 'oma',
  Libya: 'lby', Sudan: 'sdn', Zimbabwe: 'zim', Mozambique: 'moz', Tanzania: 'tan',
  Malawi: 'mwi', Malaysia: 'mas', Laos: 'lao', Chad: 'cha', Singapore: 'sgp',
  Myanmar: 'mya', Cambodia: 'cam', Nepal: 'nep', Bangladesh: 'ban', 'Sri Lanka': 'sri',
  // The other spellings national teams go by in the feeds.
  'Czech Republic': 'cze', 'Bosnia and Herzegovina': 'bih', 'Bosnia-Herzegovina': 'bih',
  'Korea Republic': 'kor', 'Republic of Korea': 'kor', 'North Korea': 'prk', 'Korea DPR': 'prk',
  'Türkiye': 'tur', Turkiye: 'tur', 'United States': 'usa', 'Republic of Ireland': 'irl',
  'IR Iran': 'irn', "Côte d'Ivoire": 'civ', 'Cabo Verde': 'cpv', 'United Arab Emirates': 'uae',
  'China PR': 'chn', 'Faroe Islands': 'fro', Gibraltar: 'gib', Andorra: 'and', 'San Marino': 'smr',
  Liechtenstein: 'lie', Curacao: 'cuw', 'Curaçao': 'cuw', Suriname: 'sur', 'Equatorial Guinea': 'eqg',
  'Guinea-Bissau': 'gnb', Mauritania: 'mtn', Madagascar: 'mad', Namibia: 'nam', Rwanda: 'rwa',
  Ethiopia: 'eth', 'Sierra Leone': 'sle', Liberia: 'lbr', Gambia: 'gam', Niger: 'nig',
  Botswana: 'bot', Comoros: 'com', Burundi: 'bdi', 'New Caledonia': 'ncl', Fiji: 'fij',
  Tajikistan: 'tjk', Kyrgyzstan: 'kgz', Turkmenistan: 'tkm', Palestine: 'ple', Yemen: 'yem',
  'Hong Kong': 'hkg', 'Chinese Taipei': 'tpe', 'Bosnia & Herzegovina': 'bih',
};

const NAME_TO_CODE: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [code, name] of Object.entries(CCODE)) out[name.toLowerCase()] = code.toLowerCase();
  for (const [name, code] of Object.entries(EXTRA_CODES)) out[name.toLowerCase()] = code;
  return out;
})();

/** Flag for a country named in plain text, or '' when it is not one we can code. */
export const flagForCountry = (name: string): string => {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return '';
  return flagUrl(NAME_TO_CODE[key] || (/^[a-z]{3}$/.test(key) ? key : ''));
};

// The squad markers a national side's name can carry in the feeds: "Germany W",
// "Germany Women", "Germany U21", "Spain U-19", "Brazil Olympic".
const SQUAD_SUFFIX = /\s+(w|women|u-?\d{2}|olympic|amateur)$/i;

/**
 * The flag of a national team, from its name alone — or '' for a club. Only an
 * exact country name counts, so "Barcelona" or "Inter" can never pick one up.
 */
export const nationalFlag = (teamName: string): string => {
  const key = String(teamName || '').trim().replace(SQUAD_SUFFIX, '').trim().toLowerCase();
  const code = key ? NAME_TO_CODE[key] : '';
  return code && code !== 'int' ? flagUrl(code) : '';
};

// FotMob names every stat in plain English already, so the groups pass straight
// through; only the percent suffix has to be re-attached for the bar maths.
function fmbStats(all: any): { groups: EspnStatGroup[]; possHome: number; possAway: number } {
  const groups: EspnStatGroup[] = [];
  let poss = 50;
  for (const g of all?.stats || []) {
    const rows = (g?.stats || []).map((s: any) => {
      const label = fixText(s?.title || '');
      const pair = s?.stats || [];
      if (!label || pair.length < 2 || pair[0] == null || pair[1] == null) return null;
      const num = (v: any) => {
        const n = parseFloat(String(v).replace('%', ''));
        return isNaN(n) ? 0 : n;
      };
      const hv = num(pair[0]), av = num(pair[1]);
      if (/possession/i.test(label) && hv) poss = Math.round(hv);
      const tot = hv + av;
      const hp = tot ? Math.round((hv / tot) * 100) : 50;
      return {
        label, homeVal: String(pair[0]), awayVal: String(pair[1]),
        homePct: Math.max(hp, 5), awayPct: Math.max(100 - hp, 5),
      };
    }).filter(Boolean) as EspnStatGroup['rows'];
    if (rows.length) groups.push({ title: fixText(g?.title || ''), rows });
  }
  // "Top stats" is a digest of the named groups underneath it.
  const named = groups.filter((g) => !/^top stats$/i.test(g.title));
  return { groups: named.length ? named : groups, possHome: poss, possAway: 100 - poss };
}

// "45+2" → 45.02, so stoppage time sorts after the minute it extends but ahead
// of the next one. Same scale data/fs.ts uses.
function minuteValue(raw: any): number {
  const [base, added] = String(raw ?? '').replace(/[^\d+]/g, '').split('+');
  const b = parseInt(base, 10);
  if (isNaN(b)) return -1;
  const a = parseInt(added || '0', 10);
  return b + (isNaN(a) ? 0 : a) / 100;
}

// Feed order is not chronological order. On a running match FotMob streams its
// events newest-first often enough that Key moments read backwards — from the
// 90th minute down. Sorting on the minute makes the timeline independent of
// however the feed happens to be arranged.
//
// The half-time marker carries no minute of its own, so it is anchored to the
// event it follows rather than being sorted with them: without that it would sort
// to the front and split the first half from nothing.
function ordered(events: any[]): any[] {
  const atOf = (e: any, i: number): number => {
    if (String(e?.type || '') === 'Half') {
      // The half markers carry no minute. HT belongs after everything in the
      // first half including its stoppage time, FT after everything full stop.
      return /HT/i.test(String(e?.halfStrShort || '')) ? 45.99 : 999;
    }
    const at = minuteValue(e?.timeStr ?? e?.time);
    return at >= 0 ? at : i / 1000;
  };
  return (events || [])
    .map((e, i) => ({ e, i, at: atOf(e, i) }))
    .sort((x, y) => x.at - y.at || x.i - y.i)
    .map((x) => x.e);
}

// The event feed publishes a running score on every entry, but it reads 0-0 on
// plenty of matches, so goals are counted here instead.
function fmbTimeline(
  events: any[], homeColor: string, awayColor: string, homeName: string, awayName: string
): { rows: TimelineRow[]; subs: { min: string; on: string; off: string; color: string; isHome: boolean }[] } {
  const rows: TimelineRow[] = [];
  const subs: { min: string; on: string; off: string; color: string; isHome: boolean }[] = [];
  let hg = 0, ag = 0;
  for (const e of ordered(events)) {
    const type = String(e?.type || '');
    if (type === 'Half') {
      if (/HT/i.test(String(e?.halfStrShort || ''))) rows.push({ kind: 'divider', label: 'Half time' });
      continue;
    }
    if (type === 'AddedTime') continue;
    const isHome = !!e?.isHome;
    const accent = isHome ? homeColor : awayColor;
    const side = isHome ? homeName : awayName;
    const minute = `${e?.timeStr ?? e?.time ?? ''}'`;
    // A referee decision reversed on review. FotMob files these as their own
    // event type with the verdict in plain English ("Goal disallowed", "Yellow
    // card cancelled") and a machine key naming the reason
    // ("var_goal_disallowed_offside"). They used to fall through unhandled, so a
    // chalked-off goal simply never appeared.
    if (type === 'VAR') {
      const v = e?.VAR;
      if (v?.pendingDecision) continue;
      const verdict = fixText(String(v?.decision?.value?.[0] || ''));
      const key = String(v?.decision?.key?.[0] || '');
      if (!verdict && !key) continue;
      const why = fixText(
        key.replace(/^var_/, '').replace(/_(removed|cancelled|canceled|awarded|disallowed|given)$/, '')
          .replace(/^(goal|penalty|yellow_card|red_card)_?/, '').replace(/_/g, ' ')
      ).trim();
      const label = verdict || 'VAR decision';
      rows.push({
        kind: 'event', isHome, minute, player: fixText(e?.nameStr || e?.player?.name || ''),
        detail: why ? `${label} · ${why}` : label, hasDetail: true,
        isGoal: false, eventType: 'goal-cancelled', scoreAfter: '', assist: null, accent, side,
      });
      continue;
    }
    if (type === 'Substitution') {
      const on = fixText(e?.swap?.[0]?.name || '');
      const off = fixText(e?.swap?.[1]?.name || '');
      if (!on) continue;
      subs.push({ min: String(e?.time ?? ''), on, off, color: accent, isHome });
      rows.push({
        kind: 'event', isHome, minute, player: on, detail: off ? 'for ' + off : undefined,
        hasDetail: !!off, isGoal: false, eventType: 'sub', scoreAfter: '', assist: null, accent, side,
      });
      continue;
    }
    if (type === 'Goal') {
      const own = !!e?.ownGoal;
      // `isHome` is the side the goal is *credited to*, own goals included —
      // checked against live fixtures: "Slovacko 1-0 Artis Brno, own goal by an
      // Artis player" arrives as isHome:true, newScore [1,0]. Flipping it here
      // (on the reasoning that an own goal counts for the other side) therefore
      // put the goal on the wrong team's total, which is what showed 2-0 turning
      // into 3-0 instead of 2-1.
      //
      // `newScore` is the feed's own running total and is preferred when it is
      // there, so the count cannot drift from it at all.
      const ns = Array.isArray(e?.newScore) ? e.newScore.map((n: any) => parseInt(n, 10)) : null;
      if (ns && ns.length === 2 && ns.every((n: number) => isFinite(n))) { hg = ns[0]; ag = ns[1]; }
      else if (isHome) hg++; else ag++;
      const assist = fixText(String(e?.assistStr || '').replace(/^assist by\s*/i, '').trim()) || null;
      const pen = !!e?.isPenaltyShootoutEvent || /penalty/i.test(String(e?.goalDescription || ''));
      rows.push({
        kind: 'event', isHome, minute, player: fixText(e?.nameStr || e?.player?.name || ''),
        detail: own ? 'Own goal' : pen ? 'Penalty' : assist ? 'Assist · ' + assist : undefined,
        hasDetail: !!(own || pen || assist), isGoal: true, eventType: 'goal',
        scoreAfter: `${hg}-${ag}`, assist: own || pen ? null : assist, accent, side,
      });
      continue;
    }
    if (type === 'Card') {
      const red = /red/i.test(String(e?.card || ''));
      rows.push({
        kind: 'event', isHome, minute, player: fixText(e?.nameStr || e?.player?.name || ''),
        hasDetail: false, isGoal: false, eventType: red ? 'red' : 'yellow',
        scoreAfter: '', assist: null, accent, side,
      });
    }
  }
  return { rows, subs };
}

// standings
//
// The last competition in the app with no league table. ESPN publishes standings
// for its own soccer catalogue only (~50 competitions) and Bzzoiro's name join
// answers for ~74, so everything else — the lower divisions and the regional
// tiers that are most of what FotMob and Flashscore contribute to the Home list —
// opened a match detail screen with no Table tab at all.
//
// FotMob does have one for all of them, just not on /matchDetails: that call
// returns only a pointer, `content.table.url`, to a file on a different host:
//
//   https://data.fotmob.com/tables.ext.{leagueId}.fot.gz
//
// It is served with Content-Encoding: gzip, so fetch decompresses it in the
// normal way and the `.gz` in the name means nothing to the caller. What comes
// back is not JSON but a small XML document, one <table> per group with a <t/>
// per club:
//
//   <table name="Bundesliga" ccode="GER" lid="54" l_relegation="2" l_cl="1,2,3,4">
//     <t name="Bayern München" id="9823" p="0" w="0" d="0" l="0" g="0" c="0" … />
//
// p/w/d/l are points/wins/draws/losses, g/c goals for and against, and the row
// order is the standing. A competition played in groups writes each of them as a
// <subt> inside one composite <table> (MLS's two conferences, a cup's first
// round), and the qualification bands are on the <subt> rather than on the
// wrapper — so both tags open a group and the wrapper of a composite, holding no
// <t/> of its own, simply produces none. Regex is enough for a document this
// shape and avoids pulling an XML parser into the bundle for one endpoint.
const FMB_TABLE = FMB_TABLE_BASE;

// Attribute → the colour and legend text the standings screen already renders.
// Everything is a list of positions except l_relegation, which is a count from
// the bottom ("2" on an 18-team Bundesliga is 17th and 18th, and the same file
// writes its play-off place as the explicit "16").
const FMB_ZONES: [string, string, string][] = [
  ['l_cl', '#1450C4', 'Champions League'],
  ['l_cl_qual', '#3D7EDB', 'Champions League qualifying'],
  ['l_uefa', '#E8871E', 'Europa League'],
  ['l_uefa_qual', '#E8871E', 'Europa League qualifying'],
  ['l_conf', '#12A594', 'Conference League'],
  ['l_conf_qual', '#12A594', 'Conference League qualifying'],
  ['l_champ_playoff', '#1F9D55', 'Play-offs'],
  ['l_promotion', '#1F9D55', 'Promotion'],
  ['l_promotion_playoff', '#7FB069', 'Promotion play-off'],
  ['l_relegation_playoff', '#F0932B', 'Relegation play-off'],
  ['l_relegation', '#E63946', 'Relegation'],
];

const attr = (s: string, key: string): string => {
  const m = new RegExp(`\\b${key}="([^"]*)"`).exec(s);
  return m ? m[1] : '';
};

// FotMob writes the few entities an XML attribute needs and nothing else.
const unxml = (s: string) => fixText(
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
);

type FmbGroup = { name: string; head: string; rows: { name: string; id: string; n: (k: string) => number }[] };

function parseTables(xml: string): FmbGroup[] {
  const out: FmbGroup[] = [];
  for (const block of xml.split(/<(?:table|subt)\b/).slice(1)) {
    const head = '<table ' + block.slice(0, block.indexOf('>') + 1);
    const rows = [...block.matchAll(/<t\s([^>]*?)\/>/g)].map((m) => {
      const a = m[1];
      return {
        name: unxml(attr(a, 'name')),
        id: attr(a, 'id'),
        n: (k: string) => { const v = parseInt(attr(a, k), 10); return isFinite(v) ? v : 0; },
      };
    }).filter((r) => r.name);
    if (rows.length) out.push({ name: unxml(attr(head, 'name')), head, rows });
  }
  return out;
}

function groupToRows(g: FmbGroup, ours: Set<string>): TableRowVM[] {
  // Positions carrying a qualification or relegation colour, resolved once for
  // the group so each row is a lookup rather than a re-parse.
  const zoneAt = new Map<number, { color: string; label: string }>();
  for (const [key, color, label] of FMB_ZONES) {
    const raw = attr(g.head, key);
    if (!raw) continue;
    // A single number on the two outright bands is a count, not a position:
    // l_relegation="3" is the bottom three, and l_promotion="2" the top two
    // (checked against the JSON legend for the same leagues). Reading
    // l_promotion as a position coloured only 2nd and left the leader bare in
    // every second division — Championship, LaLiga2, Liga Portugal 2. Every
    // other band's single number is a position (l_uefa="5", l_relegation_playoff="16").
    const count = !raw.includes(',') ? parseInt(raw, 10) || 0 : 0;
    const positions = key === 'l_relegation' && count
      ? Array.from({ length: count }, (_, i) => g.rows.length - i)
      : key === 'l_promotion' && count
        ? Array.from({ length: count }, (_, i) => i + 1)
        : raw.split(',').map((x) => parseInt(x, 10));
    // First writer wins, so the more specific band (a play-off place) keeps its
    // colour when a broader one names the same position.
    for (const p of positions) if (isFinite(p) && p > 0 && !zoneAt.has(p)) zoneAt.set(p, { color, label });
  }
  return g.rows.map((r, i) => {
    const pos = i + 1;
    const gd = r.n('g') - r.n('c');
    const z = zoneAt.get(pos);
    return {
      pos,
      name: r.name,
      color: colorFor(r.name),
      played: r.n('w') + r.n('d') + r.n('l'),
      w: r.n('w'),
      l: r.n('l'),
      gd: (gd > 0 ? '+' : '') + gd,
      pts: r.n('p'),
      zone: z?.color || 'transparent',
      zoneLabel: z?.label,
      form: [],
      highlight: ours.has(r.id),
      // A standings row knows the club's FotMob id, which is the one thing the
      // team page needs — so every row in every table is a way into it.
      nav: (r.id ? { type: 'team', id: `fmb:${r.id}` } : { type: 'none' }) as Nav,
      logo: r.id ? fmbTeamLogo(r.id) : undefined,
    } as TableRowVM;
  });
}

// One competition's table, addressed by FotMob's league id.
export async function tableByLeagueId(leagueId: string | number, teamIds: string[] = []): Promise<TableRowVM[]> {
  try {
    const res = await fetch(`${FMB_TABLE}.${leagueId}.fot.gz`);
    if (!res.ok) return [];
    const groups = parseTables(await res.text());
    if (!groups.length) return [];
    const ours = new Set(teamIds.map(String).filter(Boolean));
    // A competition played in groups (MLS conferences, a cup's first round) has
    // several tables in one file. The one that matters is the one holding this
    // fixture's clubs; with no ids to go on, the first is the only honest guess.
    const g = (ours.size && groups.find((x) => x.rows.some((r) => ours.has(r.id)))) || groups[0];
    return groupToRows(g, ours);
  } catch {
    return [];
  }
}

// The table for the competition a fixture is in, for a screen that holds no
// FotMob id for it. Most of the day is Flashscore's and reaches the detail screen
// as `fs:` — the cross-source fill resolves a FotMob id for a lot of it but not
// all — and this is worth far more than the name join: /matchDetails names the
// league outright, which is the difference between the Regionalliga this fixture
// is in and the four others spelled almost the same.
export async function fmbTableForFixture(
  homeName: string, awayName: string, kickoff: Date | null
): Promise<TableRowVM[]> {
  if (!kickoff || !isFinite(kickoff.getTime())) return [];
  try {
    const id = await findMatch(homeName, awayName, kickoff);
    return id ? await fmbTable(id) : [];
  } catch {
    return [];
  }
}

// The table for the competition a given fixture is in. /matchDetails already
// names the league id and both clubs, and it is the same call fmbSupplement makes
// for the lineups, so on the detail screen this is normally a cache hit.
export async function fmbTable(matchId: string | number): Promise<TableRowVM[]> {
  try {
    const d = await fmbGet<any>(`/matchDetails?matchId=${matchId}`, 20_000);
    const t = d?.content?.table;
    const id = t?.leagueId || t?.parentLeagueId;
    if (!id) return [];
    const teams = (t?.teams || []).map(String);
    const official = await officialTable(t?.parentLeagueId || t?.leagueId, t?.leagueId, teams);
    if (official.length) return official;
    return await tableByLeagueId(id, teams);
  } catch {
    return [];
  }
}

/**
 * The table with FotMob's own legend — the zone names and colours exactly as
 * FotMob shows them ("Promotion", "Promotion qualification", "Champions League
 * qualification", …), read off the league endpoint the competition page uses.
 *
 * The older .fot.gz feed (tableByLeagueId) only names a handful of zones through
 * attribute keys this file decodes into its own palette, and misses the rest; a
 * Nations League group came back as "Promotion" and "Promotion play-off" in
 * colours FotMob does not use. That feed stays as the fallback.
 *
 * `groupId` picks the group or conference out of a competition played in them;
 * failing that, whichever table holds this fixture's clubs.
 */
async function officialTable(leagueId: string | number | undefined, groupId: string | number | undefined, teamIds: string[]): Promise<TableRowVM[]> {
  if (!leagueId) return [];
  try {
    const d = await fmbGet<any>(`/leagues?id=${leagueId}`, 5 * 60_000);
    const ours = new Set(teamIds.filter(Boolean));
    const candidates: any[] = [];
    for (const tb of d?.table || []) {
      const data = tb?.data;
      if (!data) continue;
      if (Array.isArray(data.tables)) candidates.push(...data.tables);
      else candidates.push(data);
    }
    const rowsOf = (g: any): any[] => (Array.isArray(g?.table?.all) ? g.table.all : Array.isArray(g?.table) ? g.table : []);
    const g = candidates.find((x) => groupId != null && String(x?.leagueId) === String(groupId))
      || (ours.size ? candidates.find((x) => rowsOf(x).some((r: any) => ours.has(String(r?.id)))) : null)
      || (candidates.length === 1 ? candidates[0] : null);
    if (!g) return [];

    // FotMob's legend names each band by position, and by colour for a table
    // that gives one without positions.
    const byIndex = new Map<number, { title: string; color: string }>();
    const byColor = new Map<string, string>();
    for (const band of Array.isArray(g.legend) ? g.legend : []) {
      const title = fixText(String(band?.title || ''));
      const color = String(band?.color || '');
      if (!title) continue;
      if (color && !byColor.has(color.toLowerCase())) byColor.set(color.toLowerCase(), title);
      for (const i of band?.indices || []) byIndex.set(Number(i), { title, color });
    }

    return rowsOf(g).map((r: any, i: number): TableRowVM => {
      const pos = Number(r?.idx) || i + 1;
      const gd = Number(r?.goalConDiff) || 0;
      const band = byIndex.get(pos - 1);
      const qual = String(r?.qualColor || '');
      const zone = qual || band?.color || 'transparent';
      return {
        pos,
        name: fixText(String(r?.name || '')),
        color: colorFor(String(r?.name || '')),
        played: Number(r?.played) || 0,
        w: Number(r?.wins) || 0,
        l: Number(r?.losses) || 0,
        gd: (gd > 0 ? '+' : '') + gd,
        pts: Number(r?.pts) || 0,
        zone,
        zoneLabel: band?.title || (qual ? byColor.get(qual.toLowerCase()) : undefined),
        form: [],
        highlight: ours.has(String(r?.id)),
        nav: (r?.id ? { type: 'team', id: `fmb:${r.id}` } : { type: 'none' }) as Nav,
        logo: r?.id ? fmbTeamLogo(r.id) : undefined,
      } as TableRowVM;
    });
  } catch {
    return [];
  }
}

export type H2HMeeting = {
  id: string;
  /** Kick-off, ms. */
  at: number;
  comp: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
  /** From this fixture's home side's point of view. */
  result: 'W' | 'D' | 'L';
};

export type H2HView = { homeWins: number; draws: number; awayWins: number; meetings: H2HMeeting[] };

/**
 * Every past meeting of this fixture's two clubs, from FotMob's /matchDetails
 * (content.h2h) — newest first, finished matches only, with the tally counted
 * from this fixture's home side. The tally is worked out here rather than read
 * from FotMob's `summary`, so it always agrees with the list it sits above.
 * Null when FotMob has no record of them meeting.
 */
export async function fmbH2H(matchId: string | number): Promise<H2HView | null> {
  try {
    const d = await fmbGet<any>(`/matchDetails?matchId=${matchId}`, 20_000);
    const me = String(d?.general?.homeTeam?.id ?? '');
    const meetings: H2HMeeting[] = [];
    for (const m of d?.content?.h2h?.matches || []) {
      const st = m?.status || {};
      if (!st.finished || st.cancelled) continue;
      const [hs, as] = String(st.scoreStr || '').split('-').map((x: string) => parseInt(x, 10));
      if (!isFinite(hs) || !isFinite(as)) continue;
      const homeId = String(m?.home?.id ?? '');
      const mine = homeId === me ? hs : as;
      const theirs = homeId === me ? as : hs;
      const idFromUrl = /#(\d+)$/.exec(String(m?.matchUrl || ''))?.[1] || '';
      meetings.push({
        id: idFromUrl,
        at: Date.parse(String(st.utcTime || m?.time?.utcTime || '')) || 0,
        comp: fixText(String(m?.league?.name || '')),
        home: fixText(String(m?.home?.name || '')),
        away: fixText(String(m?.away?.name || '')),
        homeId,
        awayId: String(m?.away?.id ?? ''),
        homeScore: hs,
        awayScore: as,
        result: mine > theirs ? 'W' : mine < theirs ? 'L' : 'D',
      });
    }
    if (!meetings.length) return null;
    meetings.sort((a, b) => b.at - a.at);
    return {
      homeWins: meetings.filter((x) => x.result === 'W').length,
      draws: meetings.filter((x) => x.result === 'D').length,
      awayWins: meetings.filter((x) => x.result === 'L').length,
      meetings,
    };
  } catch {
    return null;
  }
}

// FotMob's own catalogue of competitions: 569 of them, each with the id the
// table and the badge are both keyed by. This is the list the name join below
// runs against — the day feed was the obvious place to look it up and the wrong
// one, because it only names the ~116 competitions playing today, so a fixture
// in a league with no other match on today found nothing. Cached for the session:
// the file is 86 KB and a league's id does not change.
type FmbLeague = { id: number; name: string; ccode: string };
let leagueList: FmbLeague[] | null = null;
let leagueListInflight: Promise<FmbLeague[]> | null = null;

async function fmbLeagues(): Promise<FmbLeague[]> {
  if (leagueList) return leagueList;
  if (leagueListInflight) return leagueListInflight;
  leagueListInflight = (async () => {
    try {
      const d = await fmbGet<any>('/allLeagues', 12 * 60 * 60_000);
      const out: FmbLeague[] = [];
      // Three shapes in one document — `popular` is a flat list, `international`
      // and `countries` are groups holding a `leagues` array — so this walks for
      // anything that looks like a competition rather than encoding the layout.
      const walk = (v: any) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== 'object') return;
        if (typeof v.id === 'number' && typeof v.name === 'string') {
          out.push({ id: v.id, name: fixText(v.name), ccode: String(v.ccode || '').toUpperCase() });
        }
        for (const k of Object.keys(v)) walk(v[k]);
      };
      walk(d);
      leagueList = out;
      return out;
    } catch {
      return [];
    } finally {
      leagueListInflight = null;
    }
  })();
  return leagueListInflight;
}

// Is this FotMob country code the country the rest of the app is naming? Either
// side can be the code or the spelled-out name depending on which provider the
// screen is being fed by, so both are compared: "ENG"/"England", "DEN"/"Denmark".
function sameCountry(ccode: string, country: string): boolean {
  if (!ccode || !country) return false;
  const c = country.trim().toLowerCase();
  if (ccode.toLowerCase() === c.slice(0, 3)) return true;
  const spelled = (CCODE[ccode] || '').toLowerCase();
  return !!spelled && (spelled === c || spelled.startsWith(c) || c.startsWith(spelled));
}

// Providers name a competition by prefixing its country: ESPN's "Danish
// Superliga" and "Mexican Liga BBVA MX" against FotMob's "Superligaen" and
// "Liga MX". The adjective is a word FotMob never has, and it is enough on its
// own to drive the name score to zero, so the first word is offered as a second
// reading of the name rather than being assumed either way.
const withoutLeadingWord = (s: string) => {
  const parts = s.trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(' ') : '';
};

// Does this table belong to the fixture that asked for it? A name join alone
// cannot tell "II Liga" from "I Liga" or one Regionalliga from the next, and it
// answered both with the same rows — which is what put another competition's
// standings on the Table tab. A league table the two clubs playing are not in is
// the wrong league, whatever it is called, and that is a test the join cannot
// argue with. 60 is the same floor the screen uses to pick its own rows out.
const holdsTeams = (rows: TableRowVM[], teams: { home: string; away: string }) =>
  rows.some((r) => matchScore(r.name, teams.home) >= 60) ||
  rows.some((r) => matchScore(r.name, teams.away) >= 60);

// Same table, for a fixture this app holds no FotMob id for — or one whose
// /matchDetails carried no table pointer, which is what a cup tie does.
export async function fmbTableByName(
  leagueName: string, country: string, teams?: { home: string; away: string }
): Promise<TableRowVM[]> {
  if (!leagueName) return [];
  const all = await fmbLeagues();
  if (!all.length) return [];

  // The country is a filter, not a tiebreaker. It was worth eight points against
  // a name score of a hundred, which is nowhere near enough: "Danish Superliga"
  // scores 0 against Denmark's own "Superligaen" and 51 against Colombia's
  // "Superliga", so the Table tab was confidently showing another country's
  // league — and, where that league's file 403s, no table at all. Whenever the
  // catalogue has anything from the right country, nothing else is a candidate.
  const local = country ? all.filter((l) => sameCountry(l.ccode, country)) : [];
  const pool = local.length ? local : all;
  const shorter = withoutLeadingWord(leagueName);

  // Inside one country a weaker name hit is still usually the right competition —
  // there are rarely more than a dozen to choose between, and the club test below
  // catches the ones it is not. Across the whole catalogue it is chance, and a
  // confidently wrong table is worse than no Table tab, so that path keeps the
  // floor bzzLeagueId uses.
  const floor = local.length ? 34 : 48;
  const ranked = pool
    .map((lg) => ({
      id: lg.id,
      score: Math.max(matchScore(lg.name, leagueName), shorter ? matchScore(lg.name, shorter) : 0),
    }))
    .filter((x) => x.score >= floor)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];

  // The best name is tried first and the runners-up after it, because the one
  // thing that actually decides this is whether the clubs are in the table —
  // "II Liga" scores just under "I Liga" against itself. Three is where it stops:
  // past that the names are no longer close enough for the club test to be
  // evidence rather than coincidence.
  for (const cand of ranked.slice(0, teams ? 3 : 1)) {
    const rows = await tableByLeagueId(cand.id);
    if (!rows.length) continue;
    if (!teams || holdsTeams(rows, teams)) {
      // The right table, found; its legend swapped for FotMob's official one,
      // by position. The group is picked out by the clubs this table holds.
      const ids = rows.map((r) => String((r.nav as any)?.id || '').replace(/^fmb:/, '')).filter(Boolean);
      const official = await officialTable(cand.id, undefined, ids);
      return official.length === rows.length && official.some((o) => o.zoneLabel)
        ? rows.map((r, i) => ({ ...r, zone: official[i].zone, zoneLabel: official[i].zoneLabel }))
        : rows;
    }
  }
  return [];
}

// A FotMob view carries the coaches its lineup already publishes, which the base
// view model has no field for — data/detail.ts reads them off the extension.
export type FmbMatchView = EspnMatchView & { coachHome?: string; coachAway?: string };

// Score + clock off the day list rather than /matchDetails: details is 280 KB per
// call, the day list is ~30 KB on the wire and covers every live match at once,
// so one poll serves the open match and the LIVE tab together (see data/pulse.ts).
export async function fmbPulse(id: string, day: Date, ttl = 1_000): Promise<{ score: string; minute: number | null; live: boolean; label: string } | null> {
  try {
    const d = await fmbGet<any>(`/matches?date=${ymdCompact(day)}`, ttl);
    for (const L of d?.leagues || []) {
      for (const m of L?.matches || []) {
        if (String(m?.id) !== String(id)) continue;
        const st = m?.status || {};
        const [h, a] = String(st.scoreStr || '').split('-');
        const min = parseInt(String(st.liveTime?.short || '').replace(/\D/g, ''), 10);
        const halt = haltOf(st);
        const live = !!st.started && !st.finished && !st.cancelled && !halt;
        return {
          score: `${(h || '').trim()}-${(a || '').trim()}`,
          minute: isNaN(min) ? null : min,
          // Carried for full-time detection on starred matches (data/notify.ts).
          live,
          label: st.finished
            ? (() => {
                const e = fixText(st.reason?.short) || 'FT';
                return /pen/i.test(e) && !penDecided((h || '').trim(), (a || '').trim()) ? 'FT' : e;
              })()
            : halt ? halt.label : live ? liveLabel(st) : '',
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function fmbMatchView(id: string, live = true): Promise<FmbMatchView> {
  const d = await fmbGet<any>(`/matchDetails?matchId=${id}`, live ? 4_000 : 5 * 60_000);
  const gen = d?.general || {};
  const teams: any[] = d?.header?.teams || [];
  const st = d?.header?.status || {};
  const homeT = teams[0] || {}, awayT = teams[1] || {};
  const homeName = fixText(homeT.name || gen?.homeTeam?.name || '');
  const awayName = fixText(awayT.name || gen?.awayTeam?.name || '');
  const homeColor = colorFor(homeName), awayColor = colorFor(awayName);

  const started = !!st.started, finished = !!st.finished, cancelled = !!st.cancelled;
  const halt = haltOf(st);
  const isLive = started && !finished && !cancelled && !halt;
  // A match called off for good reads as finished. One merely interrupted stays
  // 'in': the score is real and still on show, the clock is not, and it returns to
  // live on its own when play restarts.
  const state: 'pre' | 'in' | 'post' = finished || cancelled || halt?.final ? 'post'
    : isLive || halt ? 'in' : 'pre';
  const minute = isLive ? parseInt(String(st?.liveTime?.short || '').replace(/[^\d]/g, ''), 10) || null : null;
  const endedLabel = fixText(st.reason?.short) || 'FT';
  const statusLabel = cancelled ? (fixText(st.reason?.short) || 'CANC')
    : finished
      ? (/pen/i.test(endedLabel) && !penDecided(homeT?.score, awayT?.score) ? 'FT' : endedLabel)
    : halt ? halt.label
    : isLive ? liveLabel(st)
    : hhmmLocal(st.utcTime || '');

  const events: any[] = d?.content?.matchFacts?.events?.events || [];
  const tl = fmbTimeline(events, homeColor, awayColor, homeName, awayName);

  // Goals and assists per player, for the badges the pitch draws.
  const goals: Record<string, number> = {};
  const assists: Record<string, number> = {};
  for (const e of events) {
    if (e?.type !== 'Goal') continue;
    const scorer = String(e.player?.id ?? e.playerId ?? '');
    if (scorer && !e.ownGoal) goals[scorer] = (goals[scorer] || 0) + 1;
    const aid = String(e.assistPlayerId ?? '');
    if (aid) assists[aid] = (assists[aid] || 0) + 1;
  }
  const lu = d?.content?.lineup;
  const home = sideFrom(lu?.homeTeam, true, homeName, goals, assists);
  const away = sideFrom(lu?.awayTeam, false, awayName, goals, assists);

  const stats = fmbStats(d?.content?.stats?.Periods?.All);

  const box = d?.content?.matchFacts?.infoBox || {};
  const info: { label: string; value: string }[] = [];
  // Same guard as data/bzz.ts: an unparseable utcTime renders the literal
  // "Invalid Date" into the card rather than being left out of it.
  const utcAt = st.utcTime ? new Date(st.utcTime) : null;
  if (utcAt && isFinite(utcAt.getTime())) info.push({ label: 'Kick-off', value: kickoffText(utcAt) });
  if (box?.Stadium?.name) info.push({ label: 'Stadium', value: fixText(box.Stadium.name) });
  const city = [box?.Stadium?.city, box?.Stadium?.country].filter(Boolean).join(', ');
  if (city) info.push({ label: 'Location', value: fixText(city) });
  if (box?.Referee?.text) info.push({ label: 'Referee', value: fixText(box.Referee.text) });
  if (box?.Attendance) info.push({ label: 'Attendance', value: String(box.Attendance).replace(/\B(?=(\d{3})+(?!\d))/g, ',') });

  const scorers = (isHome: boolean) =>
    tl.rows.filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal && r.isHome === isHome)
      .map((r) => `${r.player} ${r.minute}`);

  const progress = state === 'post' ? 100 : state === 'pre' ? 0 : Math.min(100, Math.round(((minute || 0) / 90) * 100));
  const code = String(gen.countryCode || '').toUpperCase();

  return {
    // Whole minutes only from this feed, so there is no second hand to run -
    // zero keeps the competition's own label on screen rather than inventing a
    // seconds value. data/detail.ts borrows ESPN's clock when it has one.
    clock: 0,
    // Not published in this feed; data/detail.ts borrows ESPN's when it has them.
    shootoutHome: '',
    shootoutAway: '',
    winner: '',
    league: 'fmb',
    leagueName: fixText(gen.leagueName || ''),
    leagueCountry: CCODE_INV[code] || code,
    round: fixText(gen.leagueRoundName ? `Round ${gen.leagueRoundName}` : ''),
    live: isLive, statusLabel, state, progress, minute,
    kickoff: String(st.utcTime || ''),
    home: { name: homeName, short: mono(homeName), color: homeColor, logo: homeT.imageUrl || fmbTeamLogo(homeT.id), score: String(homeT.score ?? '0') },
    away: { name: awayName, short: mono(awayName), color: awayColor, logo: awayT.imageUrl || fmbTeamLogo(awayT.id), score: String(awayT.score ?? '0') },
    homeScorers: scorers(true), awayScorers: scorers(false),
    timeline: tl.rows, commentary: [],
    statGroups: stats.groups, possHome: stats.possHome, possAway: stats.possAway, hasStats: stats.groups.length > 0,
    formationHome: home?.formation || '', formationAway: away?.formation || '',
    homeLineup: asPitch(home) as any, awayLineup: asPitch(away) as any,
    benchHome: asBench(home) as any, benchAway: asBench(away) as any,
    // Neither FotMob nor Flashscore publishes an ESPN athlete id, so these stay
    // empty and the face lookup falls back to matching on the surname.
    substitutions: tl.subs.map((s) => ({ ...s, onId: '', offId: '' })),
    hasLineups: !!(home?.xi.length || away?.xi.length),
    info,
    // FotMob serves standings from a separate gzipped host; ESPN fills this in
    // (see data/detail.ts) rather than adding a second transport here.
    tableRows: [] as TableRowVM[], hasTable: false, tableNote: '', tableGroup: '',
    coachHome: home?.coach || '', coachAway: away?.coach || '',
  };
}

// The surname is the key, not the shirt number.
//
// Number-first was wrong and visibly so: providers disagree about squad numbers
// often (a loan signing keeps one club's number in one feed and another's in the
// next), and a number that matched the wrong player handed that player's face,
// rating and goal/assist badges to someone who never scored. A surname collision
// inside one squad is rare, and when it happens the number breaks the tie.
export function fmbFind(side: FmbSide | null | undefined, num: number | string, name: string): FmbPerson | undefined {
  if (!side) return undefined;
  const all = [...side.xi, ...side.bench];
  const n = String(num ?? '');
  const k = lastKey(name);
  const byName = k ? all.filter((p) => p.last === k) : [];
  if (byName.length === 1) return byName[0];
  // Two men in one squad with the same surname — "Silva", "Santos", the two
  // Júniors. The number breaks it where there is one; where there is not, this
  // falls through to the tests below rather than returning byName[0]. Picking
  // whichever of them the feed happened to list first is a coin toss, and a
  // wrong face is worse than none: the substitution card asks by name alone, so
  // that coin was being tossed on every ambiguous change.
  if (byName.length > 1) {
    const byNum = n ? byName.find((p) => p.num === n) : undefined;
    if (byNum) return byNum;
  }

  // A surname the two providers spell differently — "Guendouzi"/"Guendouszi",
  // "Mykolenko"/"Mikolenko". Accept a unique prefix match before giving up, which
  // is the difference between a missing face and a wrong one.
  if (k.length >= 4) {
    // Both sides of the prefix test need four letters of their own. Without the
    // length guard on `p.last`, a squad member whose surname did not parse at all
    // has an empty key, `k.startsWith('')` is true, and that player matched
    // every name asked for.
    const near = all.filter((p) => p.last.length >= 4
      && (p.last.startsWith(k.slice(0, 4)) || k.startsWith(p.last.slice(0, 4))));
    if (near.length === 1) return near[0];
    if (near.length > 1 && n) {
      const byNum = near.find((p) => p.num === n);
      if (byNum) return byNum;
    }
  }

  // The shirt number, but only inside the starting eleven and only when it is
  // unique there.
  //
  // Two sources naming the same eleven agree on the numbers long before they
  // agree on the spelling — which matters most in exactly the leagues where the
  // spelling diverges hardest. Flashscore publishes no ratings at all during a
  // live match (measured 2026-08-26: 0 of 11 on every live fixture), so a starter
  // whose surname did not join to FotMob's had no rating for the whole game.
  //
  // The reason this is safe where the old number fallback was not: that one
  // searched the bench too and fired for *any* failed name match, so it routinely
  // returned a different player. Restricted to the eleven and to a number nobody
  // else on it wears, the pairing is the one both providers already agree on.
  if (n) {
    const inXI = side.xi.filter((p) => p.num === n);
    if (inXI.length === 1) return inXI[0];
  }

  // Beyond that, the number alone is only trusted when there was genuinely no
  // name to go on. It used to fire whenever the *name did not match*, which is
  // not the same thing: two providers disagreeing about a surname would hand back
  // whoever happened to wear that shirt, stamping another player's face,
  // nationality and rating onto the row.
  if (k) return undefined;
  return n ? all.find((p) => p.num === n) : undefined;
}

// match events, for the alert watcher
//
// data/goals.ts already carries the score and the red-card counts, because every
// provider publishes those cheaply and the board can be written from any of them.
// What it cannot carry is who did it: a substitution has two names, a card has
// one, and neither is a number that can be diffed out of a scoreline.
//
// FotMob's matchDetails feed is the only one of the four with all of it in one
// place, and it is already the feed the match screen loads. Its event types,
// censused over a finished fixture on 2026-09-04: Goal, Substitution, Card, Half,
// PenaltyShootout. There is no VAR event — a decision that is overturned simply
// changes the score, which the board sees on its own.

export type FmbEvent =
  | { kind: 'goal'; key: string; minute: number; isHome: boolean; player: string; penalty: boolean; own: boolean }
  | { kind: 'card'; key: string; minute: number; isHome: boolean; player: string; red: boolean }
  | { kind: 'sub'; key: string; minute: number; isHome: boolean; on: string; off: string; injury: boolean };

/**
 * The events of one fixture, plus whether a real team sheet has been published
 * for it yet.
 *
 * `key` is stable across polls — the feed's own eventId where it has one, and
 * the shape of the event where it does not (substitutions carry no id). It is
 * what stops the same card being announced every twenty-five seconds.
 */
export async function fmbEvents(
  matchId: number,
  ttl = 20_000
): Promise<{ events: FmbEvent[]; lineupConfirmed: boolean; hasLineup: boolean } | null> {
  try {
    const d = await fmbGet<any>(`/matchDetails?matchId=${matchId}`, ttl);
    const raw: any[] = d?.content?.matchFacts?.events?.events || [];
    const events: FmbEvent[] = [];
    for (const e of raw) {
      const minute = Number(e?.time) || 0;
      const isHome = !!e?.isHome;
      const id = e?.eventId != null ? String(e.eventId) : '';
      if (e?.type === 'Goal' && !e?.isPenaltyShootoutEvent) {
        const player = fixText(String(e?.nameStr || e?.player?.name || ''));
        events.push({
          kind: 'goal',
          key: id || `g|${minute}|${isHome}|${player}`,
          minute, isHome, player,
          penalty: String(e?.goalDescriptionKey || '') === 'penalty',
          own: !!e?.ownGoal,
        });
      } else if (e?.type === 'Card') {
        const player = fixText(String(e?.nameStr || e?.player?.name || ''));
        events.push({
          kind: 'card',
          key: id || `c|${minute}|${isHome}|${player}`,
          minute, isHome, player,
          red: /red/i.test(String(e?.card || '')),
        });
      } else if (e?.type === 'Substitution') {
        // swap is [on, off] — the player coming on is first.
        const swap: any[] = Array.isArray(e?.swap) ? e.swap : [];
        const on = fixText(String(swap[0]?.name || ''));
        const off = fixText(String(swap[1]?.name || ''));
        if (!on && !off) continue;
        events.push({
          kind: 'sub',
          key: `s|${minute}|${isHome}|${on}|${off}`,
          minute, isHome, on, off,
          injury: !!e?.injuredPlayerOut,
        });
      }
    }
    const lu = d?.content?.lineup;
    const hasLineup = !!(lu?.homeTeam?.starters?.length && lu?.awayTeam?.starters?.length);
    // "predicted" is FotMob's own word for the last-starting-eleven guess. Any
    // other lineupType on a fixture that has one is a published sheet.
    const kind = String(lu?.lineupType || '');
    return { events, lineupConfirmed: hasLineup && !!kind && kind !== 'predicted', hasLineup };
  } catch {
    return null;
  }
}

// momentum
//
// FotMob is the only one of the four sources that publishes a momentum model,
// and it publishes it on the feed this screen already loads: content.momentum,
// a minute/value series signed home-positive over ±100. Where a fixture resolves
// here that is the graph; everything else falls back to the one reconstructed
// from ESPN's play feed. See data/momentum.ts.
export async function fmbMomentum(matchId: string | number, ttl = 20_000): Promise<MomentumSeries | null> {
  try {
    const d = await fmbGet<any>(`/matchDetails?matchId=${matchId}`, ttl);
    const series = momentumFromFotmob(d?.content?.momentum);
    return series.points.length ? series : null;
  } catch {
    return null;
  }
}
