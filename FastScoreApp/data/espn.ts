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

import { kickoffText } from './status';
import { ESPN_SITE_BASE, ESPN_V2_BASE } from './config';
import type { Nav } from './nav';
import { formatMinuteLabel, type TimelineRow, type TableRowVM } from './logic';
import { ESPN_LEAGUE_BY_ID, ESPN_LEAGUE_BY_SLUG, leagueIdFromUid, type EspnLeagueMeta } from './espnLeagues';
import type { FmbMatchPlayer, FmbStatItem } from './fmb';

// Through the proxy for the shared edge/KV cache (data/config.ts).
export const ESPN_SITE = ESPN_SITE_BASE;
export const ESPN_V2 = ESPN_V2_BASE;

// The hand-kept list of 33 league slugs that used to live here is gone: it was
// the reason most of a day's football never appeared. Every competition ESPN
// carries (220 of them) now comes from the generated map, and the day feed asks
// for all of them at once.

// client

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

// shared helpers

const GENERIC = '#5B7290';
const hex = (c?: string) => {
  if (!c) return GENERIC;
  const h = '#' + c.replace('#', '');
  if (!/^#[0-9a-f]{6}$/i.test(h)) return GENERIC;
  const l = h.toLowerCase();
  return l === '#ffffff' || l === '#000000' ? GENERIC : h;
};
// A club's colour: its first, or its second when the first is plain white or
// black — Leeds are yellow on a chart, Spurs are navy.
const kit = (team: any) => {
  const first = hex(team?.color);
  return first === GENERIC ? hex(team?.alternateColor) : first;
};
const playsInWhite = (team: any) => /^#?ffffff$/i.test(String(team?.color || ''));
// A three-letter code for a team, the way score apps abbreviate: one word gives
// its first three letters (England → ENG, Arsenal → ARS), two give the first
// letter and the next word's first two (Manchester United → MUN, Real Madrid →
// RMA), three or more give initials. Initials alone turned "England" into "E".
export const mono = (s: string) => {
  const words = (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/).filter((w) => w && !/^(fc|cf|sc|ac|afc|fk|sk|cd|ca|club|de|the)$/i.test(w));
  if (!words.length) return (s || '?').slice(0, 3).toUpperCase();
  const code = words.length === 1 ? words[0].slice(0, 3)
    : words.length === 2 ? words[0][0] + words[1].slice(0, 2)
    : words.slice(0, 3).map((w) => w[0]).join('');
  return code.toUpperCase();
};

export const ymd = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

const hhmm = (iso: string) => {
  const d = new Date(iso);
  // An unparseable date is not 00:00 and it is certainly not "NaN:NaN", which is
  // what getHours() on an Invalid Date renders into the time column. A feed that
  // filed no kick-off gets an empty label, which every status helper downstream
  // (started/finished/notStarted in data/day.ts) already reads as "unknown".
  if (!isFinite(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// scoreboard status → { live, label }. `displayClock` is the running match
// minute — this is what makes the LIVE list tick.
// A shootout only names the result when it actually settled it. A pre-season
// friendly holds one whatever the score — Arsenal 2-3 Dortmund, 2026-08-09, won
// by Dortmund inside ninety and then taken to spot kicks anyway — and labelling
// that "PEN" says the tie was decided on penalties, which is the one thing that
// did not happen. Level, and the shootout decided it; decisive, and it is FT.
const levelScore = (comp: any): boolean => {
  const cs: any[] = comp?.competitors || [];
  const h = parseInt(String(cs[0]?.score ?? ''), 10);
  const a = parseInt(String(cs[1]?.score ?? ''), 10);
  return isFinite(h) && isFinite(a) && h === a;
};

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
  if (state === 'post') {
    // "AET" and "PEN" are the result, not decoration: a 1-2 after extra time and
    // a 1-2 in ninety minutes are different matches. `completed` is true for both,
    // so collapsing everything completed to "FT" threw the distinction away.
    const short = String(ty.shortDetail || '').trim();
    if (/aet|pen|shootout/i.test(short) || /aet|pen|shootout/i.test(String(ty.name || ''))) {
      const pens = /pen|shootout/i.test(`${short} ${ty.name || ''}`);
      // AET stands whatever the score — a 3-2 after extra time is still a match
      // that went to extra time. Only the shootout has to have decided anything.
      if (!pens) return { live: false, label: 'AET', state };
      if (levelScore(comp)) return { live: false, label: 'PEN', state };
    }
    return { live: false, label: ty.completed ? 'FT' : (short || 'FT'), state };
  }
  return { live: false, label: hhmm(comp.date), state };
}

// Home rows / sections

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
  const tie = tieOutcome(comp, home, away, name(home), name(away), s.state);
  return {
    nav: { type: 'match', id: `espn:${league}:${ev.id}` } as Nav,
    eventId: String(ev.id), league,
    // Kick-off is what the FotMob merge pairs rows on (data/day.ts) — two
    // sources agree on the minute long before they agree on a club's name.
    kickoff: String(comp.date || ''),
    timeLabel: s.label, live: s.live,
    homeName: name(home), homeColor: kit(home?.team), homeShort: home?.team?.abbreviation || mono(name(home)), homeLogo: logo(home),
    awayName: name(away), awayColor: kit(away?.team), awayShort: away?.team?.abbreviation || mono(name(away)), awayLogo: logo(away),
    homeScore: score(home), awayScore: score(away),
    homeRedCards: reds(home), awayRedCards: reds(away),
    // A shootout is how the tie ended. Without it the row reads "PEN 0 - 0" and
    // says nothing about who went through.
    homeShootout: home?.shootoutScore != null ? String(home.shootoutScore) : '',
    awayShootout: away?.shootoutScore != null ? String(away.shootoutScore) : '',
    // Who went through, on a tie that has been decided. Empty on everything
    // else, which is the overwhelming majority of rows.
    advanced: tie.side,
    advanceNote: tie.note,
  };
}

// Which club went through, and how, once a two-legged tie is settled.
//
// A knockout round is two fixtures and the second one's scoreline does not
// decide it: "Lyon 1-2 Fenerbahce" is a result, not an outcome, and a list of
// results was the only thing this app showed for a qualifying round. ESPN's
// scoreboard publishes the aggregate on each competitor, a shootout score when
// it went that far, and a note that reads "2nd Leg - Fenerbahce win 3-2 on
// aggregate" — measured 2026-08-29 over the Champions League and Europa League
// play-off rounds, every decided tie carried one.
//
// The note is what gates this. An aggregate on its own also appears on a first
// leg, where it equals the score and nobody has gone through yet; the note is
// only written when the tie is over. Nothing is inferred: no note, no marker.
const TIE_NOTE = /\b(aggregate|penalties|away goals)\b/i;

function tieOutcome(
  comp: any,
  home: any,
  away: any,
  homeName: string,
  awayName: string,
  state: string
): { side: '' | 'home' | 'away'; note: string } {
  const none = { side: '' as const, note: '' };
  // Only a finished match can have finished a tie.
  if (state !== 'post') return none;
  const notes: any[] = Array.isArray(comp?.notes) ? comp.notes : [];
  const text = fixText(String(notes.find((n) => TIE_NOTE.test(String(n?.text || '')))?.text || ''));
  if (!text) return none;
  const side = home?.winner ? 'home' : away?.winner ? 'away' : '';
  if (!side) return none;
  const winner = side === 'home' ? home : away;
  const loser = side === 'home' ? away : home;
  const win = side === 'home' ? homeName : awayName;
  // The note's own wording is ESPN's and includes the leg ("2nd Leg - …"), which
  // is noise on a row that already shows the fixture. The figures are rebuilt
  // from the fields instead, and only the *manner* is read off the note.
  const pens = /penalties/i.test(text);
  const agg = [winner?.aggregateScore, loser?.aggregateScore];
  const sh = [winner?.shootoutScore, loser?.shootoutScore];
  if (pens && sh[0] != null && sh[1] != null) {
    const level = agg[0] != null && agg[1] != null ? `${agg[0]}-${agg[1]} on aggregate, ` : '';
    return { side, note: `${win} through ${level}${sh[0]}-${sh[1]} on penalties` };
  }
  if (agg[0] != null && agg[1] != null) {
    const how = /away goals/i.test(text) ? ' on away goals' : ' on aggregate';
    return { side, note: `${win} through ${agg[0]}-${agg[1]}${how}` };
  }
  // A decided tie whose figures ESPN did not publish still says who went
  // through, which is the part that matters.
  return { side, note: `${win} through` };
}

// `logo` is the competition's real badge, when any of the three sources has one.
// Only FotMob publishes one cheaply — ESPN's day-wide scoreboard carries no
// league logos at all and its per-league ids are a different numbering from the
// one its CDN files are named after — so an ESPN or Flashscore section gets its
// badge from FotMob when the merge pairs them (fillSectionGaps in data/day.ts),
// and falls back to the coloured monogram when nobody has one.
// The big competitions' badges by FotMob league id. Asked for outright because
// FotMob publishes a dark-background version of each, and the badge these
// sections otherwise inherit (Flashscore's) has none: the Premier League's is
// dark purple, invisible on a dark page.
const FMB_BADGE: Record<string, number> = {
  'eng.1': 47, 'eng.2': 48, 'esp.1': 87, 'ger.1': 54, 'ita.1': 55, 'fra.1': 53,
  'ned.1': 57, 'por.1': 61, 'uefa.champions': 42, 'uefa.europa': 73,
};
const fmbBadge = (id: number) => `https://images.fotmob.com/image_resources/logo/leaguelogo/${id}.png`;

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
/**
 * The division of a tiered competition a fixture belongs to, as a word.
 *
 * ESPN files the group on the fixture — `competitions[0].group.name` is "Group
 * A2", "Group B3", "Group D1" — and the letter in front of the number is the
 * division. It is the only place the division appears: the competition is one
 * ESPN league ("UEFA Nations League", id 2395) covering all four of them, so a
 * single section mixed teams four tiers apart. Flashscore publishes them as four
 * separate sections ("UEFA Nations League - League A"), which is what this
 * reproduces.
 *
 * Deliberately narrow: only a group named with one letter and then digits. A
 * competition whose groups are plain "Group A", "Group B" is a group stage, not a
 * set of divisions, and splitting that would break every group-stage cup there
 * is.
 */
const divisionOf = (comp: any): string => {
  const m = /^group\s+([a-z])\d+$/i.exec(String(comp?.group?.name || '').trim());
  return m ? `League ${m[1].toUpperCase()}` : '';
};

function sectionsFrom(events: any[], filter?: (ev: any) => boolean): Sec[] {
  const groups = new Map<string, {
    meta: EspnLeagueMeta | undefined; id: string; division: string; events: any[];
  }>();
  for (const e of events) {
    if (filter && !filter(e)) continue;
    const id = leagueIdFromUid(e?.uid);
    const meta = ESPN_LEAGUE_BY_ID.get(id);
    const division = divisionOf(e?.competitions?.[0]);
    // The division is part of the section's identity, so each one gets its own
    // header, its own rank position and its own link.
    const key = (meta?.slug || 'id:' + id) + (division ? `#${division}` : '');
    const g = groups.get(key) || { meta, id, division, events: [] };
    g.events.push(e);
    groups.set(key, g);
  }
  const secs = [...groups.entries()].map(([key, g]) => {
    const base = g.meta?.name || `League ${g.id || '?'}`;
    // Flashscore's own wording, because it reads correctly out loud and keeps the
    // competition's name in front where the eye looks for it.
    const name = g.division ? `${base} - ${g.division}` : base;
    return {
      name, country: g.meta?.country || '', mono: mono(base), color: colorFor(key),
      logo: FMB_BADGE[g.meta?.slug || ''] ? fmbBadge(FMB_BADGE[g.meta?.slug || '']) : undefined,
      // Named, not identified: ESPN's league ids are its own and the competition
      // page is keyed on FotMob's, so the nav carries the name and the country
      // and data/league.ts resolves it once. The country is part of it because
      // half the divisions on earth are called "Premier League".
      //
      // A division is appended after a `#`, which the competition screen reads to
      // open on that division. The competition name itself stays clean so the
      // lookup is unaffected.
      nav: {
        type: 'competition',
        id: `name:${base}${g.meta?.country ? `@${g.meta.country}` : ''}${g.division ? `#${g.division}` : ''}`,
      } as Nav,
      rank: g.meta?.rank ?? 999,
      matches: g.events.map((e) => espnRow(e, g.meta?.slug || key)),
    };
  });
  // Big leagues first (the generated `rank`), then everything else by name, so a
  // 380-match Saturday still opens on the competitions people came for. Divisions
  // of one competition share a rank and sort A, B, C, D by name.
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

// Match detail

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
  /** The unabbreviated name, for looking him up elsewhere. */
  full?: string;
  id: string; num: string; name: string; subOn: boolean; subMin: number | null;
  /** The provider's own player id ("fs:/player/.../"), when it publishes one. */
  pid?: string;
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
export type EspnCommentary = {
  minute: string; text: string; isGoal: boolean;
  /**
   * The Opta play behind the line, where there is one: `play.type.type` verbatim
   * ("shot-on-target", "corner-awarded", "foul", …), the side it is filed
   * against, and the minute as a number.
   *
   * The commentary itself only ever needed the sentence. These three carry the
   * match's pressure — a hundred-odd attributed, timed incidents, which is the
   * one thing on this screen a momentum graph can be built out of when FotMob
   * has not published one of its own. See data/momentum.ts.
   */
  kind?: string;
  side?: 'home' | 'away' | '';
  min?: number;
};

export type EspnMatchView = {
  /** Each player's numbers for this match, where the feed files them. */
  playerStats?: FmbMatchPlayer[];
  league: string; leagueName: string; leagueCountry: string; round: string;
  live: boolean; statusLabel: string; state: string; progress: number; minute: number | null;
  /**
   * Seconds played, as ESPN reports them. `minute` is this rounded, which is all
   * a list row needs; the match screen counts on from here so its clock runs in
   * seconds between polls rather than jumping a minute at a time.
   *
   * Zero when the fixture is not running, and frozen by ESPN at half time.
   */
  clock: number;
  kickoff: string; // ISO — used to join against other providers
  home: { name: string; short: string; color: string; logo?: string; score: string; form?: string; white?: boolean };
  away: { name: string; short: string; color: string; logo?: string; score: string; form?: string; white?: boolean };
  homeScorers: string[]; awayScorers: string[];
  timeline: TimelineRow[];
  commentary: EspnCommentary[];
  statGroups: EspnStatGroup[]; possHome: number; possAway: number; hasStats: boolean;
  formationHome: string; formationAway: string;
  homeLineup: EspnPlayer[]; awayLineup: EspnPlayer[];
  benchHome: EspnBenchPlayer[];
  benchAway: EspnBenchPlayer[];
  /**
   * `onId`/`offId` are ESPN's own athlete ids, and they are the same ids the XI
   * and bench rows are built with (EspnPlayer.id). Without them the match screen
   * had only the two names a substitution publishes, and had to guess its way
   * back to the row by surname — which misses a spelling difference and refuses
   * outright when two players in one squad share a surname. Empty for a
   * substitution ESPN filed without an athlete.
   */
  substitutions: { min: string; on: string; off: string; onId: string; offId: string; color: string; isHome: boolean }[];
  hasLineups: boolean;
  info: { label: string; value: string }[];
  tableRows: TableRowVM[]; hasTable: boolean; tableNote: string; tableGroup: string;
  /** Set only for a two-legged tie. See tieFrom(). */
  tie?: EspnTie;
  /** Every kick of the shootout, in the order taken, when ESPN lists them. */
  shootoutKicks?: { player: string; isHome: boolean; scored: boolean; home: number; away: number }[];
  /** Shootout score, when the tie was settled on penalties. */
  shootoutHome: string;
  shootoutAway: string;
  /** Which side won this match, once it is over. */
  winner: 'home' | 'away' | '';
};

// A knockout tie played over two matches.
//
// A second leg is unreadable without the first: 1-0 means one thing after a 3-0
// away win and the opposite after a 3-0 defeat. ESPN publishes all of it —
// `notes` carries the leg's own name, `series` the leg number and the running
// aggregate, and `seasonseries` the head-to-head that contains the first leg's
// scoreline.
export type EspnTie = {
  leg: number;
  legs: number;
  /** "1st Leg" / "2nd Leg", as the competition itself words it. */
  label: string;
  /** Aggregate so far, from this fixture's home and away sides. */
  aggHome: number | null;
  aggAway: number | null;
  /** The earlier leg's score, stated from this fixture's home/away sides. */
  firstHome: string;
  firstAway: string;
  /**
   * Which side goes through, which is not always which side won tonight — the
   * whole reason this is worth showing. ESPN marks it on the series, separately
   * from the match result.
   */
  advancing: 'home' | 'away' | '';
  /** The competition's own sentence, e.g. "Slovan Bratislava win 3-2 on aggregate". */
  outcome: string;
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

// lineup placement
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
// The unabbreviated name, for the player screen's lookup. `shortName` above is
// "B. Saka", which is what fits a lineup card and what no directory can find.
const fullName = (a: any) => fixText(a?.fullName || a?.displayName || '');
// keyEvents carry only { id, displayName } while rosters carry shortName/fullName,
// so athlete id is the only reliable key to join the two on.
const athId = (a: any) => String(a?.id ?? '');
// keyEvents only give the full name ("Saevar Atli Magnússon"), which is far too
// wide for a half-width timeline chip. Compress to the roster's own style
// ("S. Magnússon") so both views read the same and the text actually fits.
function abbrev(full: string): string {
  const parts = (full || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return full || '';
  // The small words belong to the surname: "M. De Cuyper", not "M. Cuyper".
  let from = parts.length - 1;
  while (from > 1 && PARTICLE.test(parts[from - 1])) from--;
  return `${parts[0][0]}. ${parts.slice(from).join(' ')}`;
}
const PARTICLE = /^(van|von|der|den|de|del|della|da|di|do|dos|das|du|le|la|el|al|ben|bin|ter|ten|st\.?)$/i;
const eventName = (a: any) => fixText(a?.shortName || '') || abbrev(fixText(a?.displayName || ''));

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
        // The minute as published: 3928 seconds is the 66th, which rounding made 65.
        min: parseInt(String(e.clock?.displayValue || ''), 10) || Math.floor((e.clock?.value || 0) / 60) + 1,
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

// The shootout, kick by kick. ESPN's timeline stops at "Penalty Shootout begins",
// but the summary carries a `shootout` list per team — every taker and whether
// it went in. It is the only record for most ties: FotMob, which the screen asks
// first, files kicks only for the bigger competitions (none for any of the seven
// EFL Trophy shootouts on 2026-10-06). The kick ids run in the order the kicks
// were taken, across both teams, so they give the true order — which side went
// first included.
function shootoutKicksFrom(sum: any, homeTeamId: string, homeName: string) {
  const teams: any[] = Array.isArray(sum?.shootout) ? sum.shootout : [];
  const kicks: { id: number; n: number; player: string; isHome: boolean; scored: boolean }[] = [];
  for (const tm of teams) {
    const isHome = String(tm?.id || '') === homeTeamId || (!!homeName && fixText(String(tm?.team || '')) === homeName);
    for (const sh of tm?.shots || []) {
      const player = fixText(String(sh?.player || ''));
      if (!player) continue;
      kicks.push({ id: Number(sh?.id) || 0, n: Number(sh?.shotNumber) || 0, player, isHome, scored: !!sh?.didScore });
    }
  }
  kicks.sort((a, b) => (a.id && b.id ? a.id - b.id : a.n - b.n || Number(b.isHome) - Number(a.isHome)));
  let h = 0, a = 0;
  return kicks.map((k) => {
    if (k.scored) { if (k.isHome) h++; else a++; }
    return { player: k.player, isHome: k.isHome, scored: k.scored, home: h, away: a };
  });
}

// The break that comes before each period, by ESPN's period number.
const PERIOD_BREAK: Record<number, string> = {
  2: 'Half time',
  3: 'Full time  ·  Extra time',
  4: 'Extra time  ·  half time',
  5: 'Penalty shootout',
};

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
  // Which break precedes each period.
  let marked = 1;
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
    // ESPN numbers the periods 1-2 for the halves, 3-4 for extra time and 5 for
    // the shootout. Only half time was ever marked, so extra-time goals ran on
    // from the second half as though the match had never stopped, and a shootout
    // appeared as a run of ordinary events.
    while (marked < period) {
      marked++;
      const label = PERIOD_BREAK[marked];
      if (label) rows.push({ kind: 'divider', label });
    }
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
    const nat = nations[id];
    return {
      id,
      x, y, num: parseInt(r.jersey, 10) || i + 1, name,
      pos: r.position?.displayName || r.position?.name || '',
      // ESPN rates nobody. This used to be worked out here from goals, shots and
      // cards, and read as a published rating; the screen now asks a source that
      // has them (bzzRatings in data/bzz.ts) and shows none when there is none.
      rating: '', ratingBg: '',
      nav: { type: 'player', name, teamId: teamKey, num: parseInt(r.jersey, 10) || i + 1, pos: r.position?.displayName || '', full: fullName(r.athlete), pid: id ? `espn:${id}` : '', photo: headshotOf(r.athlete) || '', country: nat?.country || '', flag: nat?.flag || '', rating: '', goals, assists } as Nav,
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
      full: fullName(r.athlete),
      subOn: !!r.subbedIn,
      subMin: subMinOf(id, 'on'),
      flag: nat?.flag, country: nat?.country, photoAlt: headshotOf(r.athlete),
    };
  });
  return { formation, xi, bench };
}

// Every player's own numbers, off the same team sheet — for the player pop-up
// when FotMob has no sheet for the match. ESPN files a dozen per player; the ones
// it leaves at zero for everybody (shotsFaced) are not used.
function playerStatsFrom(side: any, isHome: boolean, buckets: ReturnType<typeof keyEventBuckets>, now: number): FmbMatchPlayer[] {
  return (side?.roster || []).map((r: any): FmbMatchPlayer => {
    const id = athId(r.athlete);
    const st = new Map<string, number>((r.stats || []).map((x: any) => [String(x.name), Number(x.value) || 0]));
    const played = !!r.starter || !!r.subbedIn;
    const at = (key: 'onId' | 'offId') => buckets.subs.find((x) => x[key] === id)?.min;
    const from = r.starter ? 0 : at('onId');
    const to = r.subbedOut ? at('offId') : st.get('redCards') ? undefined : now;
    const minutes = played && from != null && to != null && to >= from ? Math.max(1, to - from) : null;
    const isGK = /^g/i.test(String(r.position?.abbreviation || ''));
    const item = (label: string, value: number | null | undefined): FmbStatItem | null => (value == null ? null : { label, value, kind: 'integer' });
    const some = (label: string, key: string) => (st.get(key) ? item(label, st.get(key)) : null);
    const group = (title: string, items: (FmbStatItem | null)[]) => ({ title, items: items.filter((x): x is FmbStatItem => !!x) });
    return {
      id: `espn:${id}`, name: fullName(r.athlete), isHome, shirt: String(r.jersey || ''), isGK, rating: null, brief: true,
      unused: !played,
      groups: !played || !st.size ? [] : [
        group('Top stats', [
          item('Minutes played', minutes), item('Goals', st.get('totalGoals')), item('Assists', st.get('goalAssists')),
          some('Own goal', 'ownGoals'),
          ...(isGK ? [item('Saves', st.get('saves')), item('Goals conceded', st.get('goalsConceded'))] : []),
        ]),
        ...(isGK ? [] : [group('Attack', [item('Shots', st.get('totalShots')), item('Shots on target', st.get('shotsOnTarget')), item('Offsides', st.get('offsides'))])]),
        group('Discipline', [item('Fouls committed', st.get('foulsCommitted')), item('Was fouled', st.get('foulsSuffered')), some('Yellow cards', 'yellowCards'), some('Red cards', 'redCards')]),
      ].filter((g) => g.items.length),
    };
  });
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
      short: fixText(e.team?.shortDisplayName || ''),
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
  const homeColor = kit(homeC?.team);
  const awayColor = kit(awayC?.team);
  const logoOf = (c: any) => c?.team?.logos?.[0]?.href || c?.team?.logo;

  const keyEvents: any[] = sum?.keyEvents || [];
  // An event names a player in full only; the team sheet has the short form ESPN
  // uses ("E. Smith Rowe"), so the events borrow it and both tabs agree.
  const shortById = new Map<string, string>();
  for (const side of sum?.rosters || []) for (const p of side?.roster || []) if (p?.athlete?.shortName) shortById.set(athId(p.athlete), p.athlete.shortName);
  for (const e of sum?.keyEvents || []) for (const p of e?.participants || []) {
    if (p?.athlete && !p.athlete.shortName) p.athlete.shortName = shortById.get(athId(p.athlete));
  }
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
  const played = s.live ? Math.round((comp?.status?.clock || 0) / 60) : Number(comp?.status?.period) >= 3 ? 120 : 90;
  const playerStats = s.state === 'pre' ? [] : [
    ...playerStatsFrom(homeSide, true, buckets, played), ...playerStatsFrom(awaySide, false, buckets, played),
  ];

  const minute = s.live ? Math.round((comp?.status?.clock || 0) / 60) : null;
  const progress = s.state === 'post' ? 100 : s.state === 'pre' ? 0 : Math.min(100, Math.round(((minute || 0) / 90) * 100));

  const gi = sum?.gameInfo || {};
  const ref = (gi.officials || []).find((o: any) => /referee/i.test(o.position?.name || ''))?.displayName;
  const info: { label: string; value: string }[] = [];
  const kickoff = comp.date ? new Date(comp.date) : null;
  if (kickoff) info.push({ label: 'Kick-off', value: kickoffText(kickoff) });
  if (gi.venue?.fullName) info.push({ label: 'Stadium', value: fixText(gi.venue.fullName) });
  const city = [gi.venue?.address?.city, gi.venue?.address?.country].filter(Boolean).join(', ');
  if (city) info.push({ label: 'Location', value: fixText(city) });
  if (ref) info.push({ label: 'Referee', value: fixText(ref) });
  if (gi.attendance) info.push({ label: 'Attendance', value: String(gi.attendance).replace(/\B(?=(\d{3})+(?!\d))/g, ',') });
  if (meta) info.push({ label: 'Competition', value: `${meta.name} · ${meta.country}` });

  // Which side an Opta play is filed against. The feed names the team on the
  // play itself and nowhere else, so this is a name compare against the two
  // clubs on screen — both come out of the same document, so they match outright
  // far more often than any cross-source join does.
  const sideOfPlay = (p: any): 'home' | 'away' | '' => {
    const n = fixText(p?.team?.displayName || p?.team?.name || '').toLowerCase();
    if (!n) return '';
    const h = homeName.toLowerCase(), a = awayName.toLowerCase();
    if (n === h) return 'home';
    if (n === a) return 'away';
    if (h.includes(n) || n.includes(h)) return 'home';
    if (a.includes(n) || n.includes(a)) return 'away';
    return '';
  };
  // "45+2'" → 47. The clock in seconds is the more precise reading but rounds
  // stoppage back into the period ("45+2'" is 45:xx there), and a momentum graph
  // is drawn along the label's minutes.
  const minuteOfPlay = (label: string): number => {
    const m = /^(\d+)(?:\+(\d+))?/.exec(String(label || '').trim());
    return m ? Number(m[1]) + Number(m[2] || 0) : 0;
  };

  const commentary: EspnCommentary[] = (sum?.commentary || []).map((c: any) => ({
    minute: String(c.time?.displayValue || '').replace(/'?$/, "'"),
    text: fixText(c.text),
    // `scoringPlay` is set on keyEvents but not on the commentary's own plays,
    // so on its own it marked no line at all. The play type ("goal---header",
    // "own-goal") and the line itself ("Goal! Kazakhstan 0, Faroe Islands 1.")
    // are what the commentary actually carries.
    isGoal: !!c.play?.scoringPlay
      || /^(goal|own-goal|penalty---scored)/i.test(String(c.play?.type?.type || ''))
      || /^(goal!|own goal)/i.test(String(c.text || '').trim()),
    kind: String(c.play?.type?.type || ''),
    side: sideOfPlay(c.play),
    min: minuteOfPlay(c.time?.displayValue),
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
    live: s.live, statusLabel: s.label, state: s.state, progress, minute, playerStats,
    kickoff: comp.date || '',
    home: { name: homeName, short: homeC?.team?.abbreviation || mono(homeName), color: homeColor, logo: logoOf(homeC), score: String(homeC?.score ?? '0'), form: homeC?.form, white: playsInWhite(homeC?.team) },
    away: { name: awayName, short: awayC?.team?.abbreviation || mono(awayName), color: awayColor, logo: logoOf(awayC), score: String(awayC?.score ?? '0'), form: awayC?.form, white: playsInWhite(awayC?.team) },
    homeScorers: scorers(true), awayScorers: scorers(false),
    timeline, commentary,
    statGroups: st.groups, possHome: st.possHome, possAway: st.possAway, hasStats: st.groups.length > 0,
    formationHome: hl?.formation || '', formationAway: al?.formation || '',
    homeLineup: hl?.xi || [], awayLineup: al?.xi || [],
    benchHome: hl?.bench || [], benchAway: al?.bench || [],
    substitutions: buckets.subs.map((x) => ({ min: String(x.min), on: x.on, off: x.off, onId: x.onId || '', offId: x.offId || '', color: x.isHome ? homeColor : awayColor, isHome: x.isHome })),
    hasLineups: !!(hl && hl.xi.length),
    info,
    tableRows, hasTable: tableRows.length > 0, tableNote, tableGroup: table.groupName,
    clock: Number(comp?.status?.clock) || 0,
    shootoutKicks: shootoutKicksFrom(sum, homeTeamId, homeName),
    shootoutHome: homeC?.shootoutScore != null ? String(homeC.shootoutScore) : '',
    shootoutAway: awayC?.shootoutScore != null ? String(awayC.shootoutScore) : '',
    winner: homeC?.winner === true ? 'home' : awayC?.winner === true ? 'away' : '',
    tie: tieFrom(sum, comp, homeTeamId, String(awayC?.team?.id || '')),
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


// Pull the tie out of an ESPN summary, or null when the fixture is a one-off.
//
// Everything is mapped back onto *this* fixture's home and away sides: ESPN keys
// the aggregate and the earlier leg by team id, and the venue swaps between legs,
// so reading them positionally would print the first leg backwards half the time.
function tieFrom(sum: any, comp: any, homeId: string, awayId: string): EspnTie | undefined {
  const series = (comp?.series || []).find((x: any) => Number(x?.totalCompetitions) > 1);
  const note = (comp?.notes || []).map((n: any) => String(n?.headline || '')).find((h: string) => /leg/i.test(h));
  if (!series && !note) return undefined;

  const legs = Number(series?.totalCompetitions) || 2;
  const leg = Number(series?.leg) || (/2nd|second/i.test(note || '') ? 2 : 1);

  const aggOf = (id: string): number | null => {
    const c = (series?.competitors || []).find((x: any) => String(x?.id) === id);
    const v = Number(c?.aggregateScore);
    return isFinite(v) ? v : null;
  };

  // The earlier leg is the most recent finished head-to-head before this one.
  // Bounded to a couple of months so a meeting from a previous season cannot be
  // mistaken for it.
  let firstHome = '', firstAway = '';
  const kickoff = Date.parse(comp?.date || '');
  const played = (sum?.seasonseries?.[0]?.events || [])
    .filter((e: any) => e?.statusType?.completed)
    .map((e: any) => ({ at: Date.parse(e?.date || ''), e }))
    .filter((x: any) => isFinite(x.at) && (!isFinite(kickoff) || (x.at < kickoff && kickoff - x.at < 70 * 24 * 3600_000)))
    .sort((a: any, b: any) => b.at - a.at);
  const prev = played[0]?.e;
  if (prev) {
    const scoreOfTeam = (id: string) => {
      const c = (prev.competitors || []).find((x: any) => String(x?.id ?? x?.team?.id) === id);
      return c?.score != null ? String(c.score) : '';
    };
    firstHome = scoreOfTeam(homeId);
    firstAway = scoreOfTeam(awayId);
  }

  const wonSeries = (id: string) =>
    (series?.competitors || []).some((x: any) => String(x?.id) === id && x?.winner === true);

  // The headline reads "2nd Leg - Slovan Bratislava win 3-2 on aggregate"; the
  // half after the dash is the sentence worth printing.
  const outcome = String(note || '').split(/\s+-\s+/).slice(1).join(' - ').trim();

  return {
    leg,
    legs,
    label: note || `${leg === 2 ? '2nd' : '1st'} Leg`,
    aggHome: aggOf(homeId),
    aggAway: aggOf(awayId),
    firstHome,
    firstAway,
    advancing: wonSeries(homeId) ? 'home' : wonSeries(awayId) ? 'away' : '',
    outcome,
  };
}

export async function espnMatch(league: string, eventId: string, live = true): Promise<EspnMatchView> {
  const sum = await espnGet<any>(espnEp.summary(league, eventId), live ? 4_000 : 5 * 60_000);
  const teamIds: string[] = (sum?.header?.competitions?.[0]?.competitors || [])
    .map((c: any) => String(c?.team?.id || '')).filter(Boolean);
  const [standings, colors, nations] = await Promise.all([
    espnGet<any>(espnEp.standings(league), 30 * 60_000).catch(() => null),
    espnTeamColors(league),
    espnNations(league, teamIds),
  ]);
  return espnMatchView(sum, league, standings, colors, nations);
}
