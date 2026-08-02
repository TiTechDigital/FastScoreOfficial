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

import { fixText, mono, colorFor, ymd, arrangeXI, type Sec, type EspnMatchView, type EspnStatGroup } from './espn';
import { matchScore, pairScore, minutesApart } from './bzz';
import type { Nav } from './nav';
import type { TimelineRow, TableRowVM } from './logic';

const FMB = 'https://www.fotmob.com/api/data';
const FMB_IMG = 'https://images.fotmob.com/image_resources/playerimages';
const FMB_TEAM = 'https://images.fotmob.com/image_resources/logo/teamlogo';

type Entry = { at: number; data: any };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<any>>();

async function fmbGet<T = any>(path: string, ttl = 30 * 60_000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.data as T;
  if (inflight.has(path)) return inflight.get(path)!;
  const p = (async () => {
    const res = await fetch(FMB + path);
    if (!res.ok) throw new Error(`FMB ${res.status} ${path}`);
    const data = await res.json();
    cache.set(path, { at: Date.now(), data });
    inflight.delete(path);
    return data;
  })().catch((e) => { inflight.delete(path); throw e; });
  inflight.set(path, p);
  return p;
}

// FotMob reports FIFA-style country codes (NED, SUI, DEN). ESPN's own flag bucket
// takes the same codes but is missing a few (KVX, GRL 404), which left the odd
// bench row flagless; FotMob's national-team logo bucket resolved all 201 codes
// sampled, and serves the same square-canvas flag, so it is the primary now.
const FMB_FLAG = 'https://images.fotmob.com/image_resources/logo/teamlogo';
export const flagUrl = (code: string): string => {
  const c = String(code || '').toLowerCase();
  return /^[a-z]{3}$/.test(c) ? `${FMB_FLAG}/${c}.png` : '';
};

const ratingBg = (v: number) => (v >= 7.5 ? '#1F9D55' : v >= 6.5 ? '#3D7EDB' : v >= 6 ? '#8892A4' : '#E0483E');

export type FmbPerson = {
  num: string; last: string; name: string;
  photo: string; country: string; flag: string;
  rating: string; goals: number; assists: number;
  subOnMin: number | null; subOffMin: number | null;
};
// A placed starter, shaped for <Pitch /> so a fallback lineup renders unchanged.
export type FmbSlot = FmbPerson & {
  x: number; y: number; numInt: number; pos: string; ratingBg: string; nav: Nav;
  subOff: boolean; subMin: number | null;
};
export type FmbSide = { formation: string; xi: FmbSlot[]; bench: FmbPerson[]; coach: string };
export type FmbSupplement = {
  home: FmbSide | null; away: FmbSide | null;
  // "minute|h" / "minute|a" → assisting player, same key space as bzzAssists.
  assists: Record<string, string>;
};

// Surname key for the fallback join — accents and punctuation differ between
// providers ("Doucouré" vs "Doucoure"), shirt numbers do not. The combining-mark
// class is built from an escape string so no raw marks land in the source.
const COMBINING = new RegExp('[\\u0300-\\u036f]', 'g');
export const lastKey = (s: string) =>
  fixText(s).toLowerCase().normalize('NFD').replace(COMBINING, '')
    .replace(/[^a-z ]/g, ' ').trim().split(/\s+/).filter(Boolean).pop() || '';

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

function personFrom(p: any, goals: Record<string, number>, assists: Record<string, number>): FmbPerson {
  const id = String(p?.id ?? '');
  const rating = Number(p?.performance?.rating);
  return {
    num: String(p?.shirtNumber ?? ''),
    last: lastKey(p?.lastName || p?.name || ''),
    name: shortName(p?.firstName, p?.lastName, p?.name),
    photo: id ? `${FMB_IMG}/${id}.png` : '',
    country: fixText(p?.countryName || ''),
    flag: flagUrl(p?.countryCode || ''),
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
const place = (v: any, isHome: boolean) => {
  const x = Number(v?.x), y = Number(v?.y);
  if (!isFinite(x) || !isFinite(y)) return { x: 50, y: isHome ? 40 : 60 };
  return isHome
    ? { x: Math.round(x * 100), y: Math.round(y * 100) }
    : { x: Math.round(100 - x * 100), y: Math.round(100 - y * 100) };
};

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
    const pos = posLabel(isHome ? c.y / 100 : (100 - c.y) / 100);
    return {
      ...base, x: c.x, y: c.y, numInt, pos,
      ratingBg: ratingBg(parseFloat(base.rating) || 0),
      nav: { type: 'player', name: base.name, teamId: teamKey, num: numInt, pos } as Nav,
      subOff: base.subOffMin != null, subMin: base.subOffMin,
    };
  });
  return {
    formation: String(side.formation || ''),
    xi,
    bench: [...overflow, ...(side.subs || [])].map((p: any) => personFrom(p, goals, assists)),
    coach: fixText(side.coach?.name || ''),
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
    return { home, away, assists: assistAt };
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
  }));
export const asBench = (side: FmbSide | null | undefined) =>
  (side?.bench || []).map((p) => ({
    id: '', num: p.num, name: p.name,
    subOn: p.subOnMin != null, subMin: p.subOnMin,
    flag: p.flag, country: p.country, photo: p.photo,
  }));

// ---- day feed ----------------------------------------------------------------
//
// ESPN carries 37 competitions on a typical day; FotMob's day index carries 116
// (413 matches vs 144, measured 2026-08-01), and Flashscore 237. All three are
// merged in data/day.ts — this half supplies the lower divisions ESPN has never
// heard of, and data/fs.ts the regional tiers below those.

// The unsuffixed file, not `_small`. Measured 2026-08-02: `_small` is 150×150 and
// the plain one 192×192 for about a third more bytes (8 KB against 6 KB). The
// match header draws a 58pt crest, which is 174px on a 3× screen — above what the
// small file has, so it was being upscaled and looked soft.
export const fmbTeamLogo = (id: number | string) => `${FMB_TEAM}/${id}.png`;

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
const CCODE: Record<string, string> = {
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
};

// FotMob's live minute arrives wrapped in bidi marks ("16‎'‎"), which
// render as boxes on Android — keep the digits and the apostrophe, drop the rest.
const liveLabel = (s: any) => {
  const raw = String(s?.liveTime?.short || '').replace(/[^\d+]/g, '');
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
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// One FotMob fixture → the same row shape espnRow() produces, so MatchRow and
// the merge treat both sources identically. `nav` is `fmb:{matchId}`, which
// app/match/[id].tsx routes to the FotMob-backed detail screen.
export function fmbRow(m: any) {
  const st = m?.status || {};
  const started = !!st.started, finished = !!st.finished, cancelled = !!st.cancelled;
  const halt = haltOf(st);
  const live = started && !finished && !cancelled && !halt;
  const label = cancelled ? (fixText(st.reason?.short) || 'CANC')
    : finished ? (fixText(st.reason?.short) || 'FT')
    : halt ? halt.label
    : live ? liveLabel(st)
    : hhmmLocal(st.utcTime || '');
  const nm = (t: any) => fixText(t?.longName || t?.name || '');
  const sc = (t: any) => (started || finished ? String(t?.score ?? '–') : '–');
  const reds = (t: any) => Number(t?.redCards ?? t?.redCard ?? 0);
  return {
    nav: { type: 'match', id: `fmb:${m.id}` } as Nav,
    eventId: String(m.id), league: '',
    kickoff: String(st.utcTime || ''),
    timeLabel: label, live,
    homeName: nm(m.home), homeColor: colorFor(nm(m.home)), homeShort: mono(nm(m.home)), homeLogo: { uri: fmbTeamLogo(m.home?.id) },
    awayName: nm(m.away), awayColor: colorFor(nm(m.away)), awayShort: mono(nm(m.away)), awayLogo: { uri: fmbTeamLogo(m.away?.id) },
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
        nav: { type: 'none' } as Nav,
        // FotMob-only competitions sort after everything ESPN ranked, then by
        // name — data/day.ts lifts a section to ESPN's rank when they merge.
        rank: 950,
        matches,
      });
    }
    return secs;
  } catch {
    return [];
  }
}

// ---- match detail ------------------------------------------------------------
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

// ---- standings ---------------------------------------------------------------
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
const FMB_TABLE = 'https://data.fotmob.com/tables.ext';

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
    const positions = key === 'l_relegation' && !raw.includes(',')
      ? Array.from({ length: parseInt(raw, 10) || 0 }, (_, i) => g.rows.length - i)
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
      nav: { type: 'none' } as Nav,
      logo: r.id ? fmbTeamLogo(r.id) : undefined,
    } as TableRowVM;
  });
}

// One competition's table, addressed by FotMob's league id.
async function tableByLeagueId(leagueId: string | number, teamIds: string[] = []): Promise<TableRowVM[]> {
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
    return await tableByLeagueId(id, (t?.teams || []).map(String));
  } catch {
    return [];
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
    if (!teams || holdsTeams(rows, teams)) return rows;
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
          label: st.finished ? (fixText(st.reason?.short) || 'FT') : halt ? halt.label : live ? liveLabel(st) : '',
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function fmbMatchView(id: string, live = true): Promise<FmbMatchView> {
  const d = await fmbGet<any>(`/matchDetails?matchId=${id}`, live ? 10_000 : 5 * 60_000);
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
  const statusLabel = cancelled ? (fixText(st.reason?.short) || 'CANC')
    : finished ? (fixText(st.reason?.short) || 'FT')
    : halt ? halt.label
    : isLive ? (minute != null ? `${minute}'` : liveLabel(st))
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
  if (st.utcTime) info.push({ label: 'Kick-off', value: new Date(st.utcTime).toLocaleString() });
  if (box?.Stadium?.name) info.push({ label: 'Stadium', value: fixText(box.Stadium.name) });
  const city = [box?.Stadium?.city, box?.Stadium?.country].filter(Boolean).join(', ');
  if (city) info.push({ label: 'Location', value: fixText(city) });
  if (box?.Referee?.text) info.push({ label: 'Referee', value: fixText(box.Referee.text) });
  if (box?.Attendance) info.push({ label: 'Attendance', value: String(box.Attendance) });

  const scorers = (isHome: boolean) =>
    tl.rows.filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal && r.isHome === isHome)
      .map((r) => `${r.player} ${r.minute}`);

  const progress = state === 'post' ? 100 : state === 'pre' ? 0 : Math.min(100, Math.round(((minute || 0) / 90) * 100));
  const code = String(gen.countryCode || '').toUpperCase();

  return {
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
    substitutions: tl.subs,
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
  if (byName.length > 1) return (n && byName.find((p) => p.num === n)) || byName[0];
  // Nobody by that name — the number is all that is left, and it is only trusted
  // when there was no name to go on at all.
  return n ? all.find((p) => p.num === n) : undefined;
}
