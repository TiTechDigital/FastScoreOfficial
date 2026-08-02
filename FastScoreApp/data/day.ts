// The Home list's match feed: ESPN, FotMob and Flashscore unioned, so whatever
// one source is missing another supplies.
//
// None of the three is a superset. On 2026-08-01 ESPN had 144 matches across 37
// competitions, FotMob 413 across 116 and Flashscore 1077 across 237. ESPN is the
// narrowest but owns the richest detail screen; FotMob covers the lower divisions
// ESPN never indexes; Flashscore covers the regional and amateur tiers neither of
// the other two has heard of.
//
// Priority runs ESPN → FotMob → Flashscore: an earlier source wins every
// collision, a later one only contributes fixtures nobody above it had.
//
// Rows keep the source in their nav id: `espn:{slug}:{id}`, `fmb:{id}` or
// `fs:{YYYYMMDD}:{id}`, and app/match/[id].tsx routes each to a detail screen
// that fills its own gaps from the other two (see data/detail.ts).
//
// The whole union is delivered progressively — see daySectionsStream at the
// bottom. Waiting for all three before drawing anything means waiting for the
// slowest, and Flashscore's day feed is well over a megabyte.

import { espnDaySections, espnLiveSections, type Sec } from './espn';
import { fmbDaySections } from './fmb';
import { fsDaySections, fsLiveSections } from './fs';
import { normTeam, bzzDaySections } from './bzz';
import { leagueRank, sameLeagueName, UNRANKED } from './leagues';

// Section identity moved to data/leagues.ts, which also owns the ranking that
// reads off it. Re-exported because data/table.ts joins on it.
export { sameLeagueName };

type Row = Sec['matches'][number];

// ---- club-name keys ----------------------------------------------------------
//
// Every comparison below runs off a pre-computed key rather than the raw name.
// A full day is ~1600 rows against ~550 already accepted, and re-normalising a
// club name inside that loop (NFD, eight regex passes) was most of a third of a
// second on desktop — several times that on a phone.

// A club's women's, reserve and youth sides carry the same name plus a marker,
// and they genuinely can be playing at the same moment as the first team — so
// two names whose markers differ are never the same team, whatever the rest says.
// The marker words are also short enough that the token filter drops them, which
// is exactly why they have to be pulled out first.
const MARKERS = /\b(w|women|femminile|feminino|feminin|fem|ii|iii|b|c|u\d{2}|res|reserves|academy|youth|jr)\b/gi;

type Key = { norm: string; toks: string[]; set: Set<string>; mark: string };

const keyCache = new Map<string, Key>();
const MAX_KEYS = 4000;

function keyOf(raw: string): Key {
  // Coerced, not trusted. Every provider is supposed to hand over a string here,
  // but a row built from a feed that changed shape can carry a number or nothing
  // at all — and `name.match` on one of those is a TypeError that takes the whole
  // merge (and with it the Home list) down.
  const name = typeof raw === 'string' ? raw : String(raw ?? '');
  const hit = keyCache.get(name);
  if (hit) return hit;
  const mark = (name.match(MARKERS) || []).map((x) => x.toLowerCase()).sort().join(',');
  const norm = normTeam(name);
  const toks = norm.split(' ').filter((w) => w.length >= 3);
  const k: Key = { norm: toks.join(' '), toks, set: new Set(toks), mark };
  if (keyCache.size >= MAX_KEYS) keyCache.clear();
  keyCache.set(name, k);
  return k;
}

// Confidence that two keys name the same club — the same shape as matchScore in
// data/bzz.ts, working off the pre-split tokens. 100 is an exact normalised
// match, 50+ a containment ("Athletico" ⊂ "Athletico Paranaense"), 40 a plural
// tail ("Aalesund"/"Aalesunds"), 0 no.
function sameClub(a: Key, b: Key): number {
  if (a.mark !== b.mark) return 0;
  if (!a.toks.length || !b.toks.length) return 0;
  if (a.norm === b.norm) return 100;
  let shared = 0;
  for (const w of a.toks) if (b.set.has(w)) shared++;
  if (shared && (shared === a.toks.length || shared === b.toks.length)) return 50 + shared;
  if (a.toks.length === 1 && b.toks.length === 1) {
    const [x, y] = a.norm.length <= b.norm.length ? [a.norm, b.norm] : [b.norm, a.norm];
    if (x.length >= 5 && y.startsWith(x)) return 40;
  }
  return 0;
}

const sharedTokens = (a: Key, b: Key) => a.toks.reduce((n, w) => n + (b.set.has(w) ? 1 : 0), 0);

// Weaker evidence than sameClub: one club's token is a 4-character prefix of the
// other's. Catches the abbreviations sameClub is built to reject — "Hearts" /
// "Heart of Midlothian", "Wisla" / "Wisła Kraków" — without being trusted alone.
function looksAlike(a: Key, b: Key): boolean {
  for (const x of a.toks) {
    if (x.length < 4) continue;
    for (const y of b.toks) {
      if (y.length < 4) continue;
      const [short, long] = x.length <= y.length ? [x, y] : [y, x];
      if (long.startsWith(short.slice(0, 4)) && Math.abs(x.length - y.length) <= 4) return true;
    }
  }
  return false;
}

// ---- fixture identity --------------------------------------------------------

// Two providers agree on kick-off to the minute long before they agree on how to
// spell a club, so pairing starts from the clock and only then compares names.
// A 20-minute window absorbs the odd provider disagreement over a delayed start
// without ever reaching the next slot on a half-hourly schedule.
const SLOT_MS = 20 * 60_000;

type Keyed = { row: Row; slot: number; home: Key; away: Key; seen: number };

const keyRow = (row: Row): Keyed | null => {
  const t = Date.parse(row.kickoff);
  if (!isFinite(t)) return null;
  return { row, slot: Math.round(t / SLOT_MS), home: keyOf(row.homeName), away: keyOf(row.awayName), seen: 0 };
};

// Same fixture? Two clubs matching is conclusive. One is too, because a club
// cannot be playing two matches inside the same twenty-minute slot — but only
// when the single match is solid evidence: an exact name, two shared tokens, or a
// second club that at least resembles its counterpart. Without that guard a lone
// generic token ("Juventud", "Lausanne") collapses two unrelated fixtures into
// one and a real match disappears from the list.
//
// Measured over a full day of ESPN ∪ FotMob against Flashscore: 350 pairs match
// on both clubs, a further 81 on one club and are all correct, and the 7 this
// rejects include 2 that are genuinely different fixtures.
function samePair(a: Keyed, b: Keyed): boolean {
  const h = sameClub(a.home, b.home);
  const w = sameClub(a.away, b.away);
  if (h && w) return true;
  if (!h && !w) return false;
  const [ma, mb] = h ? [a.home, b.home] : [a.away, b.away];
  const [oa, ob] = h ? [a.away, b.away] : [a.home, b.home];
  return (h || w) >= 100 || sharedTokens(ma, mb) >= 2 || looksAlike(oa, ob);
}

// Rows are indexed by slot *and* club token, so a candidate is only compared
// against the handful of rows that share a word with it rather than against every
// row kicking off at the same time — a 19:00 Saturday slot holds hundreds.
class Index {
  private by = new Map<string, Keyed[]>();
  // A monotonic stamp marks rows already visited during one lookup, so the same
  // row reached through two different words is only compared once — without
  // allocating a Set per candidate row, of which there are thousands.
  private pass = 0;

  add(k: Keyed) {
    for (let slot = k.slot - 1; slot <= k.slot + 1; slot++) {
      for (const tok of k.home.toks) this.push(`${slot}|${tok}`, k);
      for (const tok of k.away.toks) this.push(`${slot}|${tok}`, k);
    }
  }

  private push(key: string, k: Keyed) {
    const list = this.by.get(key);
    if (list) list.push(k); else this.by.set(key, [k]);
  }

  // The already-added row naming the same fixture, or null. Returns the row rather
  // than a boolean so the caller can take what the loser knows and the winner does
  // not (see fillGaps) instead of discarding it outright.
  find(k: Keyed): Keyed | null {
    const pass = ++this.pass;
    for (const toks of [k.home.toks, k.away.toks]) {
      for (const tok of toks) {
        for (const hit of this.by.get(`${k.slot}|${tok}`) || []) {
          if (hit.seen === pass) continue;
          hit.seen = pass;
          if (samePair(hit, k)) return hit;
        }
      }
    }
    return null;
  }
}

// The same identity, used the other way round: a lookup from a row to a value
// stored against whichever row names the same fixture. The Home list's live
// score patcher (data/livescores.ts) uses it to find the row a freshly-fetched
// scoreline belongs to, without re-running the whole merge.
export class RowLookup<V> {
  private by = new Map<string, { k: Keyed; v: V }[]>();
  private pass = 0;

  set(row: Row, v: V) {
    const k = keyRow(row);
    if (!k) return;
    for (let slot = k.slot - 1; slot <= k.slot + 1; slot++) {
      for (const tok of k.home.toks) this.push(`${slot}|${tok}`, k, v);
      for (const tok of k.away.toks) this.push(`${slot}|${tok}`, k, v);
    }
  }

  private push(key: string, k: Keyed, v: V) {
    const list = this.by.get(key);
    if (list) list.push({ k, v }); else this.by.set(key, [{ k, v }]);
  }

  get(row: Row): V | undefined {
    const k = keyRow(row);
    if (!k) return undefined;
    const pass = ++this.pass;
    for (const toks of [k.home.toks, k.away.toks]) {
      for (const tok of toks) {
        for (const hit of this.by.get(`${k.slot}|${tok}`) || []) {
          if (hit.k.seen === pass) continue;
          hit.k.seen = pass;
          if (samePair(hit.k, k)) return hit.v;
        }
      }
    }
    return undefined;
  }
}

// ---- merge -------------------------------------------------------------------

// Fold one lower-priority source into the accumulated list: every row that did
// not pair with one already there is merged into the matching section when there
// is one, otherwise appended as a new section.
// What a losing row still has to give. Only the winner's *blanks* are filled, so
// a lower-priority source can never overwrite a scoreline or a clock — it can only
// supply something that would otherwise be missing from the screen.
//
// Crests are the reason this exists. ESPN leads the merge and is the source most
// often missing one: measured 2026-08-02, 14 of 200 competitors on its
// all-competitions scoreboard carry no logo at all, while Flashscore had a crest
// for every one of its 622 rows and FotMob for all 306 of its. Those fixtures were
// drawing a coloured monogram with the real badge sitting unused in a row the
// merge had just thrown away.
function fillGaps(win: Row, lose: Row) {
  const w = win as any, l = lose as any;
  if (!w.homeLogo && l.homeLogo) w.homeLogo = l.homeLogo;
  if (!w.awayLogo && l.awayLogo) w.awayLogo = l.awayLogo;
  if (!w.homeShort && l.homeShort) w.homeShort = l.homeShort;
  if (!w.awayShort && l.awayShort) w.awayShort = l.awayShort;
  if (!w.kickoff && l.kickoff) w.kickoff = l.kickoff;
  // A red-card count of undefined means "not reported", which is not the same as
  // zero — a source that does report one fills it in.
  if (w.homeRedCards == null && l.homeRedCards != null) w.homeRedCards = l.homeRedCards;
  if (w.awayRedCards == null && l.awayRedCards != null) w.awayRedCards = l.awayRedCards;
}

// The same idea as fillGaps, one level up: the competition badge. Only ESPN and
// FotMob publish one, and ESPN leads the merge, so the section a fixture lands in
// is routinely the one *without* the crest while the source right behind it had
// the real thing. Nothing here can overwrite — a section only ever gains what it
// was missing.
function fillSectionGaps(host: Sec, from: Sec) {
  const h = host as any, f = from as any;
  if (!h.logo && f.logo) h.logo = f.logo;
  if (!h.country && f.country) h.country = f.country;
  if ((h.nav?.type ?? 'none') === 'none' && f.nav && f.nav.type !== 'none') h.nav = f.nav;
}

function absorb(out: Sec[], index: Index, owner: Map<Row, Sec>, next: Sec[]): Sec[] {
  // Nothing here trusts its input. This runs inside a promise chain with no
  // catch above it (see stream), so one malformed section from one provider —
  // or a half-swapped module after a Fast Refresh — took the whole Home list
  // down with an unhandled rejection instead of costing that one source.
  if (!Array.isArray(next)) return out;
  for (const ns of next) {
    if (!ns || !Array.isArray(ns.matches)) continue;
    const fresh: Row[] = [];
    // Which accepted section this one's fixtures turned out to already be in.
    // The names do not always join: ESPN calls it "Mexican Liga BBVA MX" and
    // FotMob "Liga MX", which share no run of words, so the name lookup below
    // finds nothing and the incoming section — badge and all — was dropped on the
    // floor because every one of its rows had already been paired. Where the
    // fixtures went is the more reliable answer than what the competition is
    // called, so it is counted here and used as the fallback host.
    const byRows = new Map<Sec, number>();
    for (const row of ns.matches) {
      if (!row) continue;
      const k = keyRow(row);
      // A row with no parseable kick-off cannot be paired with anything, but it is
      // still a real fixture and is kept rather than dropped.
      if (!k) { fresh.push(row); continue; }
      const dupe = index.find(k);
      if (dupe) {
        fillGaps(dupe.row, row);
        const host = owner.get(dupe.row);
        if (host) byRows.set(host, (byRows.get(host) || 0) + 1);
        continue;
      }
      // Added as we go, so two rows inside the same incoming source cannot both
      // land — a provider listing a fixture twice is rare but does happen.
      //
      // A copy, because fillGaps writes into whatever row won and the object here
      // belongs to the provider module's parsed feed, which is handed out again on
      // the next merge. Filling gaps in place would leak one merge's borrowings
      // into the next.
      const own = { ...row };
      k.row = own;
      index.add(k);
      fresh.push(own);
    }
    // The host is resolved before the empty check, not after. A competition whose
    // fixtures this source duplicates in full contributes no rows at all — and
    // that is exactly the case where it still has the league badge the section
    // in hand is missing.
    let host = out.find((s) => sameLeagueName(s.name, ns.name) && (!s.country || !ns.country || s.country === ns.country));
    if (!host && byRows.size) {
      // No name match, so go by where the fixtures landed — but only when they
      // mostly landed in one place. A couple of stray pairings is not evidence
      // that two competitions are one.
      let best: Sec | null = null, most = 0;
      for (const [sec, n] of byRows) if (n > most) { best = sec; most = n; }
      if (best && most >= fresh.length && most * 2 >= ns.matches.length) host = best;
    }
    const target = host || (fresh.length ? { ...ns, matches: [] as Row[] } : null);
    if (!target) continue;
    fillSectionGaps(target, ns);
    if (fresh.length) {
      target.matches.push(...fresh);
      for (const r of fresh) owner.set(r, target);
    }
    if (!host) out.push(target);
  }
  return out;
}

// Last sweep, inside a single competition. Two rows under the same section are by
// definition the same competition on the same day, so one shared club is enough
// on its own — the generic-name risk that forces the guard in samePair cannot
// arise when both rows are already known to be the same league. This is what
// removes the handful of pairs the cross-source rules deliberately play safe on
// ("Lyngby Boldklub v AGF" and "Lyngby v Aarhus" are one match).
function dedupeWithinSections(secs: Sec[]): Sec[] {
  for (const s of secs) {
    if (s.matches.length < 2) continue;
    const kept: Row[] = [];
    const keys: Keyed[] = [];
    for (const row of s.matches) {
      const k = keyRow(row);
      if (!k) { kept.push(row); continue; }
      const dupe = keys.find((o) =>
        o.slot >= k.slot - 1 && o.slot <= k.slot + 1 &&
        (samePair(o, k) || sameClub(o.home, k.home) > 0 || sameClub(o.away, k.away) > 0));
      // Same rule as the cross-source pass: the row being dropped still hands over
      // anything the kept one is missing before it goes.
      if (dupe) { fillGaps(dupe.row, row); continue; }
      keys.push(k);
      kept.push(row);
    }
    s.matches = kept;
  }
  return secs;
}

// An in-progress union: the accepted sections plus the index that decides what is
// already in them. Kept as an object so a stream can keep absorbing into one
// rather than rebuilding from scratch on every arrival.
// `owner` is which accepted section each accepted row sits in — the lookup that
// lets a later source find its way to the right section when the two names do
// not join (see absorb).
type Union = { secs: Sec[]; index: Index; owner: Map<Row, Sec> };

const emptyUnion = (): Union => ({ secs: [], index: new Index(), owner: new Map() });

// The first source used to be copied in wholesale, on the reasoning that there is
// nothing yet to pair it against. That skipped the *internal* pairing too, and the
// live feeds are each built from two day feeds — today plus yesterday, because a
// late kick-off is still running after the local date rolls over (fsLiveSections,
// and the FotMob pair beside it). A match that spans midnight is listed under both
// days, so it arrived twice, and because the two copies sit in two different
// league sections the within-section sweep in finish() never compared them either.
// Seen on Chattanooga Red Wolves v Spokane Velocity, which FotMob returns on both
// days. absorb() dedupes as it goes, so running every source through it fixes the
// first one against itself.
function addSource(u: Union, src: Sec[]): Union {
  if (!Array.isArray(src) || !src.length) return u;
  if (!u.owner) u.owner = new Map();
  u.secs = absorb(u.secs, u.index, u.owner, src);
  return u;
}

// A dash, not a nought. A fixture that has not kicked off has no score, and the
// three sources disagree about how to say so: ESPN and Flashscore publish "–",
// FotMob publishes "–" too — but a postponed or cancelled fixture comes back from
// ESPN in the `post` state carrying a real 0, and the merge can also hand a row a
// nought a neighbouring source supplied. The result was a list where some
// unstarted matches read "0 / 0" and the rest read "– / –". This is the one place
// every row passes through, so it is where they are made to agree.
const NO_SCORE = '–';
const CLOCK = /^\d{1,2}:\d{2}$/;
const NOT_PLAYED = /postpon|cancel|abandon|suspend|await|delay|susp|canc|post/i;

export const notStarted = (row: Row): boolean => {
  if (row.live) return false;
  const label = String(row.timeLabel ?? '').trim();
  if (CLOCK.test(label)) return true;
  // A called-off fixture only counts as unplayed while nobody has scored in it —
  // a match abandoned at 2-1 keeps the 2-1.
  const h = parseInt(String(row.homeScore), 10), a = parseInt(String(row.awayScore), 10);
  return NOT_PLAYED.test(label) && !(h > 0 || a > 0);
};

const blankUnstarted = (rows: Row[]): Row[] =>
  rows.map((r) => (notStarted(r) && (r.homeScore !== NO_SCORE || r.awayScore !== NO_SCORE)
    ? { ...r, homeScore: NO_SCORE, awayScore: NO_SCORE }
    : r));

// Crests, remembered across sections and across days.
//
// fillGaps already hands a row whatever crest a *paired* row from another source
// had. What it cannot do is help a fixture no other source listed — and those
// were the rows still drawing a coloured monogram. A club plays in more than one
// competition and on more than one day, though, and the crest is the same every
// time, so every badge this app has seen is kept by normalised club name and
// handed to any later row that has none. Same for the competition badge, which
// only two of the three sources publish at all.
const crestByTeam = new Map<string, any>();
const badgeByLeague = new Map<string, string>();
const leagueKey = (name: string, country: string) =>
  `${normTeam(name)}|${(country || '').toLowerCase().slice(0, 3)}`;

// Kept across launches too — see data/disk.ts. A crest never changes, so this is
// the one thing in the feed that is worth trusting from storage indefinitely.
const CREST_CAP = 4_000;
// The badge this app has seen for a club, wherever it saw it. `{uri}` or a bare
// URL depending on which source supplied it, so callers normalise.
export function crestFor(name: string): string | undefined {
  const hit = name ? crestByTeam.get(normTeam(name)) : undefined;
  const url = typeof hit === 'string' ? hit : hit?.uri;
  return url || undefined;
}

export function crestSnapshot(): { teams: [string, any][]; leagues: [string, string][] } {
  return {
    teams: [...crestByTeam.entries()].slice(-CREST_CAP),
    leagues: [...badgeByLeague.entries()].slice(-CREST_CAP),
  };
}
export function primeCrests(s: { teams?: [string, any][]; leagues?: [string, string][] } | null) {
  for (const [k, v] of s?.teams || []) if (v && !crestByTeam.has(k)) crestByTeam.set(k, v);
  for (const [k, v] of s?.leagues || []) if (v && !badgeByLeague.has(k)) badgeByLeague.set(k, v);
}

// Ordering and the within-competition sweep are presentation, not accumulation,
// so they run on a copy — the union itself stays appendable.
function finish(u: Union): Sec[] {
  const out = u.secs.map((s) => ({ ...s, matches: [...s.matches] }));
  dedupeWithinSections(out);
  // Learn first, over everything on the day, then fill: a crest that arrives in
  // the last section is still available to the first one.
  for (const s of out) {
    const anyS = s as any;
    if (anyS.logo) badgeByLeague.set(leagueKey(s.name, s.country), anyS.logo);
    for (const row of s.matches) {
      const r = row as any;
      if (r.homeLogo && r.homeName) crestByTeam.set(normTeam(r.homeName), r.homeLogo);
      if (r.awayLogo && r.awayName) crestByTeam.set(normTeam(r.awayName), r.awayLogo);
    }
  }
  for (const s of out) {
    const anyS = s as any;
    if (!anyS.logo) {
      const known = badgeByLeague.get(leagueKey(s.name, s.country));
      if (known) anyS.logo = known;
    }
    s.matches = s.matches.map((row) => {
      const r = row as any;
      const home = r.homeLogo || (r.homeName ? crestByTeam.get(normTeam(r.homeName)) : undefined);
      const away = r.awayLogo || (r.awayName ? crestByTeam.get(normTeam(r.awayName)) : undefined);
      return home === r.homeLogo && away === r.awayLogo ? row : { ...row, homeLogo: home, awayLogo: away };
    });
  }
  for (const s of out) {
    // Importance is decided by what the competition *is*, not by which of the
    // three happened to list it: a section built from FotMob's or Flashscore's
    // feed carries that provider's flat fallback rank (950 / 960), so the
    // Champions League sat below a regional cup ESPN had indexed. Whichever is
    // better informed wins, and everything nobody ranks shares one bucket so it
    // sorts alphabetically rather than by source.
    const byName = leagueRank(s.name, s.country);
    s.rank = Math.min(s.rank >= UNRANKED ? UNRANKED : s.rank, byName);
    s.matches = blankUnstarted(s.matches);
    // Within a section, kick-off order.
    s.matches.sort((a, b) => (Date.parse(a.kickoff) || 0) - (Date.parse(b.kickoff) || 0));
  }
  // Between sections, importance first, then name.
  out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return out.filter((s) => s.matches.length);
}

// Sources in priority order; each one only adds what the ones before it lacked.
export function mergeSources(...sources: Sec[][]): Sec[] {
  const u = emptyUnion();
  for (const src of sources) addSource(u, src);
  return finish(u);
}

export const countMatches = (secs: Sec[]) => secs.reduce((n, s) => n + s.matches.length, 0);

// ---- progressive delivery ----------------------------------------------------

export type DayFeed = {
  sections: Sec[];
  total: number;   // matches currently in the list
  live: number;    // how many of them are in progress
  loaded: number;  // sources that have answered
  sources: number; // sources being waited on
  done: boolean;
};

const feedOf = (sections: Sec[], loaded: number, sources: number): DayFeed => ({
  sections,
  total: countMatches(sections),
  live: sections.reduce((n, s) => n + s.matches.filter((m) => m.live).length, 0),
  loaded, sources, done: loaded >= sources,
});

// Fetch all three at once and re-emit the union every time one lands, so the list
// paints as soon as the fastest source answers instead of waiting on the slowest.
// The union is always rebuilt in priority order from whatever has arrived, so a
// row shown from Flashscore is replaced by ESPN's when ESPN turns up — the merge
// order never depends on which network call happened to win.
//
// Returns a cancel function; after it is called nothing further is emitted.
function stream(loaders: (() => Promise<Sec[]>)[], emit: (f: DayFeed) => void): () => void {
  const results: (Sec[] | null)[] = loaders.map(() => null);
  let union = emptyUnion();
  let absorbed = 0;          // sources already folded in, in priority order
  let loaded = 0;
  let last: Sec[] = [];
  let cancelled = false;

  const advance = () => {
    // Fold in every source that is now contiguous from the front. Out-of-order
    // arrivals wait, so a Flashscore row can never outrank an ESPN one that is
    // still in flight.
    let changed = false;
    while (absorbed < loaders.length && results[absorbed]) {
      addSource(union, results[absorbed]!);
      absorbed++;
      changed = true;
    }
    if (changed) last = finish(union);
    return changed;
  };

  loaders.forEach((load, i) => {
    load()
      .catch(() => [] as Sec[])
      .then((secs) => {
        if (cancelled) return;
        results[i] = secs;
        loaded++;
        // The merge is the one thing here with no fallback: a throw inside it
        // used to surface as an unhandled rejection and stop the list dead at
        // whatever it had drawn. Whatever the union managed to build is still
        // emitted, and the run still finishes.
        let changed = false;
        try { changed = advance(); } catch {}
        // Emit on real progress, and always on the last arrival so `done` lands.
        if (changed || loaded === loaders.length) emit(feedOf(last, loaded, loaders.length));
      })
      .catch(() => {});
  });

  return () => { cancelled = true; };
}

// ---- warm feeds --------------------------------------------------------------
//
// The last union produced for a day (and for LIVE) is kept in memory, so a screen
// that asks for one it has already seen paints from it on the very first frame
// while the three sources re-fetch behind it. Combined with data/warm.ts, which
// runs the same streams during the splash screen, the Home list is already
// populated the moment it mounts rather than a second and a half later.
//
// Only the finished union of a run is cached: a partial one would leave the list
// short if the screen were opened and closed while the sources were still
// arriving.
const feedCache = new Map<string, DayFeed>();

export const feedKey = (day: Date) =>
  `d${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;

export const LIVE_KEY = 'live';

// The cache survives the process, too — data/disk.ts writes each finished union
// to storage and hands it back on the next cold start, so the very first frame
// of a fresh launch already has a list on it. These two are its whole interface:
// `primeFeed` puts a union in without fetching anything, `onFeedCached` says when
// a fresh one is worth writing out.
type Sink = (key: string, feed: DayFeed) => void;
let sink: Sink | null = null;

export function primeFeed(key: string, feed: DayFeed) {
  if (!feedCache.has(key)) feedCache.set(key, feed);
}

export function onFeedCached(fn: Sink | null) {
  sink = fn;
}

// Re-emitting a cached feed marks it `done` from the caller's point of view only
// once the live run also finishes, so the "loading more" hint stays honest.
function cached(key: string, emit: (f: DayFeed) => void, start: (e: (f: DayFeed) => void) => () => void): () => void {
  const hit = feedCache.get(key);
  if (hit) emit(hit);
  let cancelled = false;
  const cancel = start((f) => {
    if (f.done || !hit) {
      feedCache.set(key, f);
      if (f.done) sink?.(key, f);
    }
    // A cached feed is a whole day; a partial live run is not. Emitting one over
    // the other would visibly shrink the list, so early rounds are held back
    // when there was something to show already.
    if (!cancelled && (!hit || f.done)) emit(f);
  });
  return () => { cancelled = true; cancel(); };
}

export function daySectionsStream(day: Date, emit: (f: DayFeed) => void): () => void {
  return cached(feedKey(day), emit, (e) => stream([
    () => espnDaySections(day),
    () => fmbDaySections(day),
    () => fsDaySections(day),
    // Fourth and last. Bzzoiro indexes competitions the other three do not, and
    // its day feed was being built for the detail screen and never merged, so
    // those leagues were missing from the Home list entirely.
    () => bzzDaySections(day),
  ], e));
}

// LIVE tab: same union, filtered to in-progress. FotMob's day index carries the
// running minute and Flashscore's carries the period start it is derived from, so
// a live row from any source ticks. Yesterday is included for FotMob because a
// late kick-off is still running after the local date has rolled over; the other
// two handle that inside their own live helpers.
export function liveSectionsStream(now: Date, emit: (f: DayFeed) => void): () => void {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const liveOnly = (secs: Sec[]) =>
    secs.map((s) => ({ ...s, matches: s.matches.filter((m) => m.live) })).filter((s) => s.matches.length);
  return cached(LIVE_KEY, emit, (e) => stream([
    () => espnLiveSections(now),
    () => Promise.all([fmbDaySections(now), fmbDaySections(y)]).then(([a, b]) => liveOnly([...a, ...b])),
    () => fsLiveSections(now),
    () => bzzDaySections(now).then(liveOnly),
  ], e));
}

// One-shot forms, for callers that genuinely need the finished union (the tests
// and the live-table builder). The screens use the streaming pair above.
const once = (start: (emit: (f: DayFeed) => void) => () => void): Promise<Sec[]> =>
  new Promise((resolve) => {
    const cancel = start((f) => {
      if (!f.done) return;
      cancel();
      resolve(f.sections);
    });
  });

export const daySections = (day: Date) => once((emit) => daySectionsStream(day, emit));
export const liveSections = (now = new Date()) => once((emit) => liveSectionsStream(now, emit));
