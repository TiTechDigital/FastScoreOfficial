// Flashscore — the widest of the three feeds, and the reason the Home list stopped
// showing half a day's football.
//
// Measured on 2026-08-01: ESPN 144 matches / 37 competitions, FotMob 413 / 116,
// Flashscore 1077 / 237. Neither of the first two is close to a superset, so this
// module is the third leg of the union in data/day.ts and the last fallback for
// anything a match detail screen is missing.
//
//   /2/x/feed/f_1_{dayOffset}_3_en_1   → every league's fixtures for a day
//   /2/x/feed/dc_1_{id}                → match meta (kick-off epoch, stage)
//   /2/x/feed/df_sui_1_{id}            → incidents (goals, cards, subs, assists)
//   /2/x/feed/df_st_1_{id}             → team stats, per period
//   /2/x/feed/df_li_1_{id}             → lineups, formations, ratings, photos
//
// The responses are not JSON. They are a flat record stream: fields are
// `KEY÷VALUE`, records are separated by `¬`, and a leading `~` on a key opens a
// new object. Everything below decodes that and nothing else knows about it.
//
// The one requirement is the `x-fsign` header — without it every feed answers
// 401. It is a static site token, so it is sent verbatim; see FSIGN below.

import { fixText, mono, colorFor, type Sec, type EspnMatchView, type EspnPlayer, type EspnBenchPlayer, type EspnStatGroup } from './espn';
import { flagForCountry } from './fmb';
import type { Nav } from './nav';
import type { TimelineRow, TableRowVM } from './logic';

const FS = 'https://local-global.flashscore.ninja/2/x/feed/';
const FS_IMG = 'https://static.flashscore.com/res/image/data/';

// Flashscore rejects every feed with 401 unless this token is present. It is the
// public site's own constant, not a credential — the web client ships it in
// plain JS. If Flashscore ever rotates it, every call here starts failing, which
// callers already treat as "Flashscore has nothing": the app degrades to
// ESPN ∪ FotMob rather than breaking.
const FSIGN = 'SW9D1eZo';

export const fsImg = (file: string): string => (file ? FS_IMG + file : '');

// There is no higher-resolution Flashscore crest to fetch, and a note here so
// nobody tries again. Its team logos are 30×30, which the Home list's 18pt badge
// (54px on a 3× phone) does upscale — but the `{prefix}-{asset}.png` shape is not
// a size variant. Swapping in the 150×150 prefix taken from a match's `DEI` field
// returned a 150×150 image for every asset id tried, all of them byte-identical:
// one placeholder, served for anything the prefix does not actually name. That is
// what briefly put the same two crests on every club in the app. The prefix is
// part of the asset's identity, not a rendering size.
//
// The other two sources are already sharp (ESPN 500px, FotMob 192px) and the
// merge prefers them, so this only affects fixtures Flashscore alone carries.

// ---- client ------------------------------------------------------------------

type Entry = { at: number; data: string };
const inflight = new Map<string, Promise<string>>();

// Two caches, because two feeds on this host are four orders of magnitude apart
// in size and they must not share an eviction budget.
//
// A day feed (`f_1_*`) is well over a megabyte of text, so those are capped hard —
// a week of scrolling the date strip would otherwise pin ten of them in memory.
// Everything else is a per-match feed measured at 0.2 KB, and the live-score fast
// lane writes up to 90 of them every two seconds.
//
// They used to share one 6-entry map, and the consequence was not a memory
// problem but a latency one: a single round of the fast lane evicted both day
// feeds, so the *next* fsDaySections call re-downloaded a megabyte instead of
// hitting its own TTL — on a 60s resolve interval plus every union rebuild. That
// megabyte then sat in front of the 0.2 KB polls on the same host and put the app
// a visible beat behind Flashscore's own app. Per-match entries were evicted
// before their TTL could ever be reused, too, so the Home poll and an open match
// screen each fetched the same fixture separately.
//
// Map iteration is insertion-ordered, so the oldest key is simply the first.
const bulk = new Map<string, Entry>();
const small = new Map<string, Entry>();
const MAX_BULK = 6;
// Comfortably above MAX_FS_POLLS (data/livescores.ts) plus an open match screen,
// so a full round is never self-evicting. Measured 2026-08-02: a per-match feed
// decodes to ~0.9 KB, so 400 of them is ~350 KB — against the 1043 KB a single
// day feed costs.
const MAX_SMALL = 400;

const isBulk = (feed: string) => feed.startsWith('f_1_');
const cacheFor = (feed: string) => (isBulk(feed) ? bulk : small);

// Flashscore is one host and a phone gives it a handful of sockets. Firing 90
// per-match polls at once does not make them arrive sooner; it makes the last of
// them arrive after a queue it cannot see. Gating here keeps the queue in this
// module, where the fast lane's own pacing can account for it.
//
// Measured 2026-08-02: 20 per-match feeds fetched together took 320ms, so ~150ms
// each at depth. Twelve deep puts a 90-fixture round at a bit over a second,
// inside the 2s beat the Home fast lane runs on.
const MAX_INFLIGHT = 12;
let running = 0;
const waiting: (() => void)[] = [];

const acquire = (): Promise<void> =>
  running < MAX_INFLIGHT
    ? ((running += 1), Promise.resolve())
    : new Promise<void>((res) => waiting.push(() => { running += 1; res(); }));

const release = () => { running -= 1; waiting.shift()?.(); };

async function fsGet(feed: string, ttl = 60_000): Promise<string> {
  const store = cacheFor(feed);
  const hit = store.get(feed);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  if (inflight.has(feed)) return inflight.get(feed)!;
  const p = (async () => {
    await acquire();
    try {
      const res = await fetch(FS + feed, { headers: { 'x-fsign': FSIGN } });
      if (!res.ok) throw new Error(`FS ${res.status} ${feed}`);
      const text = await res.text();
      store.delete(feed);
      store.set(feed, { at: Date.now(), data: text });
      const max = store === bulk ? MAX_BULK : MAX_SMALL;
      while (store.size > max) store.delete(store.keys().next().value as string);
      return text;
    } finally {
      release();
      inflight.delete(feed);
    }
  })();
  inflight.set(feed, p);
  return p;
}

// ---- record stream decoding --------------------------------------------------

type Rec = { key: string; val: string };
type Bag = Record<string, string>;

// "~AA÷abc¬AD÷123¬" → [{AA, abc}, {AD, 123}]. A value can itself contain `÷` (the
// streaming and odds blobs are embedded JSON), so only the first one splits.
function records(text: string): Rec[] {
  const out: Rec[] = [];
  for (const raw of text.split('¬')) {
    if (!raw) continue;
    const rec = raw.charCodeAt(0) === 126 ? raw.slice(1) : raw; // strip '~'
    const i = rec.indexOf('÷');
    if (i < 0) continue;
    out.push({ key: rec.slice(0, i), val: rec.slice(i + 1) });
  }
  return out;
}

// ---- day feed ----------------------------------------------------------------

// The day feed is addressed by an offset from today, not a date. Anything past
// Flashscore's own window comes back empty, which reads as "no matches".
const dayOffset = (day: Date): number => {
  const a = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const now = new Date();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((a - b) / 86_400_000);
};

// Status. `AB` is the coarse stage and the only field safe to key on:
// 1 = not started, 2 = in progress, 3 = over. `AC` refines it, but its code space
// is large and undocumented, so only the two half markers are read from it — an
// unknown live code still renders as a live match, just without a minute.
const AB_LIVE = '2', AB_DONE = '3';
const AC_FIRST_HALF = '12', AC_SECOND_HALF = '13';
// Called off after kick-off. Verified against ESPN's STATUS_ABANDONED on the same
// fixture rather than assumed from the code's value.
const AC_ABANDONED = '37';
// Half-time is a quarter of an hour on every schedule this app shows, and the
// estimate below has to put it back into a clock measured from kick-off.
const HALF_TIME_MIN = 15;

const hhmmLocal = (epochSec: number) => {
  const d = new Date(epochSec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// Flashscore publishes no running minute — only `AO`, the moment the current
// period started, and `AD`, the kick-off. So the clock is derived.
//
// For the two half codes it publishes, `AO` gives it exactly: minutes since the
// period began, continuing from 45 in the second. Roughly half of a day's live
// matches carry a code outside that pair, and rather than show them all as a
// bare "LIVE" the clock falls back to time since kick-off, less the interval once
// the match is past it. That is an estimate and lands within a couple of minutes;
// a match ESPN or FotMob also carries takes their exact minute instead, because
// their row wins the merge.
function liveMinute(m: Bag): number | null {
  const now = Date.now() / 1000;
  const since = Number(m.AO);
  if (isFinite(since) && since) {
    const mins = Math.floor((now - since) / 60) + 1;
    if (mins >= 0 && mins <= 130) {
      if (m.AC === AC_FIRST_HALF) return Math.min(mins, 45);
      if (m.AC === AC_SECOND_HALF) return Math.min(45 + mins, 90);
    }
  }
  const kickoff = Number(m.ADE || m.AD);
  if (!isFinite(kickoff) || !kickoff) return null;
  const elapsed = Math.floor((now - kickoff) / 60) + 1;
  if (elapsed < 1 || elapsed > 160) return null;
  return Math.max(1, Math.min(elapsed > 45 + HALF_TIME_MIN ? elapsed - HALF_TIME_MIN : elapsed, 90));
}

function statusOf(m: Bag): { live: boolean; label: string; state: 'pre' | 'in' | 'post'; minute: number | null } {
  if (m.AB === AB_LIVE) {
    const min = liveMinute(m);
    return { live: true, label: min != null ? `${min}'` : 'LIVE', state: 'in', minute: min };
  }
  if (m.AB === AB_DONE) {
    // A match called off after kick-off keeps the score it had reached, so the
    // "no score" test below does not catch it and it used to read a flat "FT".
    // Confirmed against ESPN, which returns STATUS_ABANDONED for the same fixture
    // (Chattanooga Red Wolves v Spokane Velocity, 2026-08-01, stopped at 17').
    if (m.AC === AC_ABANDONED) return { live: false, label: 'ABN', state: 'post', minute: null };
    // A finished record with no score at all is Flashscore's shape for a fixture
    // that never happened (postponed, cancelled, awarded); "FT 0-0" would be a lie.
    if (m.AG == null && m.AH == null) return { live: false, label: 'N/A', state: 'post', minute: null };
    // The penalty columns exist only when the tie actually went that far.
    const label = m.RPA != null || m.RPB != null ? 'PEN' : 'FT';
    return { live: false, label, state: 'post', minute: null };
  }
  return { live: false, label: hhmmLocal(Number(m.ADE || m.AD)), state: 'pre', minute: null };
}

// In a cross-border friendly Flashscore tags each club with its country —
// "Manchester City (Eng)", "Inter (Ita)". Nothing else in the app names a club
// that way, and leaving it on blocks the join against the other two sources, so
// a trailing three-letter tag comes off.
const stripCountryTag = (s: string) => s.replace(/\s*\([A-Z][a-z]{2}\)\s*$/, '');

const kickoffIso = (m: Bag): string => {
  const t = Number(m.ADE || m.AD);
  return isFinite(t) && t ? new Date(t * 1000).toISOString() : '';
};

export const fsYmd = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

// One fixture → the row shape espnRow()/fmbRow() produce, so MatchRow and the
// three-way merge treat every source identically. The nav id carries the day the
// fixture was listed under (`fs:{YYYYMMDD}:{id}`) because Flashscore addresses a
// match only through a day feed — without it the detail screen would have to scan
// several megabyte-sized days to find one fixture.
export function fsRow(m: Bag, day: string) {
  const s = statusOf(m);
  const homeName = stripCountryTag(fixText(m.AE || m.CX || ''));
  const awayName = stripCountryTag(fixText(m.AF || ''));
  const score = (v: string | undefined) => (s.state === 'pre' || v == null ? '–' : String(v));
  return {
    nav: { type: 'match', id: `fs:${day}:${m.AA}` } as Nav,
    eventId: String(m.AA), league: day,
    kickoff: kickoffIso(m),
    timeLabel: s.label, live: s.live,
    homeName, homeColor: colorFor(homeName), homeShort: m.WM || mono(homeName),
    homeLogo: m.OA ? { uri: fsImg(m.OA) } : undefined,
    awayName, awayColor: colorFor(awayName), awayShort: m.WN || mono(awayName),
    awayLogo: m.OB ? { uri: fsImg(m.OB) } : undefined,
    homeScore: score(m.AG), awayScore: score(m.AH),
    homeRedCards: Number(m.DE || m.DN || 0), awayRedCards: Number(m.DF || m.DO || 0),
  };
}

// "ENGLAND: Premier League" → name "Premier League", country from the `ZY` field
// that follows (it carries the properly-cased spelling).
function splitHeader(za: string): { name: string; country: string } {
  const i = za.indexOf(':');
  return {
    name: fixText(i > 0 ? za.slice(i + 1).trim() : za) || za,
    country: fixText(i > 0 ? za.slice(0, i) : ''),
  };
}

// Every fixture Flashscore has for a day, grouped by competition. Never rejects —
// the merge treats an empty result as "the other two sources only".
export async function fsDaySections(day: Date, ttl = 60_000): Promise<Sec[]> {
  try {
    const text = await fsGet(`f_1_${dayOffset(day)}_3_en_1`, ttl);
    const ymd = fsYmd(day);
    const secs: Sec[] = [];
    let cur: Sec | null = null;
    let bag: Bag | null = null;
    const flush = () => { if (cur && bag) cur.matches.push(fsRow(bag, ymd)); bag = null; };
    for (const r of records(text)) {
      if (r.key === 'ZA') {
        flush();
        const { name, country } = splitHeader(r.val);
        cur = {
          name, country, mono: mono(name), color: colorFor(name),
          nav: { type: 'none' } as Nav,
          // Behind ESPN's ranked competitions and FotMob's tail; data/day.ts
          // lifts a section to ESPN's rank whenever the two merge.
          rank: 960,
          matches: [],
        };
        secs.push(cur);
        continue;
      }
      if (!cur) continue;
      if (r.key === 'ZY') { cur.country = fixText(r.val) || cur.country; continue; }
      // The competition badge, and the reason nearly every section on the Home
      // list can now show a real one. FotMob was the only source with a league
      // crest and it covers ~116 competitions a day against Flashscore's 237, so
      // most of the list was still drawing the coloured monogram. `OAJ` was
      // present on all 201 sections of the day feed sampled on 2026-08-02.
      // `!bag` keeps this to the section header — the key belongs to the
      // competition, and a match record must never be able to redefine it.
      if (r.key === 'OAJ') { if (!bag) cur.logo = fsImg(r.val); continue; }
      if (r.key === 'AA') { flush(); bag = { AA: r.val }; continue; }
      if (bag) bag[r.key] = r.val;
    }
    flush();
    return secs.filter((s) => s.matches.length);
  } catch {
    return [];
  }
}

// LIVE tab: today plus yesterday, because a late kick-off is still running after
// the local date has rolled over.
export async function fsLiveSections(now = new Date()): Promise<Sec[]> {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const [a, b] = await Promise.all([
    fsDaySections(now, 15_000).catch(() => [] as Sec[]),
    fsDaySections(y, 15_000).catch(() => [] as Sec[]),
  ]);
  return [...a, ...b]
    .map((s) => ({ ...s, matches: s.matches.filter((m) => m.live) }))
    .filter((s) => s.matches.length);
}

// ---- fixture lookup ----------------------------------------------------------

// Find the Flashscore id for a match already loaded from another provider, so a
// detail screen can borrow whatever that provider is missing. The day index holds
// every league at once, and the neighbouring days cover the timezone
// disagreement between sources. `score` is the caller's fuzzy club-name
// comparison (data/bzz.ts's matchScore), passed in to keep this module free of
// cross-imports.
// `score` compares whole fixtures — both clubs must agree. See pairScore() in
// data/bzz.ts; injected because bzz.ts imports data/espn.ts.
export async function fsFind(
  homeName: string, awayName: string, kickoff: Date,
  score: (homeA: string, awayA: string, homeB: string, awayB: string, apartMinutes: number | null) => number
): Promise<{ day: string; id: string } | null> {
  let hit: { day: string; id: string } | null = null, best = 0;
  for (const off of [0, -1, 1]) {
    const day = new Date(kickoff);
    day.setDate(day.getDate() + off);
    const secs = await fsDaySections(day, 6 * 60 * 60_000).catch(() => [] as Sec[]);
    for (const s of secs) {
      for (const m of s.matches) {
        const apart = m.kickoff ? (Date.parse(m.kickoff) - kickoff.getTime()) / 60_000 : null;
        const v = score(homeName, awayName, m.homeName, m.awayName, isFinite(apart as number) ? apart : null);
        if (v > best) { best = v; hit = { day: fsYmd(day), id: m.eventId }; }
      }
    }
    if (hit) return hit; // a same-day hit wins over a neighbouring day
  }
  return hit;
}

// ---- match detail ------------------------------------------------------------

const ratingBg = (v: number) => (v >= 7.5 ? '#1F9D55' : v >= 6.5 ? '#3D7EDB' : v >= 6 ? '#8892A4' : '#E0483E');

// Flashscore publishes six crops of the same face; `LPI` is the one sized for a
// list row, which is what every avatar in this app is.
const photoOf = (p: Bag) => (p.LPI ? fsImg(p.LPI) : '');

// The lineup feed is three consecutive sections — starters, substitutes, coaches
// — each split into a home block (`LC` = 1) and an away block (`LC` = 2).
// `LL` is the pitch slot inside the formation (1 = goalkeeper), `LJ` the shirt
// number, `LPR` the rating, `LQ` the nationality and `LD` the formation with a
// leading keeper digit.
type FsSide = { formation: string; xi: Bag[]; bench: Bag[]; coach: string };

function lineupsFrom(text: string): { home: FsSide; away: FsSide } | null {
  const home: FsSide = { formation: '', xi: [], bench: [], coach: '' };
  const away: FsSide = { formation: '', xi: [], bench: [], coach: '' };
  let section = '';
  let side: FsSide | null = null;
  let cur: Bag | null = null;
  const flush = () => {
    if (!cur || !side) { cur = null; return; }
    if (section === 'xi') side.xi.push(cur);
    else if (section === 'bench') side.bench.push(cur);
    else if (section === 'coach' && !side.coach) side.coach = fixText(cur.LI || cur.LN || '');
    cur = null;
  };
  for (const r of records(text)) {
    if (r.key === 'LB') {
      flush();
      const s = r.val.toLowerCase();
      section = /starting/.test(s) ? 'xi' : /substitut/.test(s) ? 'bench' : /coach/.test(s) ? 'coach' : '';
      continue;
    }
    if (r.key === 'LC') { flush(); side = r.val === '2' ? away : home; continue; }
    if (r.key === 'LD') { if (side && !side.formation) side.formation = r.val; continue; }
    if (r.key === 'LH') { flush(); cur = { LH: r.val }; continue; }
    if (cur) cur[r.key] = r.val;
  }
  flush();
  if (!home.xi.length && !away.xi.length && !home.bench.length && !away.bench.length) return null;
  // A side can only have eleven starters. When the feed omits the "Substitutes"
  // header — it does on a minority of fixtures — the whole squad lands in `xi`
  // instead, and the pitch then has more players than it has slots: everyone
  // past the eleventh falls back to the same centre point, which is what the
  // "two lineups drawn on top of each other" looks like. `LL` is the real pitch
  // slot, so the overflow is the tail once sorted by it, and it belongs on the
  // bench rather than being thrown away.
  for (const side of [home, away]) {
    if (side.xi.length <= 11) continue;
    const bySlot = [...side.xi].sort((a, b) => (parseInt(a.LL, 10) || 99) - (parseInt(b.LL, 10) || 99));
    side.xi = bySlot.slice(0, 11);
    side.bench = [...bySlot.slice(11), ...side.bench];
  }
  return { home, away };
}

// Flashscore writes the formation with the keeper included ("1-4-3-3"); the pitch
// geometry the app draws expects the outfield shape only.
const outfieldFormation = (f: string) => {
  const parts = String(f || '').split('-');
  return parts.length > 1 && parts[0] === '1' ? parts.slice(1).join('-') : String(f || '');
};

// `LL` is a real pitch slot, so the XI needs no positional guessing: slot 1 is the
// keeper and the rest fill the formation's rows back to front. Both teams are
// drawn on one vertical pitch — home at the top attacking down, which mirrors its
// own left flank to the right of the view. Same geometry as placeXY() in
// data/espn.ts, kept local because the slot order here is already correct.
function placeSide(side: FsSide, isHome: boolean, teamKey: string): EspnPlayer[] {
  const rows = outfieldFormation(side.formation)
    .split('-').map((n) => parseInt(n, 10)).filter((n) => n > 0);
  const ordered = [...side.xi].sort((a, b) => (parseInt(a.LL, 10) || 99) - (parseInt(b.LL, 10) || 99));

  // Flashscore either lays a fixture out completely or not at all: measured over
  // 58 sides on 2026-08-02, `LL` and the formation string are present together on
  // 38 and absent together on the other 20, never mixed. On those 20 the starters
  // arrive in *alphabetical order by surname* and the only position field they
  // carry is `LS`, which turned out to hold nothing but "Goalkeeper" and
  // "Captain".
  //
  // Sorting alphabetical names into a 4-3-3 — which is what the old fallback did —
  // produced a pitch that looked authoritative and was pure fiction: the goalkeeper
  // at left-back, strikers in defence. There is no signal here to place these
  // players from, so they are deliberately left on one point. That is the state
  // the screen reads as "not laid out", which sends it to another provider's XI
  // for this side, or failing that to the plain squad card — honest about not
  // knowing, instead of confidently wrong.
  const laidOut = ordered.length > 0 && ordered.every((p) => isFinite(parseInt(p.LL, 10)));
  // A formation that does not account for the outfield ten still has a real slot
  // order behind it, so that case keeps a plain 4-3-3 grid.
  const use = rows.reduce((a, b) => a + b, 0) === ordered.length - 1 ? rows : [4, 3, 3];

  const coords: { x: number; y: number }[] = [{ x: 50, y: isHome ? 6 : 94 }];
  use.forEach((count, ri) => {
    const t = use.length > 1 ? ri / (use.length - 1) : 0;
    const yBottom = 84 - t * 28;
    const y = isHome ? 100 - yBottom : yBottom;
    for (let j = 0; j < count; j++) {
      const span = count >= 5 ? 82 : count === 4 ? 78 : count === 3 ? 66 : count === 2 ? 40 : 0;
      const x = count > 1 ? 50 - span / 2 + (span * j) / (count - 1) : 50;
      // `LL` counts across a row from the team's own RIGHT, the opposite of the
      // own-left-first order arrangeXI() builds for ESPN — measured on 2026-08-02
      // over 16 sides that both providers list, by reading FS's slot order against
      // ESPN's explicit position codes: 11 ran right-to-left, none left-to-right.
      //
      // Sharing ESPN's mirror on top of the opposite ordering flipped every
      // Flashscore lineup laterally, on both sides of the pitch: right-backs drawn
      // at left-back, wingers swapped. Home attacks down the screen, so a player
      // facing that way has their own right hand towards screen-left and the ladder
      // is used as-is; the away side faces the other way and takes the mirror.
      coords.push({ x: Math.round(isHome ? x : 100 - x), y: Math.round(y) });
    }
  });

  return ordered.map((p, i) => {
    const c = (laidOut ? coords[i] : null) || { x: 50, y: isHome ? 40 : 60 };
    const name = fixText(p.LI || p.LN || '');
    const num = parseInt(p.LJ, 10) || i + 1;
    const rating = p.LPR && parseFloat(p.LPR) > 0 ? parseFloat(p.LPR).toFixed(1) : '';
    const pos = i === 0 ? 'Goalkeeper' : '';
    return {
      id: String(p.LP || ''),
      x: c.x, y: c.y, num, name, pos,
      rating: rating || '–', ratingBg: ratingBg(parseFloat(rating) || 0),
      nav: { type: 'player', name, teamId: teamKey, num, pos } as Nav,
      goals: 0, assists: 0, subOff: false, subMin: null,
      photo: photoOf(p) || undefined,
      country: fixText(p.LQ || '') || undefined,
      flag: flagForCountry(fixText(p.LQ || '')) || undefined,
    };
  });
}

const benchFrom = (side: FsSide): EspnBenchPlayer[] =>
  side.bench.map((p) => {
    const rating = p.LPR && parseFloat(p.LPR) > 0 ? parseFloat(p.LPR).toFixed(1) : '';
    return {
      id: String(p.LP || ''),
      num: String(p.LJ || ''),
      name: fixText(p.LI || p.LN || ''),
      subOn: false, subMin: null,
      // A substitute who plays gets a rating like anyone else; one who does not
      // is left without, and the card draws nothing rather than a dash.
      rating: rating || undefined,
      ratingBg: rating ? ratingBg(parseFloat(rating)) : undefined,
      photo: photoOf(p) || undefined,
      country: fixText(p.LQ || '') || undefined,
      flag: flagForCountry(fixText(p.LQ || '')) || undefined,
    };
  });

// One incident record holds one *moment*, which may be several parts: a goal
// carries its assist, a substitution carries both players. Each part opens with
// `IE` (a type code) and repeats IF/IK/IM for its own player, so the record is
// split on `IE` and the shared IA/IB/INX/IOX stay on the parent.
//
// A goal the referee took back is published as a *parallel* record family with an
// X suffix on every key — `~IIIX`, `IAX`, `IBX`, `IEX`, `IFX`, `IKX` ("Goal
// Disallowed"), `IMX`, and `ILX` carrying the machine reason ("offside",
// "handball"). `IU` and `ICT` keep their plain names in that family. Reading only
// the unsuffixed keys is why disallowed goals never reached the timeline. They
// deliberately carry no INX/IOX, so nothing here can move the score.
type FsPart = { code: string; kind: string; who: string; id: string; reason: string; text: string };
type FsIncident = { isHome: boolean; minute: string; homeScore: string; awayScore: string; cancelled: boolean; parts: FsPart[] };

function incidentsFrom(text: string): { list: FsIncident[]; secondHalfAt: number } {
  const list: FsIncident[] = [];
  let secondHalfAt = -1;
  let cur: FsIncident | null = null;
  let part: FsPart | null = null;
  const closePart = () => { if (cur && part) cur.parts.push(part); part = null; };
  const close = () => { closePart(); cur = null; };
  const open = (cancelled: boolean): FsIncident => {
    close();
    const next: FsIncident = { isHome: true, minute: '', homeScore: '', awayScore: '', cancelled, parts: [] };
    list.push(next);
    return next;
  };
  for (const r of records(text)) {
    if (r.key === 'AC') {
      close();
      if (/2nd/i.test(r.val) && secondHalfAt < 0) secondHalfAt = list.length;
      continue;
    }
    if (r.key === 'III') { cur = open(false); continue; }
    if (r.key === 'IIIX') { cur = open(true); continue; }
    if (!cur) continue;
    if (r.key === 'IA' || r.key === 'IAX') { cur.isHome = r.val === '1'; continue; }
    if (r.key === 'IB' || r.key === 'IBX') { cur.minute = r.val; continue; }
    if (r.key === 'INX') { cur.homeScore = r.val; continue; }
    if (r.key === 'IOX') { cur.awayScore = r.val; continue; }
    if (r.key === 'IE' || r.key === 'IEX') { closePart(); part = { code: r.val, kind: '', who: '', id: '', reason: '', text: '' }; continue; }
    if (!part) continue;
    if (r.key === 'IF' || r.key === 'IFX') part.who = fixText(r.val);
    else if (r.key === 'IK' || r.key === 'IKX') part.kind = r.val;
    else if (r.key === 'IM' || r.key === 'IMX') part.id = r.val;
    else if (r.key === 'ILX') part.reason = fixText(r.val);
    else if (r.key === 'ICT') part.text = fixText(r.val);
  }
  close();
  return { list: list.filter((x) => x.parts.length), secondHalfAt };
}

export type FsSub = { min: string; on: string; off: string; onId: string; offId: string; color: string; isHome: boolean };

// Incidents → the shared Timeline rows plus the substitution list. Goals take
// their running score straight from INX/IOX rather than being counted, so a
// missing incident can never desync the score column.
// Is this part a decision the referee reversed — a goal chalked off, a penalty
// taken back? `Goal Disallowed` arrives on the X record family; `Penalty
// overturned` is a plain record.
const isReversal = (kind: string) =>
  /disallow|cancel|overturn|no goal/i.test(kind) || /\bvar\b/i.test(kind);

// Why it was reversed. Flashscore gives a one-word machine reason on ILX
// ("offside", "handball"); when it doesn't, the commentary line usually ends in
// "…due to an offside in the build-up play", so that is read instead.
function reversalReason(reason: string, text: string): string {
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (reason) return clean(reason).toLowerCase();
  const due = /\bdue to (?:an?\s+)?([^.]{2,60})/i.exec(text || '');
  if (due) return clean(due[1]).toLowerCase();
  const forWhy = /\b(?:because of|for)\s+(?:an?\s+)?(offside|handball|foul[^.]{0,30}|push[^.]{0,20})/i.exec(text || '');
  return forWhy ? clean(forWhy[1]).toLowerCase() : '';
}

function cancelledGoalDetail(kind: string, reason = '', text = ''): string | undefined {
  const raw = fixText(kind || '');
  if (!raw || !isReversal(raw)) return undefined;
  // "Penalty overturned" is not a goal being taken back, so it keeps its own words.
  const label = /penalty/i.test(raw) ? 'Penalty overturned by VAR' : 'Goal disallowed by VAR';
  const why = reversalReason(reason, text);
  return why ? `${label} · ${why}` : label;
}

// "45+2'" → 45.02, so stoppage time sorts after the minute it extends but before
// the next one. Anything unparseable sorts to the front rather than the end,
// where it would look like a late incident.
function minuteValue(raw: string): number {
  const [base, added] = String(raw).replace(/'/g, '').split('+');
  const b = parseInt(base, 10);
  if (isNaN(b)) return -1;
  const a = parseInt(added || '0', 10);
  return b + (isNaN(a) ? 0 : a) / 100;
}

function timelineFrom(
  text: string, homeColor: string, awayColor: string, homeName: string, awayName: string
): { rows: TimelineRow[]; subs: FsSub[] } {
  const { list: raw } = incidentsFrom(text);
  const rows: TimelineRow[] = [];
  const subs: FsSub[] = [];
  const is = (p: FsPart | undefined, re: RegExp) => !!p && re.test(p.kind);

  // Feed order is not chronological order. On a match in play Flashscore streams
  // its incidents newest-first (seen live: 57' 57' 56' 48' 31' 22' 13'), so Key
  // moments read backwards. Sorting on the minute makes it independent of however
  // the feed happens to be arranged, for live and finished matches alike.
  const list = raw
    .map((e, i) => ({ e, i, at: minuteValue(e.minute) }))
    .sort((x, y) => x.at - y.at || x.i - y.i)
    .map((x) => x.e);

  // Half time sits before the first incident past the 45th, rather than at a
  // position counted off the feed — which only held while the feed was in order.
  const secondHalfAt = list.findIndex((e) => minuteValue(e.minute) >= 46);

  list.forEach((e, i) => {
    if (i === secondHalfAt) rows.push({ kind: 'divider', label: 'Half time' });
    const accent = e.isHome ? homeColor : awayColor;
    const side = e.isHome ? homeName : awayName;
    const minute = e.minute.replace(/'?$/, "'");

    const on = e.parts.find((p) => /substitution\s*-\s*in/i.test(p.kind));
    const off = e.parts.find((p) => /substitution\s*-\s*out/i.test(p.kind));
    if (on || off) {
      subs.push({
        min: e.minute.replace("'", ''), on: on?.who || '', off: off?.who || '',
        onId: on?.id || '', offId: off?.id || '', color: accent, isHome: e.isHome,
      });
      if (on) rows.push({
        kind: 'event', isHome: e.isHome, minute, player: on.who,
        detail: off ? 'for ' + off.who : undefined, hasDetail: !!off,
        isGoal: false, eventType: 'sub', scoreAfter: '', assist: null, accent, side,
      });
      return;
    }

    // A reversed decision: the X-family "Goal Disallowed" record, or a plain
    // "Penalty overturned". Never carries a score — the goal did not stand.
    const cancelled = e.parts.find((p) => isReversal(p.kind)) || (e.cancelled ? e.parts[0] : undefined);
    if (cancelled) {
      const detail = cancelledGoalDetail(cancelled.kind, cancelled.reason, cancelled.text)
        || cancelledGoalDetail('Goal Disallowed', cancelled.reason, cancelled.text)!;
      rows.push({
        kind: 'event', isHome: e.isHome, minute, player: cancelled.who,
        detail, hasDetail: true, isGoal: false, eventType: 'goal-cancelled',
        scoreAfter: '', assist: null, accent, side,
      });
      return;
    }

    const goal = e.parts.find((p) => /goal/i.test(p.kind) && !/disallow|cancel/i.test(p.kind));
    if (goal) {
      const own = /own goal/i.test(goal.kind);
      const pen = /penalty/i.test(goal.kind);
      const assist = e.parts.find((p) => /assist/i.test(p.kind))?.who || null;
      rows.push({
        kind: 'event', isHome: e.isHome, minute, player: goal.who,
        detail: own ? 'Own goal' : pen ? 'Penalty' : assist ? 'Assist · ' + assist : undefined,
        hasDetail: !!(own || pen || assist), isGoal: true, eventType: 'goal',
        scoreAfter: e.homeScore !== '' ? `${e.homeScore}-${e.awayScore}` : '',
        assist: own || pen ? null : assist, accent, side,
      });
      return;
    }

    const card = e.parts.find((p) => /card/i.test(p.kind));
    if (card) rows.push({
      kind: 'event', isHome: e.isHome, minute, player: card.who, hasDetail: false, isGoal: false,
      eventType: /red/i.test(card.kind) ? 'red' : 'yellow', scoreAfter: '', assist: null, accent, side,
    });
  });
  // The divider belongs at the end too when every incident happened before the break.
  if (secondHalfAt === list.length && list.length) rows.push({ kind: 'divider', label: 'Half time' });
  return { rows, subs };
}

// Team stats. `SE` opens a period ("Match", "1st Half"…) — only the full match is
// shown — `SF` a group, and each `SD` record carries label/home/away in SG/SH/SI.
function statsFrom(text: string): { groups: EspnStatGroup[]; possHome: number; possAway: number } {
  const groups: EspnStatGroup[] = [];
  let inMatch = false, group: EspnStatGroup | null = null, cur: Bag | null = null;
  let poss = 50;
  const num = (v: string) => {
    const n = parseFloat(String(v ?? '').replace('%', ''));
    return isNaN(n) ? 0 : n;
  };
  const emit = () => {
    if (!cur || !group) { cur = null; return; }
    const label = fixText(cur.SG || '');
    if (label) {
      const hv = num(cur.SH), av = num(cur.SI);
      if (/possession/i.test(label) && hv) poss = Math.round(hv);
      const tot = hv + av;
      const hp = tot ? Math.round((hv / tot) * 100) : 50;
      group.rows.push({
        label, homeVal: String(cur.SH ?? '0'), awayVal: String(cur.SI ?? '0'),
        homePct: Math.max(hp, 5), awayPct: Math.max(100 - hp, 5),
      });
    }
    cur = null;
  };
  const closeGroup = () => { emit(); if (group?.rows.length) groups.push(group); group = null; };
  for (const r of records(text)) {
    if (r.key === 'SE') { closeGroup(); inMatch = /^match$/i.test(r.val.trim()); continue; }
    if (!inMatch) continue;
    if (r.key === 'SF') { closeGroup(); group = { title: fixText(r.val), rows: [] }; continue; }
    if (r.key === 'SD') { emit(); cur = { SD: r.val }; continue; }
    if (cur) cur[r.key] = r.val;
  }
  closeGroup();
  // "Top stats" only repeats what the named groups below already say.
  const named = groups.filter((g) => !/^top stats$/i.test(g.title));
  return { groups: named.length ? named : groups, possHome: poss, possAway: 100 - poss };
}

// Match meta: `DC` is the kick-off epoch. Venue and referee are not in this feed,
// so Match info stays thin unless another source fills it — which is what
// data/detail.ts does.
function infoFrom(dc: string): { label: string; value: string }[] {
  const bag: Bag = {};
  for (const r of records(dc)) if (!(r.key in bag)) bag[r.key] = r.val;
  const t = Number(bag.DC);
  return isFinite(t) && t ? [{ label: 'Kick-off', value: new Date(t * 1000).toLocaleString() }] : [];
}

export type FsSeed = {
  homeName: string; awayName: string; kickoff: string;
  homeScore: string; awayScore: string;
  homeLogo: string; awayLogo: string;
  homeShort: string; awayShort: string;
  leagueName: string; leagueCountry: string;
  live: boolean; statusLabel: string; state: 'pre' | 'in' | 'post'; minute: number | null;
};

const dateFromYmd = (ymd: string): Date => {
  const s = String(ymd);
  const d = new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
  return isFinite(d.getTime()) ? d : new Date();
};

// The day feed is the only place the two clubs, the competition and the score
// live together, so a detail load starts by finding the fixture there. The nav id
// names the day it was listed under, and the neighbours are only tried when a
// late kick-off has rolled the fixture into the next day's feed.
export async function fsSeed(dayKey: string, id: string, ttl = 30_000): Promise<FsSeed | null> {
  const base = dateFromYmd(dayKey);
  for (const off of [0, 1, -1]) {
    const day = new Date(base);
    day.setDate(day.getDate() + off);
    const secs = await fsDaySections(day, ttl).catch(() => [] as Sec[]);
    for (const s of secs) {
      const m = s.matches.find((x) => x.eventId === id);
      if (!m) continue;
      const done = m.timeLabel === 'FT' || m.timeLabel === 'PEN' || m.timeLabel === 'N/A';
      return {
        homeName: m.homeName, awayName: m.awayName, kickoff: m.kickoff,
        homeScore: m.homeScore === '–' ? '0' : m.homeScore,
        awayScore: m.awayScore === '–' ? '0' : m.awayScore,
        homeLogo: (m.homeLogo as any)?.uri || '', awayLogo: (m.awayLogo as any)?.uri || '',
        homeShort: m.homeShort, awayShort: m.awayShort,
        leagueName: s.name, leagueCountry: s.country,
        live: m.live, statusLabel: m.timeLabel,
        state: m.live ? 'in' : done ? 'post' : 'pre',
        minute: m.live ? parseInt(m.timeLabel, 10) || null : null,
      };
    }
  }
  return null;
}

// A Flashscore view carries the coaches its lineup feed publishes, which the base
// view model has no field for — data/detail.ts reads them off the extension.
export type FsMatchView = EspnMatchView & { coachHome?: string; coachAway?: string };

// Everything Flashscore has for one match, in the shape the detail screen already
// renders. Every sub-feed is optional: a fixture with no lineup simply comes back
// with an empty XI and the Lineups tab does not appear.
// The cheapest thing any of the three providers publishes: this fixture's
// incident list, measured at 0.2 KB and ~70ms. Small enough to poll every couple
// of seconds, which is what data/pulse.ts does while a live match is on screen.
// Goals carry their running score on INX/IOX, so the scoreline comes out of the
// same request — no second call to find out it changed.
export type Pulse = {
  score: string;
  goals: { minute: string; isHome: boolean; player: string }[];
  homeRedCards?: number;
  awayRedCards?: number;
};

export async function fsPulse(id: string, ttl = 1_000): Promise<Pulse | null> {
  const text = await fsGet(`df_sui_1_${id}`, ttl).catch(() => '');
  if (!text) return null;
  const { list } = incidentsFrom(text);
  const goals: Pulse['goals'] = [];
  let score = '';
  let homeRedCards = 0;
  let awayRedCards = 0;
  for (const e of list) {
    if (e.cancelled) continue;
    const goal = e.parts.find((p) => /goal/i.test(p.kind) && !isReversal(p.kind));
    if (goal) {
      goals.push({ minute: e.minute.replace(/'?$/, "'"), isHome: e.isHome, player: goal.who });
      if (e.homeScore !== '') score = `${e.homeScore}-${e.awayScore}`;
    }
    const card = e.parts.find((p) => /card/i.test(p.kind) && /red/i.test(p.kind));
    if (card) {
      if (e.isHome) homeRedCards++;
      else awayRedCards++;
    }
  }
  return { score, goals, homeRedCards, awayRedCards };
}

// The lineup, on its own, for any fixture — including one this app is showing from
// ESPN or FotMob.
//
// Lineups come from Flashscore and nowhere else. The other two disagree with it
// about who is on the pitch often enough that mixing them produced the shuffled
// and doubled elevens this screen kept showing, and only Flashscore publishes a
// real pitch slot per player (`LL`) rather than a position label to be guessed
// from. One provider's account of a squad is coherent; three spliced together is
// not.
//
// Two feeds: the incident list, for who scored and who came off, and the lineup
// itself. `confirmed` is the gate — Flashscore serves an empty lineup feed until a
// team sheet is official, so a fixture with anything less than eleven a side is
// reported as having no lineup at all rather than a half-built one.
export type FsLineups = {
  confirmed: boolean;
  formationHome: string; formationAway: string;
  homeLineup: EspnPlayer[]; awayLineup: EspnPlayer[];
  benchHome: EspnBenchPlayer[]; benchAway: EspnBenchPlayer[];
  coachHome: string; coachAway: string;
  substitutions: { min: string; on: string; off: string; color: string; isHome: boolean }[];
};

export async function fsLineups(
  dayKey: string, id: string, homeName: string, awayName: string, live = true
): Promise<FsLineups | null> {
  const ttl = live ? 20_000 : 5 * 60_000;
  const [lineups, incidents] = await Promise.all([
    fsGet(`df_li_1_${id}`, ttl).catch(() => ''),
    fsGet(`df_sui_1_${id}`, ttl).catch(() => ''),
  ]);
  const lu = lineupsFrom(lineups);
  if (!lu) return null;

  const homeXI = placeSide(lu.home, true, homeName);
  const awayXI = placeSide(lu.away, false, awayName);
  const confirmed = homeXI.length >= 11 && awayXI.length >= 11;
  if (!confirmed) return null;

  const tl = timelineFrom(incidents, colorFor(homeName), colorFor(awayName), homeName, awayName);
  const goals: Record<string, number> = {};
  const assists: Record<string, number> = {};
  for (const e of incidentsFrom(incidents).list) {
    for (const p of e.parts) {
      if (!p.id) continue;
      if (/goal/i.test(p.kind) && !/own goal|disallow|cancel/i.test(p.kind)) goals[p.id] = (goals[p.id] || 0) + 1;
      else if (/assist/i.test(p.kind)) assists[p.id] = (assists[p.id] || 0) + 1;
    }
  }
  const withEvents = (xi: EspnPlayer[]): EspnPlayer[] =>
    xi.map((p) => {
      const off = tl.subs.find((s) => s.offId && s.offId === p.id);
      return {
        ...p,
        goals: goals[p.id] || 0, assists: assists[p.id] || 0,
        subOff: !!off, subMin: off ? parseInt(off.min, 10) || null : null,
      };
    });
  // Goals and assists are joined on Flashscore's own player id, exactly as they
  // are for the starters — a substitute who scores carries the same badge on the
  // bench card that a starter carries on the pitch.
  const markBench = (rows: EspnBenchPlayer[]): EspnBenchPlayer[] =>
    rows.map((b) => {
      const on = tl.subs.find((s) => s.onId && s.onId === b.id);
      const scored = goals[b.id] || 0, made = assists[b.id] || 0;
      const played = on || scored || made;
      return played
        ? {
            ...b,
            goals: scored, assists: made,
            ...(on ? { subOn: true, subMin: parseInt(on.min, 10) || null } : null),
          }
        : b;
    });

  return {
    confirmed: true,
    formationHome: outfieldFormation(lu.home.formation),
    formationAway: outfieldFormation(lu.away.formation),
    homeLineup: withEvents(homeXI), awayLineup: withEvents(awayXI),
    benchHome: markBench(benchFrom(lu.home)), benchAway: markBench(benchFrom(lu.away)),
    coachHome: lu.home.coach || '', coachAway: lu.away.coach || '',
    substitutions: tl.subs.map((s) => ({ min: s.min, on: s.on, off: s.off, color: s.color, isHome: s.isHome })),
  };
}

export async function fsMatchView(dayKey: string, id: string, live = true): Promise<FsMatchView> {
  const ttl = live ? 8_000 : 5 * 60_000;
  const [seed, incidents, stats, lineups, meta] = await Promise.all([
    fsSeed(dayKey, id, live ? 15_000 : 60_000),
    fsGet(`df_sui_1_${id}`, ttl).catch(() => ''),
    fsGet(`df_st_1_${id}`, ttl).catch(() => ''),
    fsGet(`df_li_1_${id}`, ttl).catch(() => ''),
    fsGet(`dc_1_${id}`, ttl).catch(() => ''),
  ]);
  if (!seed) throw new Error(`FS match ${id} not in the ${dayKey} day index`);

  const homeColor = colorFor(seed.homeName);
  const awayColor = colorFor(seed.awayName);
  const tl = timelineFrom(incidents, homeColor, awayColor, seed.homeName, seed.awayName);
  const st = statsFrom(stats);
  const lu = lineupsFrom(lineups);

  const homeXI = lu ? placeSide(lu.home, true, seed.homeName) : [];
  const awayXI = lu ? placeSide(lu.away, false, seed.awayName) : [];

  // Goals, assists and the two substitution markers are joined on Flashscore's own
  // player id, which both feeds publish — no name matching needed.
  const goals: Record<string, number> = {};
  const assists: Record<string, number> = {};
  for (const e of incidentsFrom(incidents).list) {
    for (const p of e.parts) {
      if (!p.id) continue;
      if (/goal/i.test(p.kind) && !/own goal|disallow|cancel/i.test(p.kind)) goals[p.id] = (goals[p.id] || 0) + 1;
      else if (/assist/i.test(p.kind)) assists[p.id] = (assists[p.id] || 0) + 1;
    }
  }
  const withEvents = (xi: EspnPlayer[]): EspnPlayer[] =>
    xi.map((p) => {
      const off = tl.subs.find((s) => s.offId && s.offId === p.id);
      return {
        ...p,
        goals: goals[p.id] || 0, assists: assists[p.id] || 0,
        subOff: !!off, subMin: off ? parseInt(off.min, 10) || null : null,
      };
    });
  // Goals and assists are joined on Flashscore's own player id, exactly as they
  // are for the starters — a substitute who scores carries the same badge on the
  // bench card that a starter carries on the pitch.
  const markBench = (rows: EspnBenchPlayer[]): EspnBenchPlayer[] =>
    rows.map((b) => {
      const on = tl.subs.find((s) => s.onId && s.onId === b.id);
      const scored = goals[b.id] || 0, made = assists[b.id] || 0;
      const played = on || scored || made;
      return played
        ? {
            ...b,
            goals: scored, assists: made,
            ...(on ? { subOn: true, subMin: parseInt(on.min, 10) || null } : null),
          }
        : b;
    });

  const scorers = (isHome: boolean) =>
    tl.rows.filter((r): r is Extract<TimelineRow, { kind: 'event' }> => r.kind === 'event' && r.isGoal && r.isHome === isHome)
      .map((r) => `${r.player} ${r.minute}`);

  const progress = seed.state === 'post' ? 100 : seed.state === 'pre' ? 0
    : Math.min(100, Math.round(((seed.minute || 0) / 90) * 100));

  return {
    // `league` is not a slug here — nothing downstream looks a Flashscore
    // competition up by one, and the Bzzoiro supplement keys off ESPN slugs only.
    league: 'fs', leagueName: seed.leagueName, leagueCountry: seed.leagueCountry, round: '',
    live: seed.live, statusLabel: seed.statusLabel, state: seed.state, progress, minute: seed.minute,
    kickoff: seed.kickoff,
    home: { name: seed.homeName, short: seed.homeShort, color: homeColor, logo: seed.homeLogo, score: seed.homeScore },
    away: { name: seed.awayName, short: seed.awayShort, color: awayColor, logo: seed.awayLogo, score: seed.awayScore },
    homeScorers: scorers(true), awayScorers: scorers(false),
    timeline: tl.rows, commentary: [],
    statGroups: st.groups, possHome: st.possHome, possAway: st.possAway, hasStats: st.groups.length > 0,
    formationHome: lu ? outfieldFormation(lu.home.formation) : '',
    formationAway: lu ? outfieldFormation(lu.away.formation) : '',
    homeLineup: withEvents(homeXI), awayLineup: withEvents(awayXI),
    benchHome: lu ? markBench(benchFrom(lu.home)) : [],
    benchAway: lu ? markBench(benchFrom(lu.away)) : [],
    substitutions: tl.subs.map((s) => ({ min: s.min, on: s.on, off: s.off, color: s.color, isHome: s.isHome })),
    hasLineups: homeXI.length > 0 || awayXI.length > 0,
    info: infoFrom(meta),
    tableRows: [] as TableRowVM[], hasTable: false, tableNote: '', tableGroup: '',
    coachHome: lu?.home.coach || '', coachAway: lu?.away.coach || '',
  };
}
