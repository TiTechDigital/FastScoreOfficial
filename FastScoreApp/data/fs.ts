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

import { roundName } from './look';
import { kickoffText } from './status';
import { fixText, mono, colorFor, type Sec, type EspnMatchView, type EspnPlayer, type EspnBenchPlayer, type EspnStatGroup } from './espn';
import { flagForCountry } from './fmb';
import type { Nav } from './nav';
import type { TimelineRow, TableRowVM } from './logic';
import { matchScore, normTeam } from './bzz';
import AsyncStorage from '@react-native-async-storage/async-storage';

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

// client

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

// A day feed is ~640 KB and the per-match feeds are under a kilobyte, so they do
// not deserve the same patience. Both need *some*: this module had no timeout at
// all, which meant a request that never answered — a network that drops the
// host, a captive portal, a DNS filter that swallows the `.ninja` TLD — left a
// promise pending for the life of the session. Flashscore then simply never
// appeared in the union, with nothing logged and nothing to see: the failure and
// "Flashscore had no matches today" looked identical.
const TIMEOUT_BULK_MS = 20_000;
const TIMEOUT_SMALL_MS = 8_000;

// One line per distinct failure, not per call — the fast lane polls this host
// every couple of seconds and would otherwise fill the log with one outage.
const moaned = new Set<string>();
const moan = (feed: string, err: unknown) => {
  const what = String((err as any)?.message || err);
  const kind = `${isBulk(feed) ? 'day' : 'match'}:${what}`;
  if (moaned.has(kind)) return;
  moaned.add(kind);
  console.warn(`[flashscore] ${feed} failed: ${what}`);
};

async function fsGet(feed: string, ttl = 60_000): Promise<string> {
  const store = cacheFor(feed);
  const hit = store.get(feed);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  if (inflight.has(feed)) return inflight.get(feed)!;
  const p = (async () => {
    await acquire();
    const ctrl = new AbortController();
    const timer = setTimeout(
      () => ctrl.abort(),
      isBulk(feed) ? TIMEOUT_BULK_MS : TIMEOUT_SMALL_MS,
    );
    try {
      const res = await fetch(FS + feed, { headers: { 'x-fsign': FSIGN }, signal: ctrl.signal });
      // 401 is the one worth naming: it means the site token below has been
      // rotated, and every call in this module will fail until it is updated.
      if (!res.ok) throw new Error(res.status === 401 ? 'FS 401 — x-fsign token rejected' : `FS ${res.status}`);
      const text = await res.text();
      store.delete(feed);
      store.set(feed, { at: Date.now(), data: text });
      const max = store === bulk ? MAX_BULK : MAX_SMALL;
      while (store.size > max) store.delete(store.keys().next().value as string);
      return text;
    } catch (err) {
      moan(feed, err);
      throw err;
    } finally {
      clearTimeout(timer);
      release();
      inflight.delete(feed);
    }
  })();
  inflight.set(feed, p);
  return p;
}

// record stream decoding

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

// day feed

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
// Half-time. Unread, it fell through to the kick-off estimate below, which keeps
// counting through the break — rows read "56'" while Flashscore said HT.
const AC_HALF_TIME = '38';
// A match that will not be played as scheduled, by its status code.
const AC_OFF: Record<string, string> = { '4': 'Postp.', '5': 'Canc.', '37': 'Abn.', '54': 'Awarded', '36': 'Interrupted', '43': 'Delayed' };
// Called off after kick-off. Verified against ESPN's STATUS_ABANDONED on the same
// fixture rather than assumed from the code's value.
const AC_ABANDONED = '37';
// Half-time is a quarter of an hour on every schedule this app shows, and the
// estimate below has to put it back into a clock measured from kick-off.
const HALF_TIME_MIN = 15;

const hhmmLocal = (epochSec: number) => {
  const d = new Date(epochSec * 1000);
  // An unparseable date is not 00:00 and it is certainly not "NaN:NaN", which is
  // what getHours() on an Invalid Date renders into the time column. A feed that
  // filed no kick-off gets an empty label, which every status helper downstream
  // (started/finished/notStarted in data/day.ts) already reads as "unknown".
  if (!isFinite(d.getTime())) return '';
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
// The most minutes past the end of a period that will be believed.
//
// The period codes are reliable but not instant: `AC` can still read "2nd Half"
// after the whistle, or through extra time, and clamping was how that was kept
// from rendering as "45+20'". Anything past this is treated as a stale code and
// falls back to the period figure, exactly as the old clamp did.
//
// Ten, measured against the live feed on 2026-09-04: with the ceiling at fifteen,
// five of 124 live rows rendered "90+9'" through "90+13'", which is longer than
// added time runs and is a stale period code or a cup tie already into extra
// time. Ten covers real stoppage — the eight-to-ten a fourth official holds up
// after a long VAR check — and refuses the rest.
const MAX_ADDED = 10;

/**
 * The clock, and how to write it.
 *
 * `minute` is the true running minute — 94 for a match four minutes past ninety.
 * It used to be clamped to 45 and 90, so every Flashscore-backed row froze on
 * "90'" for the whole of added time and added time never appeared on the Home
 * list at all. The clamp is now only a sanity guard (see MAX_ADDED).
 *
 * `label` splits the period from the minutes beyond it — "90+4'" — which is how
 * ESPN renders its own clock and how a scoreboard reads.
 */
function liveClock(m: Bag): { minute: number | null; label: string } {
  const split = (period: number, total: number) => {
    const added = total - period;
    if (added <= 0) return { minute: total, label: `${total}'` };
    if (added > MAX_ADDED) return { minute: period, label: `${period}'` };
    return { minute: total, label: `${period}+${added}'` };
  };
  const now = Date.now() / 1000;
  const since = Number(m.AO);
  if (isFinite(since) && since) {
    const mins = Math.floor((now - since) / 60) + 1;
    if (mins >= 0 && mins <= 130) {
      if (m.AC === AC_FIRST_HALF) return split(45, mins);
      if (m.AC === AC_SECOND_HALF) return split(90, 45 + mins);
    }
  }
  // A period code we do not know (a break before extra time, a shootout) is not
  // regular play; guessing a minute from the kick-off there is what ran the clock
  // on through a stoppage. Only a feed with no code at all is estimated.
  const ac = String(m.AC ?? '');
  if (ac && ac !== AC_FIRST_HALF && ac !== AC_SECOND_HALF) return { minute: null, label: '' };
  const est = liveMinute(m);
  return { minute: est, label: est != null ? `${est}'` : '' };
}

function liveMinute(m: Bag): number | null {
  const now = Date.now() / 1000;
  const kickoff = Number(m.ADE || m.AD);
  if (!isFinite(kickoff) || !kickoff) return null;
  const elapsed = Math.floor((now - kickoff) / 60) + 1;
  if (elapsed < 1 || elapsed > 160) return null;
  return Math.max(1, Math.min(elapsed > 45 + HALF_TIME_MIN ? elapsed - HALF_TIME_MIN : elapsed, 90));
}

function statusOf(m: Bag): { live: boolean; label: string; state: 'pre' | 'in' | 'post'; minute: number | null } {
  if (m.AB === AB_LIVE) {
    if (String(m.AC) === AC_HALF_TIME) return { live: true, label: 'HT', state: 'in', minute: 45 };
    const c = liveClock(m);
    return { live: true, label: c.label || 'LIVE', state: 'in', minute: c.minute };
  }
  if (m.AB === AB_DONE) {
    // A match called off after kick-off keeps the score it had reached, so the
    // "no score" test below does not catch it and it used to read a flat "FT".
    // Confirmed against ESPN, which returns STATUS_ABANDONED for the same fixture
    // (Chattanooga Red Wolves v Spokane Velocity, 2026-08-01, stopped at 17').
    if (m.AC === AC_ABANDONED) return { live: false, label: 'ABN', state: 'post', minute: null };
    // A finished record with no score at all is Flashscore's shape for a fixture
    // that never happened (postponed, cancelled, awarded); "FT 0-0" would be a lie.
    // Which of those it is, from the status code — Flashscore files them all as
    // "over" with no score, and the row used to read a bare "N/A" whether the
    // match was postponed, cancelled or awarded. Measured 2026-10-06: Madagascar
    // U23 v Comoros U23 came through as AC 5, and seven of the day's 221
    // fixtures as 4 or 5. The words are the ones calledOff() (data/day.ts)
    // already reads, so these rows get the same grey label and blank score as a
    // called-off fixture from any other source.
    if (m.AG == null && m.AH == null) {
      const off = AC_OFF[String(m.AC)] || 'Canc.';
      return { live: false, label: off, state: 'post', minute: null };
    }
    // The penalty columns exist only when the tie actually went that far — but
    // going that far is not the same as being settled there. A friendly that held
    // a shootout after a decisive ninety files RPA/RPB all the same, and "PEN" on
    // a 2-3 tells the reader the wrong story. Only a level score can have been
    // decided on spot kicks.
    const [pg, ph] = playedScore(m);
    const level = pg != null && ph != null && String(pg) === String(ph);
    // AC 10 is "after extra time" (Scarborough 1-2 Macclesfield on 2026-10-06,
    // 1-1 after ninety); it used to read a plain FT.
    const label = (m.RPA != null || m.RPB != null) && level ? 'PEN' : String(m.AC) === '10' ? 'AET' : 'FT';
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

// The score a shootout was taken at. Flashscore's AG/AH count a shootout win as
// one more goal for the winner — Accrington 1-1 Salford, 5-4 on penalties, comes
// through as AG 2, AH 1 on 2026-10-06, and the row read "FT 2-1" — while AT/AU
// keep the score at the end of play. Taken only when the two differ by exactly
// that one goal to the shootout winner, so a feed that ever stops inflating AG/AH
// is read as it is.
function playedScore(m: Bag): [string | undefined, string | undefined] {
  if (m.RPA == null || m.RPB == null || m.AT == null || m.AU == null || m.AG == null || m.AH == null) return [m.AG, m.AH];
  const [g, h, t, u, pa, pb] = [m.AG, m.AH, m.AT, m.AU, m.RPA, m.RPB].map(Number);
  if (![g, h, t, u, pa, pb].every(isFinite) || pa === pb) return [m.AG, m.AH];
  const homeWon = pa > pb;
  const inflated = homeWon ? g === t + 1 && h === u : h === u + 1 && g === t;
  return inflated ? [m.AT, m.AU] : [m.AG, m.AH];
}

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
    homeScore: score(playedScore(m)[0]), awayScore: score(playedScore(m)[1]),
    homeRedCards: Number(m.DE || m.DN || 0), awayRedCards: Number(m.DF || m.DO || 0),
    // RPA/RPB are the penalty-shootout columns, present only when a tie went
    // that far. They are the only record of how it was actually settled.
    homeShootout: m.RPA != null ? String(m.RPA) : '',
    awayShootout: m.RPB != null ? String(m.RPB) : '',
    // Flashscore's day feed says nothing about a tie's aggregate; the merge
    // fills these from ESPN when it has the same fixture (fillGaps in
    // data/day.ts).
    advanced: '' as '' | 'home' | 'away',
    advanceNote: '',
  };
}

// "ENGLAND: Premier League" → name "Premier League", country from the `ZY` field
// that follows (it carries the properly-cased spelling).
function splitHeader(za: string): { name: string; country: string } {
  const i = za.indexOf(':');
  // Flashscore repeats a stage name it also uses as the round — "Africa Cup of
  // Nations U23 - Qualification - Qualification". A part said twice in a row is
  // said once.
  const raw = fixText(i > 0 ? za.slice(i + 1).trim() : za) || za;
  const parts = raw.split(' - ').filter((p, k, a) => k === 0 || p.trim().toLowerCase() !== a[k - 1].trim().toLowerCase());
  return {
    name: parts.join(' - '),
    country: fixText(i > 0 ? za.slice(0, i) : ''),
  };
}

// Every fixture Flashscore has for a day, grouped by competition. Never rejects —
// the merge treats an empty result as "the other two sources only".
// Which competition stage each fixture belongs to, from wherever it was read —
// the day feed, a competition page, a club page. The match screen fetches the
// table with it directly, because the stage lookup by day only reaches a week.
const stageOf = new Map<string, { zee: string; zc: string }>();

export async function fsDaySections(day: Date, ttl = 60_000): Promise<Sec[]> {
  try {
    const text = await fsGet(`f_1_${dayOffset(day)}_3_en_1`, ttl);
    const ymd = fsYmd(day);
    const secs: Sec[] = [];
    let cur: Sec | null = null;
    let bag: Bag | null = null;
    let stage = { zee: '', zc: '' };
    const flush = () => { if (cur && bag) cur.matches.push(fsRow(bag, ymd)); bag = null; };
    for (const r of records(text)) {
      if (r.key === 'ZA') {
        flush();
        stage = { zee: '', zc: '' };
        const { name, country } = splitHeader(r.val);
        cur = {
          name, country, mono: mono(name), color: colorFor(name),
          // As with ESPN: resolved from the name and the country when tapped.
          nav: { type: 'competition', id: `name:${name}${country ? `@${country}` : ''}` } as Nav,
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
      // The competition's own Flashscore page. Opening the section goes there
      // rather than through a name search, which for a competition FotMob does
      // not index only ever found a different one (see fsCompetition).
      if (r.key === 'ZL') { if (!bag) cur.nav = { type: 'competition', id: `fsl:${r.val}` } as Nav; continue; }
      if (!bag && r.key === 'ZEE') { stage.zee = r.val; continue; }
      if (!bag && r.key === 'ZC') { stage.zc = r.val; continue; }
      if (r.key === 'AA') { flush(); bag = { AA: r.val }; if (stage.zee && stage.zc) stageOf.set(r.val, { ...stage }); continue; }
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

// fixture lookup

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
  if (hit) return hit;
  // Past the day feed's reach — it covers a week either side of today — the
  // fixture is found through the club's own page, which lists the whole season.
  // Without this a lower-division match from last month had no lineups at all:
  // FotMob publishes none for those leagues, and Flashscore could not be asked.
  if (Math.abs(Date.now() - kickoff.getTime()) < 6 * 86_400_000) return null;
  for (const name of [homeName, awayName]) {
    const hits = (await fsSearch(name, 'team')).filter((h) => matchScore(h.name, name) > 0).slice(0, 2);
    for (const h of hits) {
      const c = await fsClub(h.path).catch(() => null);
      if (!c) continue;
      for (const r of [...c.results, ...c.fixtures]) {
        const t = Date.parse(r.kickoff);
        if (!isFinite(t)) continue;
        const v = score(homeName, awayName, r.homeName, r.awayName, (t - kickoff.getTime()) / 60_000);
        if (v > best) { best = v; hit = { day: fsYmd(new Date(t)), id: r.eventId }; }
      }
      if (hit) return hit;
    }
  }
  return hit;
}

// match detail

const ratingBg = (v: number) => (v >= 7.5 ? '#1F9D55' : v >= 6.5 ? '#3D7EDB' : v >= 6 ? '#8892A4' : '#E0483E');

// Flashscore publishes six crops of the same face; `LPI` is the one sized for a
// list row, which is what every avatar in this app is.
const photoOf = (p: Bag) => {
  if (!p.LPI) return '';
  const url = fsImg(p.LPI);
  smallFaces.add(url);
  return url;
};

// The lineup feed is three consecutive sections — starters, substitutes, coaches
// — each split into a home block (`LC` = 1) and an away block (`LC` = 2).
// `LL` is the pitch slot inside the formation (1 = goalkeeper), `LJ` the shirt
// number, `LPR` the rating, `LQ` the nationality and `LD` the formation with a
// leading keeper digit.
// The coach record carries no face of its own (no `LPI`), only the profile path
// in `NU`; the photo is read off that page (see fsLineups).
type FsSide = { formation: string; xi: Bag[]; bench: Bag[]; coach: string; coachPath: string };

function lineupsFrom(text: string): { home: FsSide; away: FsSide } | null {
  const home: FsSide = { formation: '', xi: [], bench: [], coach: '', coachPath: '' };
  const away: FsSide = { formation: '', xi: [], bench: [], coach: '', coachPath: '' };
  let section = '';
  let side: FsSide | null = null;
  let cur: Bag | null = null;
  const flush = () => {
    if (!cur || !side) { cur = null; return; }
    if (section === 'xi') side.xi.push(cur);
    else if (section === 'bench') side.bench.push(cur);
    else if (section === 'coach' && !side.coach) {
      side.coach = fixText(cur.LI || cur.LN || '');
      side.coachPath = String(cur.NU || '');
    }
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
      // Flashscore's own player page — the only profile most of these players have.
      nav: { type: 'player', name, teamId: teamKey, num, pos, pid: p.NU ? `fs:${p.NU}` : '', photo: photoOf(p) || '', country: fixText(p.LQ || ''), rating: rating || '' } as Nav,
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
      pid: p.NU ? `fs:${p.NU}` : undefined,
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

// The shootout comes last, under its own "Penalties" header, as one record per
// kick: IA the side, IB the kick's number for that side — not a minute — and a
// part whose kind is "Penalty" or "Penalty missed". Read as ordinary incidents
// they sorted to the top of the timeline as goals at 1' to 5', so they are kept
// apart here (see shootoutFrom).
function incidentsFrom(text: string): { list: FsIncident[]; secondHalfAt: number; shootout: FsIncident[] } {
  const list: FsIncident[] = [];
  const shootout: FsIncident[] = [];
  let inPens = false;
  let secondHalfAt = -1;
  let cur: FsIncident | null = null;
  let part: FsPart | null = null;
  const closePart = () => { if (cur && part) cur.parts.push(part); part = null; };
  const close = () => { closePart(); cur = null; };
  const open = (cancelled: boolean): FsIncident => {
    close();
    const next: FsIncident = { isHome: true, minute: '', homeScore: '', awayScore: '', cancelled, parts: [] };
    (inPens ? shootout : list).push(next);
    return next;
  };
  for (const r of records(text)) {
    if (r.key === 'AC') {
      close();
      inPens = /penalt/i.test(r.val);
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
  return { list: list.filter((x) => x.parts.length), secondHalfAt, shootout: shootout.filter((x) => x.parts.length) };
}

/** Every kick of the shootout, in the order taken, with the running tally. */
function shootoutFrom(text: string): { player: string; isHome: boolean; scored: boolean; home: number; away: number }[] {
  let kicks = incidentsFrom(text).shootout;
  // Finished matches list the kicks first to last; a shootout in progress may
  // come newest first, like the rest of the live feed.
  if (kicks.length > 1 && (parseInt(kicks[0].minute, 10) || 0) > (parseInt(kicks[kicks.length - 1].minute, 10) || 0)) kicks = [...kicks].reverse();
  let h = 0, a = 0;
  return kicks.map((k) => {
    const part = k.parts.find((p) => /penalty/i.test(p.kind) && !/awarded/i.test(p.kind)) || k.parts[k.parts.length - 1];
    const scored = !!part && !/miss|saved/i.test(part.kind) && part.code !== '11';
    if (scored) { if (k.isHome) h++; else a++; }
    return { player: part?.who || '', isHome: k.isHome, scored, home: h, away: a };
  }).filter((k) => k.player);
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
  return isFinite(t) && t ? [{ label: 'Kick-off', value: kickoffText(new Date(t * 1000)) }] : [];
}

export type FsSeed = {
  homeName: string; awayName: string; kickoff: string;
  homeScore: string; awayScore: string;
  homeLogo: string; awayLogo: string;
  homeShort: string; awayShort: string;
  leagueName: string; leagueCountry: string;
  live: boolean; statusLabel: string; state: 'pre' | 'in' | 'post'; minute: number | null;
  // RPA/RPB are Flashscore's penalty-shootout columns — the only place it records
  // how a tie was actually settled.
  shootoutHome: string; shootoutAway: string;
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
  // Opened from a competition or club page: read there, whatever its date.
  const known = pageSeeds.get(id);
  if (known) return known;
  const base = dateFromYmd(dayKey);
  for (const off of [0, 1, -1]) {
    const day = new Date(base);
    day.setDate(day.getDate() + off);
    const secs = await fsDaySections(day, ttl).catch(() => [] as Sec[]);
    for (const s of secs) {
      const m = s.matches.find((x) => x.eventId === id);
      if (!m) continue;
      const done = m.timeLabel === 'FT' || m.timeLabel === 'PEN' || m.timeLabel === 'AET' || m.timeLabel === 'N/A';
      return {
        homeName: m.homeName, awayName: m.awayName, kickoff: m.kickoff,
        homeScore: m.homeScore === '–' ? '0' : m.homeScore,
        awayScore: m.awayScore === '–' ? '0' : m.awayScore,
        homeLogo: (m.homeLogo as any)?.uri || '', awayLogo: (m.awayLogo as any)?.uri || '',
        homeShort: m.homeShort, awayShort: m.awayShort,
        leagueName: s.name, leagueCountry: s.country,
        shootoutHome: (m as any).homeShootout || '',
        shootoutAway: (m as any).awayShootout || '',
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
  /**
   * `own` matters more than it looks. `isHome` is the side the goal is credited
   * to — see the timeline note above — and `player` is whoever put it in, who on
   * an own goal plays for the *other* side. A consumer that has the name and the
   * crediting side and not this flag will pair them, and the alert reads "GOAL
   * Arsenal 1-0 · Arsenal — Gabriel" with Gabriel a Como defender.
   */
  goals: { minute: string; isHome: boolean; player: string; own: boolean; penalty: boolean }[];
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
      // "Own goal" and "Penalty" both match /goal/i and neither is a reversal, so
      // both were arriving here indistinguishable from a goal in open play.
      goals.push({
        minute: e.minute.replace(/'?$/, "'"),
        isHome: e.isHome,
        player: goal.who,
        own: /own goal/i.test(goal.kind),
        penalty: /penalt/i.test(goal.kind),
      });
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
  /** Profile paths for the two coaches, and the faces read off them. */
  coachPathHome: string; coachPathAway: string;
  coachPhotoHome: string; coachPhotoAway: string;
  substitutions: { min: string; on: string; off: string; onId: string; offId: string; color: string; isHome: boolean }[];
};

// A coach's face by profile path. The lineup is re-read every few seconds while
// a match is live; the coach's page only needs reading once.
const coachFaces = new Map<string, Promise<string>>();
const coachFace = (path: string): Promise<string> => {
  if (!path) return Promise.resolve('');
  let p = coachFaces.get(path);
  if (!p) {
    // A miss is not remembered, so a failed request is tried again next poll.
    p = fsPlayer(path).then((r) => r?.photo || '').catch(() => '')
      .then((photo) => { if (!photo) coachFaces.delete(path); return photo; });
    coachFaces.set(path, p);
  }
  return p;
};

export async function fsLineups(...args: Parameters<typeof fsLineupsRaw>): Promise<FsLineups | null> {
  const v = await fsLineupsRaw(...args);
  if (v) {
    const face = coachFace;
    const [, home, away] = await Promise.all([withFaces(v), face(v.coachPathHome), face(v.coachPathAway)]);
    v.coachPhotoHome = home;
    v.coachPhotoAway = away;
  }
  return v;
}

async function fsLineupsRaw(
  dayKey: string, id: string, homeName: string, awayName: string, live = true
): Promise<FsLineups | null> {
  const ttl = live ? 8_000 : 5 * 60_000;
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
    coachPathHome: lu.home.coachPath, coachPathAway: lu.away.coachPath,
    coachPhotoHome: '', coachPhotoAway: '',
    // Neither FotMob nor Flashscore publishes an ESPN athlete id, so these stay
    // empty and the face lookup falls back to matching on the surname.
    substitutions: tl.subs.map((s) => ({ min: s.min, on: s.on, off: s.off, onId: '', offId: '', color: s.color, isHome: s.isHome })),
  };
}

export async function fsMatchView(dayKey: string, id: string, live = true): Promise<FsMatchView> {
  const v = await fsMatchViewRaw(dayKey, id, live);
  await Promise.all([withFaces(v), withTable(v, id)]);
  return v;
}

// The league table under a Flashscore match — the group both clubs are in. The
// other two sources fill it when they know the competition; below them (the
// Kosovar Superliga, most third tiers) nobody did, and the Table tab was absent.
async function withTable(v: FsMatchView, id: string) {
  if (v.hasTable) return;
  try {
    const st = stageOf.get(id);
    let groups: FsStandingsGroup[] = [];
    if (st) {
      const all = parseStandings(await fsGet(`to_${st.zee}_${st.zc}_1`, 10 * 60_000));
      const has = (g: FsStandingsGroup, n: string) => g.rows.some((r) => matchScore(r.name, n) > 0);
      const mine = all.find((g) => has(g, v.home.name) && has(g, v.away.name));
      if (mine) groups = [mine];
    }
    if (!groups.length) {
      const day = v.kickoff ? new Date(v.kickoff) : null;
      groups = await fsStandingsFor({ leagueName: v.leagueName, country: v.leagueCountry, home: v.home.name, away: v.away.name, day });
    }
    const g = groups[0];
    if (!g?.rows.length) return;
    const mine = (n: string) => matchScore(n, v.home.name) > 0 || matchScore(n, v.away.name) > 0;
    v.tableRows = g.rows.map((r) => ({
      pos: r.pos, name: r.name, color: colorFor(r.name), played: r.played, w: r.w, l: r.l,
      gd: `${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}`, pts: r.pts,
      zone: r.zone?.color || 'transparent', zoneLabel: r.zone?.label || undefined,
      form: [], highlight: mine(r.name),
      nav: { type: 'team', id: `name:${r.name}${v.leagueCountry ? `@${v.leagueCountry}` : ''}` } as Nav,
    }));
    v.hasTable = true;
    v.tableGroup = groups.length > 1 || /group/i.test(g.name) ? g.name : '';
  } catch {
    // No table; the tab stays hidden.
  }
}

async function fsMatchViewRaw(dayKey: string, id: string, live = true): Promise<FsMatchView> {
  const ttl = live ? 4_000 : 5 * 60_000;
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
    // Whole minutes only from this feed, so there is no second hand to run -
    // zero keeps the competition's own label on screen rather than inventing a
    // seconds value. data/detail.ts borrows ESPN's clock when it has one.
    clock: 0,
    shootoutKicks: shootoutFrom(incidents),
    shootoutHome: seed.shootoutHome,
    shootoutAway: seed.shootoutAway,
    // Flashscore reports no winner flag; the scoreline and the shootout say it.
    winner: '',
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
    substitutions: tl.subs.map((s) => ({ min: s.min, on: s.on, off: s.off, onId: '', offId: '', color: s.color, isHome: s.isHome })),
    hasLineups: homeXI.length > 0 || awayXI.length > 0,
    info: infoFrom(meta),
    tableRows: [] as TableRowVM[], hasTable: false, tableNote: '', tableGroup: '',
    coachHome: lu?.home.coach || '', coachAway: lu?.away.coach || '',
  };
}

// head-to-head
//
//   /2/x/feed/df_hh_1_{id}
//
// Three tabs, each with up to three lists: Overall, "{home} - Home" and
// "{away} - Away"; and in each, "Last matches: {home}", "Last matches: {away}"
// and "Head-to-head matches". Far deeper than FotMob's own h2h — 41 meetings for
// Farense v Chaves against FotMob's 15, 11 for Portugal v Norway against 4 — and
// the only source with each side's recent form alongside.

export type FsH2HMatch = {
  id: string;
  /** Kick-off, ms. */
  at: number;
  comp: string;
  home: string;
  away: string;
  homeLogo: string;
  awayLogo: string;
  homeScore: number;
  awayScore: number;
  /** Shoot-out score, "5-3", when the tie went to penalties. */
  pens: string;
  /** "AET" when it was settled in extra time. */
  extra: boolean;
  winner: 'home' | 'away' | null;
  /**
   * W / D / L for the club the list is about — the team in a "Last matches"
   * list, and this fixture's home side in a head-to-head list.
   */
  result: 'W' | 'D' | 'L';
};

export type FsH2HTab = { h2h: FsH2HMatch[]; lastHome: FsH2HMatch[]; lastAway: FsH2HMatch[] };
export type FsH2H = { overall: FsH2HTab; atHome: FsH2HTab; atAway: FsH2HTab };

const num0 = (v: string | undefined) => {
  const n = parseInt(String(v ?? ''), 10);
  return isFinite(n) ? n : NaN;
};

export async function fsH2H(id: string): Promise<FsH2H | null> {
  try {
    const text = await fsGet(`df_hh_1_${id}`, 30 * 60_000);
    if (!text) return null;
    const tabs: FsH2HTab[] = [];
    let tab: FsH2HTab | null = null;
    let list: 'h2h' | 'lastHome' | 'lastAway' | null = null;
    // Which "Last matches" list of the tab this is — the first is the home side's.
    let lastSeen = 0;
    // The participant id of this fixture's home side, learned from its own
    // "Last matches" list, so a head-to-head row can be scored from its side.
    let homeId = '';
    const homeIds = new Map<string, number>();

    for (const raw of text.split('~')) {
      const f: Bag = {};
      for (const r of records(raw)) if (!(r.key in f)) f[r.key] = r.val;
      if (f.KA != null) {
        tab = { h2h: [], lastHome: [], lastAway: [] };
        tabs.push(tab);
        list = null;
        lastSeen = 0;
        continue;
      }
      if (f.KB != null) {
        if (/^head-to-head/i.test(f.KB)) list = 'h2h';
        // Overall carries both sides' lists, home first. "{home} - Home" carries
        // only the home side's and "{away} - Away" only the away side's — so a
        // single list in the third tab is the away side's, not the first one.
        else {
          list = tabs.length === 3 ? 'lastAway' : tabs.length === 2 ? 'lastHome' : lastSeen === 0 ? 'lastHome' : 'lastAway';
          lastSeen++;
        }
        continue;
      }
      if (!tab || !list || f.KC == null) continue;
      // The fixture itself is listed once it has kicked off — it is not a past
      // meeting, and its score would still be moving.
      if (String(f.KP || '') === id) continue;

      // After extra time the final score is in REA/REB and KU/KT carries the
      // shoot-out-adjusted one; otherwise KU/KT is the score.
      const et = f.REA != null && f.REB != null;
      const hs = et ? num0(f.REA) : num0(f.KU);
      const as = et ? num0(f.REB) : num0(f.KT);
      if (!isFinite(hs) || !isFinite(as)) continue;
      const homeName = String(f.KJ || '');
      const awayName = String(f.KK || '');
      const winner = homeName.startsWith('*') ? 'home' : awayName.startsWith('*') ? 'away' : null;
      const wis = String(f.WIS || '');
      const m: FsH2HMatch = {
        id: String(f.KP || ''),
        at: (Number(f.KC) || 0) * 1000,
        comp: fixText(String(f.KF || '')),
        home: stripCountryTag(fixText(homeName.replace(/^\*/, ''))),
        away: stripCountryTag(fixText(awayName.replace(/^\*/, ''))),
        homeLogo: fsImg(String(f.EC || '')),
        awayLogo: fsImg(String(f.ED || '')),
        homeScore: hs,
        awayScore: as,
        pens: f.RPA != null && f.RPB != null ? `${f.RPA}-${f.RPB}` : '',
        extra: et && !(f.RPA != null && f.RPB != null),
        winner,
        result: wis.startsWith('w') ? 'W' : wis.startsWith('l') ? 'L' : 'D',
      };
      if (list === 'lastHome' && tabs.length === 1) {
        // The id that appears in every row of the home side's own list is its.
        for (const pid of [f.UQ, f.UO]) if (pid) homeIds.set(pid, (homeIds.get(pid) || 0) + 1);
      }
      if (list === 'h2h') (m as any)._ids = [String(f.UQ || ''), String(f.UO || '')];
      tab[list].push(m);
    }
    if (!tabs.length) return null;

    homeId = [...homeIds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    // A head-to-head row carries no W/D/L of its own; it is scored here from
    // this fixture's home side, wherever that side was playing in it.
    for (const t of tabs) {
      for (const m of t.h2h) {
        const [hid] = ((m as any)._ids || []) as string[];
        delete (m as any)._ids;
        const homeWasHome = !homeId || hid === homeId;
        if (!m.winner) m.result = 'D';
        else m.result = (m.winner === 'home') === homeWasHome ? 'W' : 'L';
      }
    }
    const empty: FsH2HTab = { h2h: [], lastHome: [], lastAway: [] };
    return { overall: tabs[0] || empty, atHome: tabs[1] || empty, atAway: tabs[2] || empty };
  } catch {
    return null;
  }
}

// standings: the official legend
//
// Flashscore's standings feed carries the legend exactly as Flashscore shows it
// under every table — "Promotion - UEFA Nations League (League A)", "UEFA
// Nations League (Relegation - League B/C)", "Champions League (Qualification)"
// — with its colour, and each row names the band it is in:
//
//   /2/x/feed/to_{ZEE}_{ZC}_1
//     TV÷r1|UEFA Nations League (Relegation - League B/C)|BD0000   a legend entry
//     TE÷Group 1                                                 a group starts
//     TR÷4¬TU÷r1¬TUC÷BD0000¬TN÷North Macedonia                    a row in band r1
//
// ZEE and ZC are the competition's season and stage ids, from the section header
// of the day feed. Verified 2026-10-06 against Nations League B: the four
// fourth-placed sides in r1, the leaders in q1, the runners-up in q2.

export type FsZone = { label: string; color: string };
export type FsStandingsRow = {
  pos: number; name: string; zone: FsZone | null;
  /** Flashscore's own numbers for the row: TM, TW, TDR, TL, TG ("8:1"), TP. */
  played: number; w: number; d: number; l: number; gf: number; ga: number; pts: number;
};
export type FsStandingsGroup = { name: string; rows: FsStandingsRow[] };

type FsStage = { name: string; country: string; zee: string; zc: string; teams: string[] };

/** Every competition on a day's feed, with its ids and the clubs playing in it. */
async function fsStagesForDay(day: Date): Promise<FsStage[]> {
  try {
    const text = await fsGet(`f_1_${dayOffset(day)}_3_en_1`, 5 * 60_000);
    const out: FsStage[] = [];
    let cur: FsStage | null = null;
    for (const r of records(text)) {
      if (r.key === 'ZA') { const h = splitHeader(r.val); cur = { name: h.name, country: h.country, zee: '', zc: '', teams: [] }; out.push(cur); continue; }
      if (!cur) continue;
      if (r.key === 'ZEE') cur.zee = r.val;
      else if (r.key === 'ZC') cur.zc = r.val;
      else if (r.key === 'AE' || r.key === 'AF') cur.teams.push(stripCountryTag(fixText(r.val)));
    }
    return out.filter((s) => s.zee && s.zc);
  } catch {
    return [];
  }
}

function parseStandings(text: string): FsStandingsGroup[] {
  const legend = new Map<string, FsZone>();
  for (const r of records(text)) {
    if (r.key !== 'TV') continue;
    const [code, label, color] = r.val.split('|');
    if (code && label) legend.set(code, { label: fixText(label), color: color ? `#${color.replace(/^#/, '')}` : '#8C99AC' });
  }
  const groups: FsStandingsGroup[] = [];
  let g: FsStandingsGroup | null = null;
  let row: FsStandingsRow | null = null;
  // Only the first table in the feed (Overall): home and away follow it.
  let tables = 0;
  for (const r of records(text)) {
    if (r.key === 'TZS') { tables++; if (tables > 1) break; continue; }
    if (r.key === 'TE') { g = { name: fixText(r.val), rows: [] }; groups.push(g); continue; }
    if (r.key === 'TR') {
      if (!g) { g = { name: '', rows: [] }; groups.push(g); }
      row = { pos: Number(r.val) || g.rows.length + 1, name: '', zone: null, played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 };
      g.rows.push(row);
      continue;
    }
    if (!row) continue;
    if (r.key === 'TU') row.zone = legend.get(r.val) || null;
    else if (r.key === 'TN') row.name = fixText(r.val);
    else if (r.key === 'TM') row.played = Number(r.val) || 0;
    else if (r.key === 'TW') row.w = Number(r.val) || 0;
    else if (r.key === 'TDR') row.d = Number(r.val) || 0;
    else if (r.key === 'TL') row.l = Number(r.val) || 0;
    else if (r.key === 'TP') row.pts = Number(r.val) || 0;
    else if (r.key === 'TG') { const [a, b] = r.val.split(':'); row.gf = Number(a) || 0; row.ga = Number(b) || 0; }
  }
  return groups.filter((x) => x.rows.length);
}

const holds = (names: string[], team: string) => names.some((n) => matchScore(n, team) >= 60);

// Which Flashscore competition each club was last seen in, kept on the phone.
// The day feeds only name a competition while it has matches within a few days,
// so a league on a break could not be found at all; once any of its clubs has
// been seen, its table can be fetched directly for the rest of the season.
type StageRef = { zee: string; zc: string; at: number };
const STAGE_KEY = 'fs.stages.v1';
const stageByClub = new Map<string, StageRef>();
let stagesLoaded: Promise<void> | null = null;
const clubKeyOf = (n: string) => n.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
function loadStages() {
  if (!stagesLoaded) {
    stagesLoaded = AsyncStorage.getItem(STAGE_KEY)
      .then((raw) => { if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, StageRef>)) stageByClub.set(k, v); })
      .catch(() => {});
  }
  return stagesLoaded;
}
let saveTimer: any = null;
function rememberStage(stage: FsStage) {
  const ref = { zee: stage.zee, zc: stage.zc, at: Date.now() };
  for (const t of stage.teams) stageByClub.set(clubKeyOf(t), ref);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // A season's worth of clubs; older than ten months is last season's ids.
    const fresh: Record<string, StageRef> = {};
    for (const [k, v] of stageByClub) if (Date.now() - v.at < 300 * 86_400_000) fresh[k] = v;
    AsyncStorage.setItem(STAGE_KEY, JSON.stringify(fresh)).catch(() => {});
  }, 2000);
}
// The stage most of these clubs were last seen in, if any.
function rememberedStage(names: string[]): FsStage | undefined {
  const votes = new Map<string, { ref: StageRef; n: number }>();
  for (const name of names) {
    const ref = stageByClub.get(clubKeyOf(name));
    if (!ref) continue;
    const k = ref.zee + '_' + ref.zc;
    votes.set(k, { ref, n: (votes.get(k)?.n || 0) + 1 });
  }
  let best: { ref: StageRef; n: number } | undefined;
  for (const v of votes.values()) if (!best || v.n > best.n) best = v;
  const need = names.length >= 4 ? 2 : 1;
  return best && best.n >= need ? { name: '', country: '', zee: best.ref.zee, zc: best.ref.zc, teams: [] } : undefined;
}

/**
 * Flashscore's standings for the competition a fixture is in — every group, or
 * only the group holding the two clubs when `home`/`away` are given and found.
 * Searched on the fixture's day, then the days either side.
 */
export async function fsStandingsFor(
  opts: { leagueName?: string; country?: string; home?: string; away?: string; teams?: string[]; day?: Date | null }
): Promise<FsStandingsGroup[]> {
  const base = opts.day && isFinite(opts.day.getTime()) ? opts.day : new Date();
  // Three days either side first; a league on a break (an international week)
  // has no fixtures that close, so the search widens to a week before giving up
  // and the table falling back to another source's wording.
  const near = [0, -1, 1, -2, 2, -3, 3], wide = [-4, 4, -5, 5, -6, 6, -7, 7];
  const at = (d: number) => { const x = new Date(base); x.setDate(x.getDate() + d); return x; };
  const days = near.map(at);
  await loadStages();
  const known = [opts.home, opts.away, ...(opts.teams || [])].filter(Boolean) as string[];

  // Every competition that could be the one, best first. The remembered one is
  // only a hint: a national side plays the Nations League, qualifiers and
  // friendlies in the same month, and "last seen in" a friendly sent the League
  // A lookup to the friendlies table — which then matched no group, and the
  // whole division quietly kept the other source's legend.
  const cands: FsStage[] = [];
  const add = (st?: FsStage) => { if (st && !cands.some((c) => c.zee === st.zee && c.zc === st.zc)) cands.push(st); };
  if (known.length) add(rememberedStage(known));
  const scored: { st: FsStage; hits: number }[] = [];
  for (const day of days) {
    for (const st of await fsStagesForDay(day)) {
      let hits = 0;
      if (opts.home && opts.away && holds(st.teams, opts.home) && holds(st.teams, opts.away)) hits = 1000;
      else if (opts.teams?.length) hits = opts.teams.filter((t) => holds(st.teams, t)).length;
      if (hits >= 2) scored.push({ st, hits });
    }
    // Enough to choose from once a strong candidate is in hand.
    if (scored.some((x) => x.hits >= 1000 || x.hits >= Math.min(6, Math.ceil((opts.teams?.length || 0) * 0.5)))) break;
  }
  scored.sort((x, y) => y.hits - x.hits);
  for (const x of scored.slice(0, 4)) add(x.st);
  if (opts.leagueName && !cands.length) {
    // The closest name, not the first close one: "Nations League - League A"
    // and "- League B" score within a point of each other, so an exact spelling
    // has to win outright; near misses must agree on the last word.
    const want = opts.leagueName.toLowerCase().replace(/\s+/g, ' ').trim();
    const last = (x: string) => x.toLowerCase().trim().split(/\s+/).pop();
    for (const day of days.slice(0, 3)) {
      for (const st of await fsStagesForDay(day)) {
        if (opts.country && st.country && matchScore(st.country, opts.country) < 60) continue;
        const exact = st.name.toLowerCase().replace(/\s+/g, ' ').trim() === want;
        const score = exact ? 1000 : last(st.name) === last(opts.leagueName) ? matchScore(st.name, opts.leagueName) : 0;
        if (score >= 90) add(st);
      }
    }
  }

  const verify = async (list: FsStage[]): Promise<FsStandingsGroup[] | null> => {
  for (const st of list) {
    let groups: FsStandingsGroup[] = [];
    try { groups = parseStandings(await fsGet(`to_${st.zee}_${st.zc}_1`, 2 * 60_000)); } catch { continue; }
    if (!groups.length) continue;
    const names = groups.flatMap((g) => g.rows.map((r) => r.name));
    if (opts.home && opts.away) {
      const mine = groups.find((g) => holds(g.rows.map((r) => r.name), opts.home!) && holds(g.rows.map((r) => r.name), opts.away!));
      if (!mine) continue;
      rememberStage({ ...st, teams: names });
      return [mine];
    }
    if (known.length) {
      const found = known.filter((t) => holds(names, t)).length;
      if (found < Math.ceil(known.length * 0.6)) continue;
    }
    rememberStage({ ...st, teams: names });
    return groups;
  }
  return null;
  };

  // The first candidate whose table actually holds these clubs.
  const first = await verify(cands);
  if (first) return first;
  // Nothing near the date: look further out for the same clubs.
  if (!(opts.teams?.length || (opts.home && opts.away))) return [];
  const more: { st: FsStage; hits: number }[] = [];
  for (const d of wide) {
    for (const st of await fsStagesForDay(at(d))) {
      if (cands.some((c) => c.zee === st.zee && c.zc === st.zc)) continue;
      let hits = 0;
      if (opts.home && opts.away && holds(st.teams, opts.home) && holds(st.teams, opts.away)) hits = 1000;
      else if (opts.teams?.length) hits = opts.teams.filter((t) => holds(st.teams, t)).length;
      if (hits >= 2) more.push({ st, hits });
    }
    if (more.length) break;
  }
  more.sort((x, y) => y.hits - x.hits);
  return (await verify(more.slice(0, 4).map((x) => x.st))) || [];
}

// The zones Flashscore gave each table, kept on the phone. A league between
// fixtures (an international week) cannot be looked up on Flashscore by date,
// and its legend used to fall back to the other source's wording until it
// played again — so the same table read two different ways from one week to the
// next. Once Flashscore's zones have been seen for a table they are kept, by
// finishing position, and used whenever Flashscore cannot be reached.
type ZoneMemo = { at: number; zones: [number, string, string][] };
const ZONE_KEY = 'fs.zones.v1';
const zoneMemo = new Map<string, ZoneMemo>();
let zonesLoaded = false;
function loadZones() {
  if (zonesLoaded) return;
  zonesLoaded = true;
  AsyncStorage.getItem(ZONE_KEY)
    .then((raw) => { if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, ZoneMemo>)) zoneMemo.set(k, v); })
    .catch(() => {});
}
loadZones();
let zoneSave: any = null;
const tableKey = (names: string[]) => names.map(clubKeyOf).sort().join('|');
function rememberZones(names: string[], zones: [number, string, string][]) {
  if (!zones.some((z) => z[1])) return;
  zoneMemo.set(tableKey(names), { at: Date.now(), zones });
  clearTimeout(zoneSave);
  zoneSave = setTimeout(() => {
    const out: Record<string, ZoneMemo> = {};
    // A season's tables; older than ten months is last season's.
    for (const [k, v] of zoneMemo) if (Date.now() - v.at < 300 * 86_400_000) out[k] = v;
    AsyncStorage.setItem(ZONE_KEY, JSON.stringify(out)).catch(() => {});
  }, 1500);
}
function rememberedZones<T extends TableRowVM>(rows: T[]): T[] | null {
  const memo = zoneMemo.get(tableKey(rows.map((r) => r.name)));
  if (!memo) return null;
  const byPos = new Map(memo.zones.map(([pos, label, color]) => [pos, { label, color }]));
  return rows.map((r, i) => {
    const z = byPos.get(r.pos || i + 1);
    return z && z.label ? { ...r, zone: z.color, zoneLabel: z.label } : { ...r, zone: 'transparent', zoneLabel: undefined };
  });
}

/**
 * A table drawn from any source, ranked and labelled the way Flashscore has it.
 *
 * The matching Flashscore group is the one holding most of these clubs (75% at
 * least, or it is not the same table and the rows are left alone). Then:
 *
 *   - the published table takes Flashscore's order, positions, played, W/D/L,
 *     goal difference, points and zone — the crest, link and highlight stay
 *     with the club from the source the screen built the rows from;
 *   - a live projection (rows carrying `playing`, data/table.ts) keeps its own
 *     projected numbers and order, and takes Flashscore's zone by position —
 *     a zone belongs to a finishing place, not to a club.
 */
export function withFsZones<T extends TableRowVM & { playing?: boolean }>(rows: T[], groups: FsStandingsGroup[]): T[] {
  if (!rows.length) return rows;
  let best: FsStandingsGroup | null = null, bestHits = 0;
  for (const g of groups) {
    const hits = rows.filter((r) => holds(g.rows.map((x) => x.name), r.name)).length;
    if (hits > bestHits) { bestHits = hits; best = g; }
  }
  if (!best || bestHits < Math.ceil(rows.length * 0.75)) return rememberedZones(rows) || rows;
  const fsRows = best.rows;
  rememberZones(rows.map((r) => r.name), fsRows.map((x) => [x.pos, x.zone?.label || '', x.zone?.color || '']));
  const zoneOf = (z: FsZone | null) => (z ? { zone: z.color, zoneLabel: z.label } : { zone: 'transparent', zoneLabel: undefined });

  if (rows.some((r) => r.playing)) {
    const byPos = new Map(fsRows.map((x) => [x.pos, x]));
    return rows.map((r, i) => ({ ...r, ...zoneOf(byPos.get(r.pos || i + 1)?.zone ?? null) }));
  }

  const used = new Set<T>();
  const ranked: T[] = [];
  for (const x of [...fsRows].sort((a, b) => a.pos - b.pos)) {
    let hit: T | undefined, score = 0;
    for (const r of rows) {
      if (used.has(r)) continue;
      const sc = matchScore(x.name, r.name);
      if (sc > score) { score = sc; hit = r; }
    }
    if (!hit || score < 60) continue;
    used.add(hit);
    const gd = x.gf - x.ga;
    ranked.push({
      ...hit,
      pos: x.pos,
      played: x.played || hit.played,
      w: x.w, l: x.l,
      gd: (gd > 0 ? '+' : '') + gd,
      pts: x.pts,
      ...zoneOf(x.zone),
    });
  }
  // A club the names did not pair — "Turkiye" here, "Turkey" there; "Czechia"
  // and "Czech Republic" — takes the Flashscore row left over at the same place
  // in the table. Only leftovers pair this way, so a real mismatch elsewhere
  // cannot pull a club out of its row.
  const leftFs = fsRows.filter((x) => !ranked.some((r) => r.pos === x.pos)).sort((a, b) => a.pos - b.pos);
  const leftRows = rows.filter((r) => !used.has(r)).sort((a, b) => (a.pos || 999) - (b.pos || 999));
  if (leftFs.length === leftRows.length) {
    leftRows.forEach((r, i) => {
      const x = leftFs[i];
      const gd = x.gf - x.ga;
      ranked.push({ ...r, pos: x.pos, played: x.played || r.played, w: x.w, l: x.l, gd: (gd > 0 ? '+' : '') + gd, pts: x.pts, ...zoneOf(x.zone) });
    });
  } else {
    // Anyone Flashscore did not list keeps their place at the bottom rather
    // than vanishing from the table.
    for (const r of leftRows) ranked.push(r);
  }
  return ranked.sort((a, b) => (a.pos || 999) - (b.pos || 999));
}

// competition and club pages
//
// Below the leagues FotMob and ESPN index — the cups of Italy's lower tiers,
// Switzerland's 1. Liga Classic groups, most third divisions on earth — the
// other two directories have nothing, and matching such a name against them only
// ever found something else with half the name: "Coppa Italia Serie D" opened
// Brazil's Serie D, "1.Liga Classic Group 3" the Czech 1. Liga. Flashscore lists
// these on the Home screen to begin with, and its own competition and club pages
// carry the whole season: every result and fixture with its round ("1/32-finals",
// "Round 7"), and the table through the standings feed already used here. Those
// pages embed their data as the same ¬/÷ record stream the feeds use, so they
// parse with the same reader.

const FS_WEB = 'https://www.flashscore.com';
const FS_SEARCH = 'https://s.livesport.services/api/v2/search/';
const WEB_HEADERS = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36' };

const pages = new Map<string, { at: number; p: Promise<Record<string, string>> }>();

/** The record streams a Flashscore web page embeds, by name ("results", "fixtures"). */
function fsPage(path: string, ttl = 10 * 60_000): Promise<Record<string, string>> {
  const hit = pages.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  const p = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(FS_WEB + path, { headers: WEB_HEADERS, signal: ctrl.signal });
      if (!res.ok) throw new Error(`FS page ${res.status}`);
      const html = await res.text();
      const out: Record<string, string> = {};
      const re = /cjs\.initialFeeds\[['"]([^'"]+)['"]\]\s*=\s*\{\s*data:\s*`([^`]*)`/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(html))) out[m[1]] = m[2];
      const title = /<meta property="og:title" content="([^"]*)"/.exec(html);
      if (title) out._title = title[1];
      return out;
    } finally {
      clearTimeout(timer);
    }
  })();
  pages.set(path, { at: Date.now(), p });
  p.catch(() => pages.delete(path));
  while (pages.size > 40) pages.delete(pages.keys().next().value as string);
  return p;
}

/**
 * The season a run of fixtures belongs to, written the way FotMob writes it:
 * "2026/2027" for one that crosses the new year, "2026" for one that does not.
 */
export function fsSeasonOf(rows: { kickoff: string }[]): string {
  const ts = rows.map((r) => Date.parse(r.kickoff)).filter((t) => isFinite(t) && t > 0);
  if (!ts.length) return '';
  // The season of the latest match, read from the year before it. Spanning the
  // oldest row to the newest one gave "2025/2027" to a club whose list held last
  // autumn's results beside next spring's fixtures.
  const last = Math.max(...ts);
  const window = ts.filter((t) => t > last - 330 * 86_400_000).map((t) => new Date(t));
  const end = new Date(last);
  const y = end.getFullYear();
  const oneYear = window.every((d) => d.getFullYear() === y);
  if (!oneYear) return end.getMonth() >= 6 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
  // Within one calendar year it is a calendar season ("2026"): a split season's
  // fixture list always runs on into the next year, while Colombia's Clausura or
  // a Brazilian state second division begins and ends inside one.
  return String(y);
}

export type FsPageRow = ReturnType<typeof fsRow> & { round: string; homeId: string; awayId: string; homePath: string; awayPath: string };
export type FsPageSection = {
  name: string; country: string; logo: string; path: string; zee: string; zc: string;
  rows: FsPageRow[];
};

// Fixtures read off a competition or club page, kept so their match screens open.
// The match screen finds a Flashscore fixture through the day feed it was listed
// under, and the day feed only reaches a week either side of today — a result
// from August, opened from the competition page, was "not in the day index".
const pageSeeds = new Map<string, FsSeed>();

function seedOf(r: ReturnType<typeof fsRow>, s: { name: string; country: string }): FsSeed {
  const done = r.timeLabel === 'FT' || r.timeLabel === 'PEN' || r.timeLabel === 'AET' || r.timeLabel === 'N/A';
  return {
    homeName: r.homeName, awayName: r.awayName, kickoff: r.kickoff,
    homeScore: r.homeScore === '–' ? '0' : r.homeScore,
    awayScore: r.awayScore === '–' ? '0' : r.awayScore,
    homeLogo: (r.homeLogo as any)?.uri || '', awayLogo: (r.awayLogo as any)?.uri || '',
    homeShort: r.homeShort, awayShort: r.awayShort,
    leagueName: s.name, leagueCountry: s.country,
    shootoutHome: r.homeShootout || '', shootoutAway: r.awayShootout || '',
    live: r.live, statusLabel: r.timeLabel,
    state: r.live ? 'in' : done ? 'post' : 'pre',
    minute: r.live ? parseInt(String(r.timeLabel), 10) || null : null,
  };
}

/** A page's record stream → its competitions, each with its fixtures. */
function pageSections(text: string): FsPageSection[] {
  const out: FsPageSection[] = [];
  let cur: FsPageSection | null = null;
  let bag: Bag | null = null;
  const flush = () => {
    if (!cur || !bag) { bag = null; return; }
    const t = Number(bag.AD);
    const day = isFinite(t) && t ? fsYmd(new Date(t * 1000)) : fsYmd(new Date());
    const row = fsRow(bag, day);
    const full: FsPageRow = {
      ...row, round: roundName(fixText(bag.ER || ''), cur.name), homeId: bag.PX || '', awayId: bag.PY || '',
      homePath: bag.PX && bag.WU ? `/team/${bag.WU}/${bag.PX}/` : '',
      awayPath: bag.PY && bag.WV ? `/team/${bag.WV}/${bag.PY}/` : '',
    };
    cur.rows.push(full);
    pageSeeds.set(String(bag.AA), seedOf(row, cur));
    if (cur.zee && cur.zc) stageOf.set(String(bag.AA), { zee: cur.zee, zc: cur.zc });
    bag = null;
  };
  for (const r of records(text)) {
    if (r.key === 'ZA') {
      flush();
      const h = splitHeader(r.val);
      cur = { name: h.name, country: h.country, logo: '', path: '', zee: '', zc: '', rows: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (!bag) {
      if (r.key === 'ZY') { cur.country = fixText(r.val) || cur.country; continue; }
      if (r.key === 'ZEE') { cur.zee = r.val; continue; }
      if (r.key === 'ZC') { cur.zc = r.val; continue; }
      if (r.key === 'ZL') { cur.path = r.val; continue; }
      if (r.key === 'OAJ') { cur.logo = fsImg(r.val); continue; }
    }
    if (r.key === 'AA') { flush(); bag = { AA: r.val }; continue; }
    if (bag) bag[r.key] = r.val;
  }
  flush();
  return out;
}

export type FsCompetition = {
  name: string; country: string; logo: string; path: string;
  results: FsPageRow[]; fixtures: FsPageRow[];
  standings: FsStandingsGroup[];
};

/** A competition's season from its Flashscore page: `/football/italy/coppa-italia-serie-d/`. */
export async function fsCompetition(path: string): Promise<FsCompetition | null> {
  const base = path.endsWith('/') ? path : `${path}/`;
  const [res, fix] = await Promise.all([
    fsPage(`${base}results/`).catch(() => ({} as Record<string, string>)),
    fsPage(`${base}fixtures/`).catch(() => ({} as Record<string, string>)),
  ]);
  const rs = pageSections(res.results || res['summary-results'] || '');
  const fx = pageSections(fix.fixtures || fix['summary-fixtures'] || '');
  const head = rs[0] || fx[0];
  if (!head) return null;
  const all = (secs: FsPageSection[]) => secs.flatMap((s) => s.rows);
  const results = all(rs).filter((r) => !r.live && r.homeScore !== '–');
  const fixtures = [...all(fx), ...all(rs).filter((r) => r.live)];
  let standings: FsStandingsGroup[] = [];
  const zee = head.zee || fx[0]?.zee || '', zc = head.zc || fx[0]?.zc || '';
  if (zee && zc) {
    try { standings = parseStandings(await fsGet(`to_${zee}_${zc}_1`, 10 * 60_000)); } catch { standings = []; }
  }
  return {
    name: head.name, country: head.country, logo: head.logo || fx[0]?.logo || '',
    path: base, results, fixtures, standings,
  };
}

export type FsSeason = { season: string; path: string; winner: string; winnerLogo: string; winnerPath: string };
const archives = new Map<string, Promise<FsSeason[]>>();

/**
 * Every season Flashscore keeps for a competition, newest first, with the page
 * each one lives on and who won it.
 */
export function fsArchive(path: string): Promise<FsSeason[]> {
  const base = (path.endsWith('/') ? path : `${path}/`).replace(/-\d{4}(-\d{4})?\/$/, '/');
  const hit = archives.get(base);
  if (hit) return hit;
  const p = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(`${FS_WEB}${base}archive/`, { headers: WEB_HEADERS, signal: ctrl.signal });
      if (!res.ok) throw new Error(`FS archive ${res.status}`);
      const data = windowJson(await res.text(), 'league_archive_data');
      return (Array.isArray(data?.seasons) ? data.seasons : []).map((s: any): FsSeason => {
        const w = s?.winners?.['1'];
        return {
          season: (/(\d{4}(?:\/\d{4})?)\s*$/.exec(String(s?.name || '')) || [])[1] || '',
          path: String(s?.url || ''),
          winner: fixText(String(w?.name || '')),
          winnerLogo: String(w?.logoPath || ''),
          winnerPath: w?.isTeam ? String(w?.url || '') : '',
        };
      }).filter((s: FsSeason) => s.season && s.path);
    } finally {
      clearTimeout(timer);
    }
  })();
  archives.set(base, p);
  p.catch(() => archives.delete(base));
  return p;
}

export type FsClub = {
  id: string; name: string; logo: string; country: string; path: string;
  results: (FsPageRow & { competition: string; competitionPath: string })[];
  fixtures: (FsPageRow & { competition: string; competitionPath: string })[];
  /** The league the club plays in — where most of its matches are, among those with a table. */
  league: { name: string; country: string; path: string; table: FsStandingsGroup | null } | null;
};

/** A club's season from its Flashscore page: `/team/paganese/tpTsD0cK/`. */
export async function fsClub(path: string): Promise<FsClub | null> {
  const id = (/\/team\/[^/]+\/([^/]+)\/?$/.exec(path) || [])[1] || '';
  if (!id) return null;
  const base = path.endsWith('/') ? path : `${path}/`;
  const [res, fix] = await Promise.all([
    fsPage(`${base}results/`).catch(() => ({} as Record<string, string>)),
    fsPage(`${base}fixtures/`).catch(() => ({} as Record<string, string>)),
  ]);
  const tag = (secs: FsPageSection[]) =>
    secs.flatMap((s) => s.rows.map((r) => ({ ...r, competition: s.name, competitionPath: s.path })));
  const rsSecs = pageSections(res.results || res['summary-results'] || '');
  const fxSecs = pageSections(fix.fixtures || fix['summary-fixtures'] || '');
  const results = tag(rsSecs).filter((r) => !r.live && r.homeScore !== '–');
  const fixtures = tag(fxSecs);
  const any = [...results, ...fixtures][0];
  if (!any) return null;
  const mineHome = (r: FsPageRow) => r.homeId === id;
  const sample = [...results, ...fixtures].find((r) => r.homeId === id || r.awayId === id) || any;
  const name = mineHome(sample) ? sample.homeName : sample.awayName;
  const logo = ((mineHome(sample) ? sample.homeLogo : sample.awayLogo) as any)?.uri || '';

  // The league: the competition it is playing in now, among those whose table
  // has it. Counting matches picked last season's — 36 played against 6 this
  // season — so Vllaznia, 12th, read 1st on 63 points. The most recent fixture
  // decides instead, and a stage with this season's fixtures still to come wins
  // over everything already finished.
  const secs = [...fxSecs, ...rsSecs];
  const counts = new Map<string, { s: FsPageSection; n: number; last: number }>();
  for (const s of secs) {
    const k = `${s.zee}_${s.zc}`;
    const c = counts.get(k) || { s, n: 0, last: 0 };
    c.n += s.rows.length;
    for (const r of s.rows) c.last = Math.max(c.last, Date.parse(r.kickoff) || 0);
    counts.set(k, c);
  }
  let league: FsClub['league'] = null;
  // A club's league is a domestic one. A continental cup played midweek is the
  // most recent fixture for Công An Hà Nội, and its group table read as the
  // club's league; it only counts when there is no domestic table at all.
  const abroad = (s: FsPageSection) => /^(world|europe|asia|africa|oceania|south america|north (and )?central america|americas|international)$/i.test(s.country || '') || /friendl/i.test(s.name || '');
  const ranked = [...counts.values()].sort((a, b) => Number(abroad(a.s)) - Number(abroad(b.s)) || b.last - a.last || b.n - a.n);
  for (const { s } of ranked.slice(0, 5)) {
    if (!s.zee || !s.zc) continue;
    let groups: FsStandingsGroup[] = [];
    try { groups = parseStandings(await fsGet(`to_${s.zee}_${s.zc}_1`, 10 * 60_000)); } catch { continue; }
    const g = groups.find((x) => x.rows.some((r) => matchScore(r.name, name) > 0));
    if (g) { league = { name: s.name, country: s.country, path: s.path, table: g }; break; }
  }
  if (!league) {
    const top = ranked[0]?.s;
    if (top) league = { name: top.name, country: top.country, path: top.path, table: null };
  }
  const country = league?.country || secs[0]?.country || '';
  return { id, name, logo, country, path: base, results, fixtures, league };
}

export type FsHit = { id: string; name: string; url: string; country: string; image: string; path: string };

const slugOf = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Flashscore's own search: clubs (`team`) or competitions (`tournament`), men's
 * football only, with the country each is filed under and the path of its page.
 */
export async function fsSearch(q: string, kind: 'team' | 'tournament'): Promise<FsHit[]> {
  const type = kind === 'team' ? 2 : 1;
  try {
    const url = `${FS_SEARCH}?q=${encodeURIComponent(q)}&lang-id=1&type-ids=${type}&project-type-id=1&project-id=2&sport-ids=1`;
    const res = await fetch(url, { headers: WEB_HEADERS });
    if (!res.ok) return [];
    const list: any[] = await res.json();
    return (Array.isArray(list) ? list : [])
      .filter((x) => x?.type?.id === type && x?.sport?.id === 1)
      .map((x) => {
        const country = String(x?.defaultCountry?.name || '');
        const img = (x?.images || []).slice(-1)[0]?.path || '';
        const path = kind === 'team'
          ? `/team/${x.url}/${x.id}/`
          : `/football/${slugOf(country)}/${x.url}/`;
        return { id: String(x.id), name: fixText(String(x.name || '')), url: String(x.url || ''), country, image: img ? fsImg(img) : '', path };
      });
  } catch {
    return [];
  }
}

// players and squads
//
// The lower divisions' players exist nowhere else this app can reach: FotMob has
// no lineups at all for the Albanian top flight (no XI, no stats, five events on
// a whole match), so a name search there for a player Flashscore lined up found
// nobody — or somebody else. Flashscore's player page embeds the whole profile
// as JSON (`playerProfilePageEnvironment`: last matches with minutes, goals and
// cards; the career by season and competition; transfers), and the header names
// the position, club, age, market value and nationality. A club's squad page is
// server-rendered: one table per position with shirt, nationality, age and the
// season's appearances, minutes, goals, assists and cards.

/** The JSON object assigned to `window.<name> = {...}` in a page. */
function windowJson(html: string, name: string): any {
  let at = html.indexOf(`window.${name} = `);
  if (at < 0) at = html.indexOf(`var ${name} = `);
  if (at < 0) return null;
  let i = html.indexOf('{', at);
  if (i < 0) return null;
  const start = i;
  let depth = 0, inStr = false, esc = false;
  for (; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (!depth) break; }
  }
  try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
}

const htmlCache = new Map<string, { at: number; p: Promise<string> }>();
function fsHtml(path: string, ttl = 10 * 60_000): Promise<string> {
  const hit = htmlCache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  const p = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(FS_WEB + path, { headers: WEB_HEADERS, signal: ctrl.signal });
      if (!res.ok) throw new Error(`FS page ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  })();
  htmlCache.set(path, { at: Date.now(), p });
  p.catch(() => htmlCache.delete(path));
  while (htmlCache.size > 6) htmlCache.delete(htmlCache.keys().next().value as string);
  return p;
}

const decodeHtml = (s: string) => fixText(String(s || '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim());

export type FsPlayerMatch = {
  id: string; date: string; at: number;
  home: string; away: string; homeLogo: string; awayLogo: string;
  homeScore: number | null; awayScore: number | null;
  mineHome: boolean; result: string; competition: string;
  minutes: string; goals: number; assists: number; yellow: number; red: number; rating: string;
  /** Why he was not in it — "Thigh Injury", "Suspended" — when Flashscore says. */
  absent: string;
};
export type FsCareerRow = {
  season: string; team: string; teamPath: string; teamLogo: string; competition: string;
  apps: number; goals: number; assists: number; yellow: number; red: number; rating: string;
};
export type FsPlayer = {
  id: string; path: string; name: string; photo: string; position: string;
  teamName: string; teamPath: string; teamLogo: string;
  age: string; born: string; marketValue: string; country: string;
  recent: FsPlayerMatch[];
  league: FsCareerRow[]; cups: FsCareerRow[]; international: FsCareerRow[];
  total: { apps: number; goals: number; assists: number };
  transfers: { date: string; from: string; to: string; toLogo: string; kind: string; fee: string }[];
  keeper: boolean;
  /** "Thigh injury · back around 2 Jan"; empty when fit. */
  injury: string;
};

const n0 = (v: any) => { const n = Number(v); return isFinite(n) ? n : 0; };

/** "Thigh Injury" → "Thigh injury", the way the rest of the app writes. */
const sentence = (s: string) => { const x = fixText(s).trim(); return x ? x.charAt(0).toUpperCase() + x.slice(1).toLowerCase() : ''; };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The badge beside the name: "Thigh Injury Estimated return: 02.01.2027".
function injuryOf(head: string): string {
  const label = decodeHtml((/data-icon="incidents_[^"]*"[^>]*aria-label="([^"]*)"/.exec(head) || [])[1] || '');
  if (!label) return '';
  const what = sentence(label.replace(/estimated return.*$/i, ''));
  const back = /return\s*:?\s*(\d{2})\.(\d{2})\.(\d{4})/i.exec(label);
  return [what, back ? `back around ${Number(back[1])} ${MONTHS[Number(back[2]) - 1]}` : ''].filter(Boolean).join(' · ');
}

/** A player's Flashscore page: `/player/loukili-karim/0nGVfMF2/`. */
export async function fsPlayer(path: string): Promise<FsPlayer | null> {
  const id = (/\/player\/[^/]+\/([^/]+)\/?$/.exec(path) || [])[1] || '';
  if (!id) return null;
  const base = path.endsWith('/') ? path : `${path}/`;
  const html = await fsHtml(base).catch(() => '');
  if (!html) return null;
  const env = windowJson(html, 'playerProfilePageEnvironment');
  const head = (() => {
    const at = html.indexOf('playerHeader__wrapper');
    return at >= 0 ? html.slice(at, at + 6000) : '';
  })();
  const name = decodeHtml((/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(head) || [])[1] || '')
    || decodeHtml(((/<meta property="og:title" content="([^"(]*)/.exec(html) || [])[1] || ''));
  if (!name) return null;
  const imgs = [...head.matchAll(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"/g)];
  // A player with no portrait gets Flashscore's grey silhouette under his own
  // name; that is not a face, and the app draws its own placeholder.
  const photo = imgs.find((m) => decodeHtml(m[2]) === name && !/empty-face|\/res\/image\/[^/]*\.gif/.test(m[1]))?.[1] || '';
  const teamA = /<a href="(\/team\/[^"]+)"[^>]*title="([^"]*)"/.exec(head);
  const teamPath = teamA?.[1] || '';
  const teamName = teamA ? decodeHtml(teamA[2]) : '';
  const teamLogo = imgs.find((m) => decodeHtml(m[2]) === teamName)?.[1] || '';
  const spans = [...head.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((m) => decodeHtml(m[1])).filter(Boolean);
  const position = spans.find((s) => /^(goalkeeper|defender|midfielder|forward|coach)$/i.test(s)) || '';
  const ageAt = spans.findIndex((s) => /^age\s*:?$/i.test(s));
  const age = ageAt >= 0 ? (spans[ageAt + 1] || '').replace(/\D/g, '') : '';
  const bornM = /\((\d{2})\.(\d{2})\.(\d{4})\)/.exec(head);
  const born = bornM ? `${bornM[3]}-${bornM[2]}-${bornM[1]}` : '';
  const mvAt = spans.findIndex((s) => /^market value\s*:?$/i.test(s));
  const marketValue = mvAt >= 0 ? spans[mvAt + 1] || '' : '';
  const crumbs = (() => {
    const at = html.indexOf('BreadcrumbList');
    return at >= 0 ? [...html.slice(at, at + 4000).matchAll(/itemProp="name">([^<]*)</g)].map((m) => decodeHtml(m[1])) : [];
  })();
  const country = crumbs.length > 1 ? crumbs[crumbs.length - 1] : '';

  const recent: FsPlayerMatch[] = (env?.lastMatchesData?.lastMatches || []).map((m: any): FsPlayerMatch => {
    // Kept for the match screen, which otherwise only finds a fixture from the
    // last week (see pageSeeds).
    if (m?.eventEncodedId) {
      const [d0, m0, y0] = String(m?.eventStartTime || '').split('.');
      const iso = d0 && m0 && y0 ? new Date(Date.UTC(2000 + Number(y0), Number(m0) - 1, Number(d0), 12)).toISOString() : '';
      pageSeeds.set(String(m.eventEncodedId), {
        homeName: fixText(String(m?.homeParticipantName || '')), awayName: fixText(String(m?.awayParticipantName || '')),
        kickoff: iso,
        homeScore: String(m?.homeScore ?? '0'), awayScore: String(m?.awayScore ?? '0'),
        homeLogo: m?.homeParticipantLogoUrl ? fsImg(String(m.homeParticipantLogoUrl)) : '',
        awayLogo: m?.awayParticipantLogoUrl ? fsImg(String(m.awayParticipantLogoUrl)) : '',
        homeShort: String(m?.homeParticipant3CharName || ''), awayShort: String(m?.awayParticipant3CharName || ''),
        leagueName: fixText(String(m?.tournamentTitle || '')).replace(/\s*\([^)]*\)\s*$/, ''),
        leagueCountry: fixText(String(m?.flagName || '')),
        shootoutHome: m?.homePenaltiesResult != null ? String(m.homePenaltiesResult) : '',
        shootoutAway: m?.awayPenaltiesResult != null ? String(m.awayPenaltiesResult) : '',
        live: false, statusLabel: m?.homePenaltiesResult != null ? 'PEN' : m?.homeAfterExtraTimeResult != null ? 'AET' : 'FT',
        state: 'post', minute: null,
      });
    }
    const st = m?.stats || {};
    const val = (code: string) => String(st?.[code]?.value ?? '');
    const [dd, mm, yy] = String(m?.eventStartTime || '').split('.');
    const at = dd && mm && yy ? new Date(2000 + Number(yy), Number(mm) - 1, Number(dd)).getTime() : 0;
    const mineHome = !!teamName && matchScore(String(m?.homeParticipantName || ''), teamName) > 0;
    return {
      id: String(m?.eventEncodedId || ''),
      date: String(m?.eventStartTime || ''), at,
      home: fixText(String(m?.homeParticipantName || '')), away: fixText(String(m?.awayParticipantName || '')),
      homeLogo: m?.homeParticipantLogoUrl ? fsImg(String(m.homeParticipantLogoUrl)) : '',
      awayLogo: m?.awayParticipantLogoUrl ? fsImg(String(m.awayParticipantLogoUrl)) : '',
      homeScore: m?.homeScore == null ? null : n0(m.homeScore),
      awayScore: m?.awayScore == null ? null : n0(m.awayScore),
      mineHome,
      result: String(m?.winLoseShort || '').toUpperCase(),
      competition: fixText(String(m?.tournamentTitle || '')).replace(/\s*\([^)]*\)\s*$/, ''),
      minutes: val('595').replace(/'$/, ''),
      goals: n0(val('596')), assists: n0(val('541')), yellow: n0(val('599')), red: n0(val('600')),
      rating: m?.rating != null && m.rating !== '' ? String(m.rating) : '',
      absent: sentence(String(m?.absenceTypeText || '')),
    };
  });

  const careerOf = (tableId: string): FsCareerRow[] => {
    const t = (env?.careerTables || []).find((x: any) => x?.table_id === tableId);
    return (t?.seasons || []).map((s: any): FsCareerRow => ({
      season: String(s?.season_name || ''),
      team: fixText(String(s?.team_name || '')),
      teamPath: String(s?.url || ''),
      teamLogo: s?.logo_url ? String(s.logo_url) : s?.team_logo ? fsImg(String(s.team_logo)) : '',
      competition: fixText(String(s?.tournament_name || '')),
      apps: n0(s?.matches_played), goals: n0(s?.goals), assists: n0(s?.assists),
      yellow: n0(s?.yellow_card), red: n0(s?.red_card),
      rating: s?.avg_fs_rating && s.avg_fs_rating !== '-' ? String(s.avg_fs_rating) : '',
    }));
  };
  const leagueTable = (env?.careerTables || []).find((x: any) => x?.table_id === 'league');
  const total = leagueTable?.total || {};
  const transfers = (env?.transfersTable?.transfers || []).map((t: any) => ({
    date: String(t?.valid_from || ''),
    from: fixText(String(t?.participant_name_from || '')),
    to: fixText(String(t?.participant_name_to || '')),
    toLogo: String(t?.logo_url_to || ''),
    kind: fixText(String(t?.binding_type || '')),
    fee: fixText(String(t?.fee || '')),
  }));
  return {
    id, path: base, name, photo, position, teamName, teamPath, teamLogo,
    age, born, marketValue, country, recent,
    league: careerOf('league'), cups: careerOf('nacional-cup'), international: careerOf('international-cups'),
    total: { apps: n0(total.matches_played), goals: n0(total.goals), assists: n0(total.assists) },
    transfers,
    keeper: /goalkeeper/i.test(position) || !!leagueTable?.isGoalkeeper,
    injury: injuryOf(head),
  };
}

export type FsSquadMember = {
  id: string; path: string; name: string; shirt: string; country: string; age: string;
  apps: number; minutes: number; goals: number; assists: number; yellow: number; red: number;
};
export type FsSquadGroup = { title: string; players: FsSquadMember[] };

/** A club's squad from its Flashscore squad page — the all-competitions table. */
export async function fsSquad(teamPath: string): Promise<FsSquadGroup[]> {
  const base = teamPath.endsWith('/') ? teamPath : `${teamPath}/`;
  const html = await fsHtml(`${base}squad/`).catch(() => '');
  if (!html) return [];
  const start = html.indexOf('id="overall-all-table"');
  const from = start >= 0 ? start : html.indexOf('lineupTable');
  if (from < 0) return [];
  const end = (() => { const e = html.indexOf('-table" class="squad-table', from + 30); return e > 0 ? e : html.length; })();
  const block = html.slice(from, end);
  const groups: FsSquadGroup[] = [];
  const parts = block.split('lineupTable__title');
  for (const part of parts.slice(1)) {
    const title = decodeHtml((/^[^>]*>([^<]*)</.exec(part) || [])[1] || '');
    const rows = part.split('class="lineupTable__row"').slice(1);
    const players: FsSquadMember[] = [];
    for (const r of rows) {
      const cell = (cls: string) => decodeHtml((new RegExp(`lineupTable__cell--${cls}"[^>]*>([\\s\\S]*?)</div>`).exec(r) || [])[1] || '');
      const a = /href="(\/player\/[^"]+\/([^/"]+)\/)"[^>]*>([\s\S]*?)<\/a>/.exec(r);
      if (!a) continue;
      // Flashscore writes "Surname Forename"; the app writes names forename first.
      const raw = decodeHtml(a[3]);
      players.push({
        id: a[2], path: a[1], name: raw,
        shirt: cell('jersey'),
        country: decodeHtml((/lineupTable__cell--flag[^"]*"[^>]*title="([^"]*)"/.exec(r) || [])[1] || ''),
        age: cell('age'),
        apps: n0(cell('matchesPlayed')), minutes: n0(cell('minutesPlayed')),
        goals: n0(cell('goal')), assists: n0(cell('assist')),
        yellow: n0(cell('yellowCard')), red: n0(cell('redCard')),
      });
    }
    if (players.length) groups.push({ title, players });
  }
  return groups;
}

// Faces for players whose team sheet carries none. Flashscore's lineup feed has
// no photos at all for leagues like the Albanian top flight, while its search
// index does — the same player id, a portrait beside it. Asked a few at a time
// and remembered, and never allowed to hold a screen up for more than a few
// seconds: a page without faces is better than a page that has not drawn.
const faces = new Map<string, string>();

// The lineup feed's own face (`LPI`) is a 36×36 crop: soft on a 40pt pitch
// marker and visibly blurry in a header. The search index has the same photo at
// 100×100 (variant 15), the crop the player's own page uses — so every screen
// that shows a Flashscore face asks for that one, by player id, and remembers
// it across launches. One face per player, wherever he is opened from.
const FACES_KEY = 'fs.faces.v1';
let facesLoaded: Promise<void> | null = null;
const loadFaces = () => facesLoaded || (facesLoaded = (async () => {
  try {
    const raw = await AsyncStorage.getItem(FACES_KEY);
    for (const [k, v] of (raw ? JSON.parse(raw) : []) as [string, string][]) if (k && v && !faces.has(k)) faces.set(k, v);
  } catch {}
})());
let facesTimer: any = null;
const saveFaces = () => {
  clearTimeout(facesTimer);
  facesTimer = setTimeout(() => {
    const keep = [...faces.entries()].filter(([, v]) => v).slice(-4000);
    AsyncStorage.setItem(FACES_KEY, JSON.stringify(keep)).catch(() => {});
  }, 1500);
};

// The small crops, so a screen holding one knows it is worth replacing.
const smallFaces = new Set<string>();
/** Is this the lineup feed's 36px crop rather than a full-size face? */
export const isSmallFace = (url: string | undefined): boolean => !!url && smallFaces.has(url);

const searchTerm = (name: string) => {
  const words = String(name || '').split(/\s+/).filter((w) => w && !/^[A-Z]\.?$/.test(w) && !/^[A-Z]\.[A-Z]?\.?$/.test(w));
  return words.join(' ') || name;
};

export async function fsFaces(players: { id: string; name: string; path?: string }[], budgetMs = 4500): Promise<Map<string, string>> {
  await loadFaces();
  const todo = players.filter((p) => p.id && p.name && !faces.has(p.id));
  const seen = new Set<string>();
  const queue = todo.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  const one = async (p: { id: string; name: string; path?: string }) => {
    try {
      const url = `${FS_SEARCH}?q=${encodeURIComponent(searchTerm(p.name))}&lang-id=1&type-ids=4&project-type-id=1&project-id=2&sport-ids=1`;
      const res = await fetch(url, { headers: WEB_HEADERS });
      const list: any[] = res.ok ? await res.json() : [];
      for (const x of Array.isArray(list) ? list : []) {
        const imgs: any[] = x?.images || [];
        const img = imgs.find((i) => i?.variantTypeId === 15) || imgs[imgs.length - 1];
        if (x?.id && img?.path && !faces.has(String(x.id))) faces.set(String(x.id), fsImg(String(img.path)));
      }
      if (!faces.has(p.id) && !p.path) faces.set(p.id, '');
      // Saved as answers arrive, not only when the screen stops waiting: the
      // lookups carry on past the time limit, and their faces are then ready
      // the next time this lineup or this player is opened.
      saveFaces();
    } catch {
      // Left unknown; asked again next time.
    }
  };
  // A common surname ("Musta", "Perez") can push the man past the end of the
  // search's list; his own page names his face for certain. Those pages are
  // large, so they go second, after every quick search has had its turn.
  const page = async (p: { id: string; path?: string }) => {
    if (faces.has(p.id) || !p.path) return;
    const own = await fsPlayer(p.path).catch(() => null);
    faces.set(p.id, own?.photo || '');
    saveFaces();
  };
  const work = (async () => {
    let i = 0;
    const lane = async () => { while (i < queue.length) await one(queue[i++]); };
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, lane));
    const rest = queue.filter((p) => !faces.has(p.id) && p.path);
    let j = 0;
    const lane2 = async () => { while (j < rest.length) await page(rest[j++]); };
    await Promise.all(Array.from({ length: Math.min(6, rest.length) }, lane2));
  })();
  await Promise.race([work, new Promise((r) => setTimeout(r, budgetMs))]);
  saveFaces();
  const out = new Map<string, string>();
  for (const p of players) { const f = faces.get(p.id); if (f) out.set(p.id, f); }
  return out;
}

/**
 * Fills the faces a Flashscore lineup is missing, and swaps the feed's 36px crops
 * for the 100px face, in place. The small crop stays on as the fallback.
 */
async function withFaces(v: { homeLineup: any[]; awayLineup: any[]; benchHome: any[]; benchAway: any[] }) {
  const all = [...v.homeLineup, ...v.awayLineup, ...v.benchHome, ...v.benchAway];
  const need = all.filter((p) => (!p.photo || isSmallFace(p.photo)) && p.id && p.name);
  if (!need.length) return;
  // A lineup with no faces at all waits the longer time; one that only has
  // small crops to sharpen does not hold the match screen up for it.
  const anyMissing = need.some((p) => !p.photo);
  const got = await fsFaces(need.map((p) => {
    const pid = String(p.nav?.pid || p.pid || '');
    return { id: String(p.id), name: String(p.name), path: pid.startsWith('fs:') ? pid.slice(3) : undefined };
  }), anyMissing ? 4500 : 2500);
  for (const p of need) {
    const ph = got.get(String(p.id));
    if (!ph || ph === p.photo) continue;
    if (p.photo && !p.photoAlt) p.photoAlt = p.photo;
    p.photo = ph;
    if (p.nav) p.nav = { ...p.nav, photo: ph };
  }
}

/**
 * A squad pieced together from the club's recent team sheets, for a club whose
 * Flashscore page publishes none (FC Prishtina). Everyone who started or sat on
 * the bench, with the shirt and nationality the sheet gives, grouped by the line
 * of the formation they started in — goalkeeper, the back line, the front line
 * and everything between — and ordered by how often they started.
 */
export async function fsSquadFromLineups(games: { id: string; home: boolean }[]): Promise<FsSquadGroup[]> {
  type Acc = { m: FsSquadMember; roles: Map<string, number>; starts: number };
  const acc = new Map<string, Acc>();
  const texts = await Promise.all(games.filter((g) => g.id).map(async (g) => ({ g, text: await fsGet(`df_li_1_${g.id}`, 30 * 60_000).catch(() => '') })));
  for (const { g, text } of texts) {
    const lu = text ? lineupsFrom(text) : null;
    if (!lu) continue;
    const side = g.home ? lu.home : lu.away;
    // The line each starter stood in, read off the pitch layout: one y per line.
    const placed = placeSide(side, true, '');
    const ys = [...new Set(placed.map((p) => p.y))].sort((a, b) => a - b);
    const laidOut = !!side.formation && ys.length >= 3;
    const roleOf = new Map<string, string>();
    placed.forEach((p, i) => {
      if (i === 0 || /goalkeeper/i.test(String(side.xi[0]?.LS || '')) && String(p.id) === String(side.xi[0]?.LP)) { roleOf.set(String(p.id), 'Goalkeepers'); return; }
      if (!laidOut) return;
      const line = ys.indexOf(p.y);
      roleOf.set(String(p.id), line <= 1 ? 'Defenders' : line === ys.length - 1 ? 'Forwards' : 'Midfielders');
    });
    for (const p of side.xi) if (/goalkeeper/i.test(String(p.LS || ''))) roleOf.set(String(p.LP), 'Goalkeepers');
    for (const [list, started] of [[side.xi, true], [side.bench, false]] as const) {
      for (const p of list) {
        const id = String(p.LP || '');
        if (!id) continue;
        const a = acc.get(id) || {
          m: { id, path: p.NU || '', name: fixText(p.LI || p.LN || ''), shirt: String(p.LJ || ''), country: fixText(p.LQ || ''), age: '', apps: 0, minutes: 0, goals: 0, assists: 0, yellow: 0, red: 0 },
          roles: new Map<string, number>(), starts: 0,
        };
        if (started) { a.starts++; a.m.apps++; }
        const r = roleOf.get(id) || (/goalkeeper/i.test(String(p.LS || '')) ? 'Goalkeepers' : '');
        if (r) a.roles.set(r, (a.roles.get(r) || 0) + 1);
        acc.set(id, a);
      }
    }
  }
  const ORDER = ['Goalkeepers', 'Defenders', 'Midfielders', 'Forwards', 'Players'];
  const groups = new Map<string, FsSquadMember[]>();
  for (const a of [...acc.values()].sort((x, y) => y.starts - x.starts)) {
    const role = [...a.roles.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || 'Players';
    groups.set(role, [...(groups.get(role) || []), a.m]);
  }
  return ORDER.filter((t) => groups.get(t)?.length).map((title) => ({ title, players: groups.get(title)! }));
}

// Answered lookups, kept while the app is open: a lineup is reopened far more
// often than a face changes. Only a real answer is kept, never a failed request.
const byName = new Map<string, { photo: string; path: string } | null>();
const nameWords = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/ı/g, 'i')
    .replace(/[^a-z -]/g, '').split(/[\s-]+/).filter(Boolean);

/**
 * Flashscore's own record for each player named by a source with no Flashscore
 * id: his face and his profile. A namesake at another club is never taken. In
 * order: the full name at this club; the same surname and first initial there,
 * where only one man fits ("Andy" and "Andrew" Robertson); and, for a match old
 * enough that he has moved on, the only man of that full name from that country
 * (`countries`, by name — skipped where it is not given).
 */
export async function fsPlayersByName(
  names: string[], club: string, budgetMs = 6000, countries?: Map<string, string>,
): Promise<Map<string, { photo: string; path: string }>> {
  const out = new Map<string, { photo: string; path: string }>();
  const one = async (name: string) => {
    const country = countries?.get(name) || '';
    const key = `${name}|${club}|${country}`;
    const known = byName.get(key);
    if (known !== undefined) { if (known) out.set(name, known); return; }
    try {
      const url = `${FS_SEARCH}?q=${encodeURIComponent(searchTerm(name))}&lang-id=1&type-ids=4&project-type-id=1&project-id=2&sport-ids=1`;
      const res = await fetch(url, { headers: WEB_HEADERS });
      if (!res.ok) return;
      const body = await res.json();
      const list: any[] = Array.isArray(body) ? body : [];
      const mine = nameWords(name), whole = [...mine].sort().join(' ');
      // Flashscore writes "Surname Forename"; the words are compared as a set.
      const exact = list.filter((x) => nameWords(String(x?.name || '')).sort().join(' ') === whole);
      const here = (x: any) => (x?.teams || []).some((t: any) => t?.kind === 'TEAM' && matchScore(normTeam(String(t?.name || '')), normTeam(club)) > 0);
      let hit = exact.find(here);
      if (!hit && mine.length > 1) {
        const near = list.filter((x) => {
          const w = nameWords(String(x?.name || ''));
          // "Haaland Erling Braut": any given name may be the one in use.
          return w.length > 1 && here(x) && w[0] === mine[mine.length - 1] && w.slice(1).some((g) => g[0] === mine[0][0]);
        });
        if (near.length === 1) hit = near[0];
      }
      // Known by one name: Flashscore has "Exposito" and "Jofre" where the sheet
      // has Edu Expósito and Jofre Carreras. Only when one such man is at the club.
      if (!hit && mine.length > 1) {
        const mono = list.filter((x) => {
          const w = nameWords(String(x?.name || ''));
          return w.length === 1 && w[0].length > 3 && mine.includes(w[0]) && here(x);
        });
        if (mono.length === 1) hit = mono[0];
      }
      if (!hit && country && exact.length === 1 && String(exact[0]?.defaultCountry?.name || '').toLowerCase() === country.toLowerCase()) hit = exact[0];
      if (!hit) { byName.set(key, null); return; }
      const imgs: any[] = hit.images || [];
      const img = imgs.find((i) => i?.variantTypeId === 15) || imgs[imgs.length - 1];
      const got = { photo: img?.path ? fsImg(String(img.path)) : '', path: `/player/${hit.url}/${hit.id}/` };
      byName.set(key, got);
      out.set(name, got);
    } catch {
      // Left without; the row still reads.
    }
  };
  const queue = [...new Set(names.filter(Boolean))];
  const work = (async () => {
    let i = 0;
    const lane = async () => { while (i < queue.length) await one(queue[i++]); };
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, lane));
  })();
  await Promise.race([work, new Promise((r) => setTimeout(r, budgetMs))]);
  return out;
}

/**
 * Players who have since left the club, for a match from another season.
 *
 * Search only knows where a man plays today, so a 2025 line-up opened in 2027
 * missed everybody who had moved. His Flashscore page lists every season at every
 * club, which settles it: the face is taken only when that career includes this
 * club. One page per man, so it is asked for the ones still missing and no others.
 */
export async function fsPastPlayers(
  names: string[], club: string, onFace: (name: string, photo: string) => void,
): Promise<void> {
  const want = normTeam(club);
  const one = async (name: string) => {
    const mine = nameWords(name);
    // One word is not a name anybody can be told apart by.
    if (mine.length < 2) return;
    const key = `past|${name}|${club}`;
    const known = byName.get(key);
    if (known !== undefined) { if (known) onFace(name, known.photo); return; }
    try {
      const url = `${FS_SEARCH}?q=${encodeURIComponent(name)}&lang-id=1&type-ids=4&project-type-id=1&project-id=2&sport-ids=1`;
      const res = await fetch(url, { headers: WEB_HEADERS });
      if (!res.ok) return;
      const body = await res.json();
      const list = (Array.isArray(body) ? body : []).filter((x: any) => {
        const w = nameWords(String(x?.name || ''));
        return (x?.images || []).length && mine.every((m) => w.includes(m));
      }).slice(0, 3);
      for (const x of list) {
        const p = await fsPlayer(`/player/${x.url}/${x.id}/`).catch(() => null);
        if (!p) return;
        if (![...p.league, ...p.cups].some((r) => matchScore(normTeam(r.team), want) > 0)) continue;
        const img = x.images.find((i: any) => i?.variantTypeId === 15) || x.images[x.images.length - 1];
        const got = { photo: img?.path ? fsImg(String(img.path)) : '', path: p.path };
        byName.set(key, got);
        if (got.photo) onFace(name, got.photo);
        return;
      }
      byName.set(key, null);
    } catch {
      // Left with a shirt; the row still reads.
    }
  };
  let i = 0;
  const lane = async () => { while (i < names.length) await one(names[i++]); };
  await Promise.all([lane(), lane(), lane()]);
}

/** Player faces from a club's recent team sheets, by Flashscore player id. */
export async function fsLineupPhotos(eventIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const texts = await Promise.all(eventIds.filter(Boolean).map((id) => fsGet(`df_li_1_${id}`, 30 * 60_000).catch(() => '')));
  for (const text of texts) {
    const lu = text ? lineupsFrom(text) : null;
    if (!lu) continue;
    for (const p of [...lu.home.xi, ...lu.home.bench, ...lu.away.xi, ...lu.away.bench]) {
      const ph = photoOf(p);
      if (p.LP && ph && !out.has(p.LP)) out.set(p.LP, ph);
    }
  }
  return out;
}

// Flashscore files a player surname first — "Saka Bukayo", "van de Ven Micky",
// "Haaland Erling Braut" — except where people go by the name as it is written:
// "Gabriel Jesus", "Vinicius Junior".
const AS_WRITTEN = /^(brazil|portugal|angola|mozambique|cape verde|guinea-bissau)$/i;
function givenFirst(name: string, url: string, country: string): string {
  const w = name.split(' ');
  if (w.length < 2 || AS_WRITTEN.test(country)) return name;
  // The page address keeps one word of each: two words there and three in the
  // name means the extra one is a second given name.
  if (w.length === 2 || url.split('-').length === 2) return [...w.slice(1), w[0]].join(' ');
  return [w[w.length - 1], ...w.slice(0, -1)].join(' ');
}

export type FsPlayerHit = { id: string; name: string; path: string; team: string; display: string; photo: string };

/** Flashscore's player search, men's football — for a name with no id behind it. */
export async function fsSearchPlayer(q: string): Promise<FsPlayerHit[]> {
  try {
    const url = `${FS_SEARCH}?q=${encodeURIComponent(q)}&lang-id=1&type-ids=4&project-type-id=1&project-id=2&sport-ids=1`;
    const res = await fetch(url, { headers: WEB_HEADERS });
    if (!res.ok) return [];
    const list: any[] = await res.json();
    return (Array.isArray(list) ? list : [])
      .filter((x) => x?.type?.id === 4 && x?.sport?.id === 1)
      .map((x) => ({
        id: String(x.id), name: fixText(String(x.name || '')), path: `/player/${x.url}/${x.id}/`,
        display: givenFirst(fixText(String(x.name || '')), String(x.url || ''), String(x?.defaultCountry?.name || '')),
        photo: fsImg(String((x?.images || []).slice(-1)[0]?.path || '')),
        team: fixText(String((x?.teams || []).find((t: any) => t?.kind === 'TEAM')?.name || x?.teams?.[0]?.name || '')),
      }));
  } catch {
    return [];
  }
}
