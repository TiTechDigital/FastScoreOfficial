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
import { useEffect, useState } from 'react';
import { normTeam, clubKey, bzzDaySections } from './bzz';
import { leagueRank, sameLeagueName, UNRANKED } from './leagues';
import { footballLogoFor } from './flogos';
import { isLowRes } from './crest';

// Section identity moved to data/leagues.ts, which also owns the ranking that
// reads off it. Re-exported because data/table.ts joins on it.
export { sameLeagueName };

type Row = Sec['matches'][number];

// club-name keys
//
// Every comparison below runs off a pre-computed key rather than the raw name.
// A full day is ~1600 rows against ~550 already accepted, and re-normalising a
// club name inside that loop (NFD, eight regex passes) was most of a third of a
// second on desktop — several times that on a phone.

// A club's women's, reserve and youth sides carry the same name plus a marker,
// and they genuinely can be playing at the same moment as the first team — so a
// marker is pulled out of the name and compared separately (see marksAgree). The
// marker words are also short enough that the token filter drops them, which is
// exactly why they have to be pulled out first.
const MARKERS = /\b(w|women|femminile|feminino|feminin|fem|ii|iii|b|c|u\d{2}|res|reserves|academy|youth|jr)\b/gi;

type Key = { norm: string; toks: string[]; set: Set<string>; mark: string; initials: string };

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
  // The club's initials, for a name of three or more words — "Moghreb Atletico
  // Tetuan" → "mat", "Fath Union Sport" → "fus". This is how the same fixture
  // listed one way abbreviated ("MAT Tetouan" v "FUS Rabat") and the other in
  // full is recognised as one match (see sameClub). Only 3+ words: a two-word
  // club's two-letter initials collide far too easily to trust.
  const initials = toks.length >= 3 ? toks.map((w) => w[0]).join('') : '';
  const k: Key = { norm: toks.join(' '), toks, set: new Set(toks), mark, initials };
  if (keyCache.size >= MAX_KEYS) keyCache.clear();
  keyCache.set(name, k);
  return k;
}

// Confidence that two keys name the same club — the same shape as matchScore in
// data/bzz.ts, working off the pre-split tokens. 100 is an exact normalised
// match, 50+ a containment ("Athletico" ⊂ "Athletico Paranaense"), 40 a plural
// tail ("Aalesund"/"Aalesunds"), 0 no.
function sameClub(a: Key, b: Key): number {
  if (!a.toks.length || !b.toks.length) return 0;
  if (a.norm === b.norm) return 100;
  let shared = 0;
  for (const w of a.toks) if (b.set.has(w)) shared++;
  if (shared && (shared === a.toks.length || shared === b.toks.length)) return 50 + shared;
  if (a.toks.length === 1 && b.toks.length === 1) {
    const [x, y] = a.norm.length <= b.norm.length ? [a.norm, b.norm] : [b.norm, a.norm];
    if (x.length >= 5 && y.startsWith(x)) return 40;
  }
  // One side abbreviated to the other's initials — "MAT" is a token of a row
  // whose opponent spells it "Moghreb Atletico Tetuan" (initials "mat"). Strong,
  // but below a real token match; samePair still requires the *other* club to
  // agree too, so a chance initials collision cannot pair two fixtures on its own.
  if (a.initials && b.set.has(a.initials)) return 70;
  if (b.initials && a.set.has(b.initials)) return 70;
  return 0;
}

const sharedTokens = (a: Key, b: Key) => a.toks.reduce((n, w) => n + (b.set.has(w) ? 1 : 0), 0);

// The tokens a club is indexed and looked up under: its name tokens plus, for a
// 3+ word name, its initials — so an abbreviated listing ("MAT") and the full
// one ("Moghreb Atletico Tetuan") land in the same bucket and get compared.
const tokensOf = (k: Key): string[] => (k.initials ? [...k.toks, k.initials] : k.toks);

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

// fixture identity

// Two providers agree on kick-off to the minute long before they agree on how to
// spell a club, so pairing starts from the clock and only then compares names.
// A 20-minute window absorbs the odd provider disagreement over a delayed start
// without ever reaching the next slot on a half-hourly schedule.
const SLOT_MS = 20 * 60_000;

type Keyed = { row: Row; slot: number; ms: number; home: Key; away: Key; seen: number };

const keyRow = (row: Row): Keyed | null => {
  const t = Date.parse(row.kickoff);
  if (!isFinite(t)) return null;
  return { row, slot: Math.round(t / SLOT_MS), ms: t, home: keyOf(row.homeName), away: keyOf(row.awayName), seen: 0 };
};

// Do these two rows describe sides of the same kind — both the first team, or
// both the women's/reserve/youth side?
//
// Comparing the markers club by club and rejecting any difference was too strict,
// and visibly so: inside a women's competition *every* club is the women's side,
// and the sources disagree about whether to say so. ESPN calls it "De Graafschap"
// under "Dutch Vrouwen Eredivisie" while FotMob calls the same club "De Graafschap
// (W)" — so the fixture never paired and the Dutch, Scottish, Canadian and
// American women's leagues were each listed twice over, once per source. Measured
// on 2026-08-23, 11 of the union's 13 duplicate fixtures were this.
//
// Two *different* markers are still never the same team — "Arsenal W" against
// "Arsenal II". What is forgiven is one source tagging the fixture and the other
// not tagging it at all.
//
// That forgiveness used to be granted on an exact kick-off match alone, on the
// reasoning that a club's first team and its reserve side would never start at
// the very same instant. They do, routinely, and it produced the worst class of
// bug this app can have — a wrong scoreline on a live match:
//
//   2. Bundesliga       Hannover 96    2-2  Karlsruher SC   (live, 93')
//   Regionalliga North  Hannover 96 II 3-2  St. Pauli II    (finished)
//
// Both kicked off at exactly 16:30:00.000Z on 2026-09-04, and normTeam drops
// tokens under three characters — so "96" and "II" both vanish and the two home
// clubs normalise to the identical string "hannover". The reserve fixture paired
// with the first team's row on the strength of that one club, and Hannover 96
// showed 3-2 while it was drawing 2-2.
//
// So a mismatched marker no longer buys the single-club shortcut in samePair():
// the fixture has to agree on *both* clubs. That still pairs the women's leagues
// this leniency was written for — "De Graafschap" against "De Graafschap (W)"
// names the same two clubs on both sides — while a first team and its own
// reserves, which by definition differ on the other club, can never pair.
type MarkMatch = 'same' | 'lenient' | 'no';

function marksAgree(a: Keyed, b: Keyed): MarkMatch {
  const am = `${a.home.mark}|${a.away.mark}`;
  const bm = `${b.home.mark}|${b.away.mark}`;
  if (am === bm) return 'same';
  const aTagged = !!(a.home.mark || a.away.mark);
  const bTagged = !!(b.home.mark || b.away.mark);
  if (aTagged && bTagged) return 'no';
  return a.ms === b.ms ? 'lenient' : 'no';
}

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
  const marks = marksAgree(a, b);
  if (marks === 'no') return false;
  const h = sameClub(a.home, b.home);
  const w = sameClub(a.away, b.away);
  if (h && w) return true;
  // One source marked the squad and the other did not. Both clubs have to agree
  // for that to be the same fixture — see marksAgree above for the live scoreline
  // this cost.
  if (marks === 'lenient') return false;
  if (!h && !w) return false;
  const [ma, mb] = h ? [a.home, b.home] : [a.away, b.away];
  const [oa, ob] = h ? [a.away, b.away] : [a.home, b.home];
  return (h || w) >= 100 || sharedTokens(ma, mb) >= 2 || looksAlike(oa, ob);
}

// The same fixture listed the other way round. Sources disagree about which
// side is at home far more often at a neutral ground or in a national-team
// tournament: on 2026-10-06 ESPN had the Arabian Gulf Cup tie as "United Arab
// Emirates 0-2 Saudi Arabia" while FotMob and Flashscore both had "Saudi Arabia
// 2-0 United Arab Emirates". samePair() never matched the two, so ESPN's
// reversed row took the slot unchallenged — wrong way round, and opening a
// detail screen with nothing in it. The evidence asked for is the same as
// samePair()'s, crossed over — a club cannot be at home in one fixture and away
// in another inside the same twenty minutes — within one competition (see
// absorb, where the caller checks that). One club is often all there is:
// FotMob calls the other side "UAE", ESPN "United Arab Emirates".
function swappedPair(a: Keyed, b: Keyed): boolean {
  const marks = marksAgree(a, b);
  if (marks === 'no') return false;
  const x = sameClub(a.home, b.away);
  const y = sameClub(a.away, b.home);
  if (x && y) return true;
  if (marks === 'lenient' || (!x && !y)) return false;
  const [ma, mb] = x ? [a.home, b.away] : [a.away, b.home];
  const [oa, ob] = x ? [a.away, b.home] : [a.home, b.away];
  return (x || y) >= 100 || sharedTokens(ma, mb) >= 2 || looksAlike(oa, ob);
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
      for (const tok of tokensOf(k.home)) this.push(`${slot}|${tok}`, k);
      for (const tok of tokensOf(k.away)) this.push(`${slot}|${tok}`, k);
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
    for (const toks of [tokensOf(k.home), tokensOf(k.away)]) {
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

  // The already-added row naming the same fixture with home and away crossed.
  findSwapped(k: Keyed, accept: (hit: Keyed) => boolean): Keyed | null {
    const pass = ++this.pass;
    for (const toks of [tokensOf(k.home), tokensOf(k.away)]) {
      for (const tok of toks) {
        for (const hit of this.by.get(`${k.slot}|${tok}`) || []) {
          if (hit.seen === pass) continue;
          hit.seen = pass;
          if (swappedPair(hit, k) && accept(hit)) return hit;
        }
      }
    }
    return null;
  }
}

// Which way round a fixture is, put to the vote. Every source that lists it is
// one vote; the row on screen follows the majority. FotMob breaks a tie — it is
// what the competition pages are built from, so the row and the page it opens
// agree, and its detail screen is the full one.
type Votes = { k: Keyed; keep: number; keepFmb: boolean; swap: Row[] };
const votes = new WeakMap<Row, Votes>();
const isFmb = (r: Row) => String((r as any)?.nav?.id || '').startsWith('fmb:');
const voteOf = (k: Keyed): Votes => {
  let v = votes.get(k.row);
  if (!v) { v = { k, keep: 1, keepFmb: isFmb(k.row), swap: [] }; votes.set(k.row, v); }
  return v;
};

// Turns the row on screen round when the other sources outvote it: it takes on
// the first dissenting row whole — names, crests, score, and the detail screen
// it opens — and keeps only what that row lacks. The index entry is crossed
// over too, so later sources pair against the corrected orientation.
function settle(v: Votes) {
  const n = v.swap.length;
  const fmbSwap = v.swap.some(isFmb);
  if (!(n > v.keep || (n === v.keep && fmbSwap && !v.keepFmb))) return;
  const win = v.k.row as any;
  const from = (v.swap.find(isFmb) || v.swap[0]) as any;
  const old = { ...win };
  for (const key of Object.keys(win)) delete win[key];
  Object.assign(win, from);
  // Whatever the dissenting row did not carry, from the old row crossed over.
  const flip: [string, string][] = [['homeLogo', 'awayLogo'], ['homeShort', 'awayShort'], ['homeRedCards', 'awayRedCards']];
  for (const [h, a] of flip) {
    if (win[h] == null && old[a] != null) win[h] = old[a];
    if (win[a] == null && old[h] != null) win[a] = old[h];
  }
  const hk = v.k.home; v.k.home = v.k.away; v.k.away = hk;
  // The tally turns round with it.
  const keep = v.keep; v.keep = n; v.swap = Array(keep).fill(old);
  v.keepFmb = isFmb(win);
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

// merge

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
  // Flashscore's address for the same fixture, kept for the lower divisions,
  // where its match screen is the complete one (see preferFlashscore in finish).
  if (!w.fsNav && String(l.nav?.id || '').startsWith('fs:')) w.fsNav = l.nav;
  if (!w.homeLogo && l.homeLogo) w.homeLogo = l.homeLogo;
  if (!w.awayLogo && l.awayLogo) w.awayLogo = l.awayLogo;
  if (!w.homeShort && l.homeShort) w.homeShort = l.homeShort;
  if (!w.awayShort && l.awayShort) w.awayShort = l.awayShort;
  if (!w.kickoff && l.kickoff) w.kickoff = l.kickoff;
  // A red-card count of undefined means "not reported", which is not the same as
  // zero — a source that does report one fills it in.
  if (w.homeRedCards == null && l.homeRedCards != null) w.homeRedCards = l.homeRedCards;
  if (w.awayRedCards == null && l.awayRedCards != null) w.awayRedCards = l.awayRedCards;
  // Only two of the four sources record a shootout, and the one that wins the
  // merge is often the third.
  if (!w.homeShootout && l.homeShootout) { w.homeShootout = l.homeShootout; w.awayShootout = l.awayShootout; }
  // Only ESPN reports who went through on aggregate, and it is regularly not the
  // source that wins the merge for a qualifying tie.
  if (!w.advanced && l.advanced) { w.advanced = l.advanced; w.advanceNote = l.advanceNote; }
}

// The same idea as fillGaps, one level up: the competition badge. Only ESPN and
// FotMob publish one, and ESPN leads the merge, so the section a fixture lands in
// is routinely the one *without* the crest while the source right behind it had
// the real thing. Nothing here can overwrite — a section only ever gains what it
// was missing.
function fillSectionGaps(host: Sec, from: Sec) {
  const h = host as any, f = from as any;
  if (!h.fsNav && String(h.nav?.id || '').startsWith('fsl:')) h.fsNav = h.nav;
  if (h.low === undefined && f.low !== undefined) h.low = f.low;
  if (!h.fsNav && String(f.nav?.id || '').startsWith('fsl:')) h.fsNav = f.nav;
  if (!h.logo && f.logo) h.logo = f.logo;
  if (!h.country && f.country) h.country = f.country;
  if ((h.nav?.type ?? 'none') === 'none' && f.nav && f.nav.type !== 'none') h.nav = f.nav;
  // A competition identified by id beats one identified by name: the name has to
  // be searched for and can land on the wrong division, the id cannot.
  else if (
    h.nav?.type === 'competition' && f.nav?.type === 'competition' &&
    /^(name|fsl):/.test(String(h.nav.id || '')) && String(f.nav.id || '').startsWith('fmb:')
  ) h.nav = f.nav;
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
      if (!dupe) {
        // Only inside one competition. Measured over four days, crossed rows
        // from different competitions were never the same match: the men's
        // and women's sides of two colleges, same names, same kick-off.
        const crossed = index.findSwapped(k, (hit) => {
          const h = owner.get(hit.row);
          return !!h && sameLeagueName(h.name, ns.name);
        });
        if (crossed) {
          const v = voteOf(crossed);
          v.swap.push(row);
          settle(v);
          const host = owner.get(crossed.row);
          if (host) byRows.set(host, (byRows.get(host) || 0) + 1);
          continue;
        }
      }
      if (dupe) {
        const v = voteOf(dupe);
        v.keep++;
        if (isFmb(row)) v.keepFmb = true;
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
//
// It also gets a wider clock than the cross-source pass, for the same reason it
// gets a weaker name rule: a club cannot play two fixtures of the same competition
// three quarters of an hour apart, so a disagreement that large is two sources
// arguing about the kick-off rather than two matches. The twenty-minute slot was
// not enough — ESPN and FotMob had Chacarita Juniors v San Martín half an hour
// apart on 2026-08-23 and the union listed it twice.
const SAME_SECTION_MS = 45 * 60_000;

function dedupeWithinSections(secs: Sec[]): Sec[] {
  for (const s of secs) {
    if (s.matches.length < 2) continue;
    const kept: Row[] = [];
    const keys: Keyed[] = [];
    for (const row of s.matches) {
      const k = keyRow(row);
      if (!k) { kept.push(row); continue; }
      const dupe = keys.find((o) =>
        Math.abs(o.ms - k.ms) <= SAME_SECTION_MS && marksAgree(o, k) &&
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
const NOT_PLAYED = /postpon|cancel|abandon|suspend|await|delay|susp|canc|post|award|interrupt/i;
// Labels that mean the match has been played, whatever its score is. A 0-0 under
// one of these is a real result and must keep its noughts.
const PLAYED = /^(ft|aet|aof|ap|pen|pens|awd|ended|final)\b/i;

/** Has this fixture been played, or is it at least under way? */
export const started = (live: boolean, label: string): boolean =>
  !!live || PLAYED.test(String(label ?? '').trim());

/**
 * Is this fixture over? Played and no longer running — which is what separates a
 * result from a score that is still moving, and the only state in which naming a
 * winner on a list row means anything.
 */
export const finished = (live: boolean, label: string): boolean =>
  !live && PLAYED.test(String(label ?? '').trim());

/**
 * A fixture that is not being played, and not because it has not started yet.
 *
 * The three providers publish this as free text and each spells it their own way
 * — ESPN files a postponement as `state: 'post'` with `completed: false` and
 * shortDetail "Postponed", FotMob as a liveTime key, Flashscore as its own label
 * — so the word in the label is the only thing all three agree on. NOT_PLAYED
 * above already reads that vocabulary for the list's score column; this names the
 * state instead of just detecting it, because a screen has room to say which one
 * it is and a list row does not.
 *
 * `final` is the distinction that matters to a reader: a suspended or delayed
 * match is expected to resume and its page should keep updating, whereas a
 * postponed or abandoned one is over for the day. Same split as haltOf() in
 * data/fmb.ts, which is where it was first needed.
 */
export type CalledOff = { kind: string; label: string; final: boolean };

const OFF_LABELS: { re: RegExp; kind: string; label: string; final: boolean }[] = [
  // "Postp." is Flashscore's abbreviation (data/fs.ts, AC_OFF).
  { re: /postpon|\bpostp?\b/i, kind: 'postponed', label: 'Postponed', final: true },
  { re: /award/i, kind: 'awarded', label: 'Awarded', final: true },
  { re: /abandon|\babn\b/i, kind: 'abandoned', label: 'Abandoned', final: true },
  { re: /cancel|\bcanc\b/i, kind: 'cancelled', label: 'Cancelled', final: true },
  { re: /interrupt/i, kind: 'interrupted', label: 'Interrupted', final: false },
  { re: /suspend|\bsusp\b/i, kind: 'suspended', label: 'Suspended', final: false },
  { re: /delay/i, kind: 'delayed', label: 'Delayed', final: false },
  // FotMob's catch-all for a fixture it has stopped clocking without saying why.
  { re: /await/i, kind: 'called-off', label: 'Called off', final: true },
];

/**
 * Competitions where a tie level at full time is replayed rather than settled.
 *
 * No provider publishes this. A drawn FA Cup qualifier comes back from ESPN as a
 * plain "FT" with `notes: []`, identical to a league draw — so the screen called
 * it a finished result when the tie was not actually decided. Confirmed against
 * the feed: Dorking Wanderers 2-2 Southall on 2026-09-20 (season slug
 * "second-round-qualifying") is re-listed as the same fixture on 2026-09-22.
 *
 * Deliberately narrow. Replays are being withdrawn across the game — the FA
 * abolished them in the FA Cup proper from 2024-25 — so a competition goes in
 * here only when its replays have actually been seen in the feed, never because
 * the tie looks like a cup. Naming a replay that is not coming is worse than
 * saying nothing: the reader waits for a second match that never happens.
 *
 * `round` is matched too, because the same competition name covers rounds that
 * replay and rounds that do not.
 */
const REPLAY_COMPS: { league: RegExp; round?: RegExp }[] = [
  // English FA Cup, qualifying rounds only. The proper (1st round onward) has
  // not replayed since 2024-25.
  { league: /\bfa cup\b.*\bqualif|\bqualif.*\bfa cup\b/i },
];

/**
 * Is this drawn tie going to a replay? Call only for a fixture that has actually
 * finished level — it answers the competition's rule, not the scoreline.
 */
export const goesToReplay = (leagueName: string, round = ''): boolean => {
  const l = String(leagueName ?? '').trim();
  if (!l) return false;
  const r = String(round ?? '').trim();
  return REPLAY_COMPS.some((c) => c.league.test(l) && (!c.round || c.round.test(r)));
};

export const calledOff = (label: string): CalledOff | null => {
  const s = String(label ?? '').trim();
  if (!s) return null;
  // A played result wins over the vocabulary test. "AP" (after penalties) would
  // otherwise trip nothing here, but a provider wording a full-time label with
  // one of these words would, and a real result must never read as called off.
  if (PLAYED.test(s)) return null;
  for (const o of OFF_LABELS) if (o.re.test(s)) return { kind: o.kind, label: o.label, final: o.final };
  return null;
};

export const notStarted = (row: Row): boolean => {
  if (row.live) return false;
  const label = String(row.timeLabel ?? '').trim();
  if (CLOCK.test(label)) return true;
  // A called-off fixture only counts as unplayed while nobody has scored in it —
  // a match abandoned at 2-1 keeps the 2-1.
  const h = parseInt(String(row.homeScore), 10), a = parseInt(String(row.awayScore), 10);
  if (NOT_PLAYED.test(label) && !(h > 0 || a > 0)) return true;
  // Last resort, and the one that catches what the two rules above cannot: the
  // kick-off has not happened yet. Every source publishes a clock for a fixture
  // it has not started, but they publish it in their own shape and not always the
  // "HH:MM" the first rule tests for — an empty label, a localised word, a
  // provider that flipped a match out of `pre` early. Those rows were reaching the
  // list carrying the nought their feed happened to have in the score column,
  // which is why some unstarted matches read "0 - 0" and the rest read "– –".
  //
  // The clock is the fact underneath all of it, so it decides. A label that says
  // the match has been played still wins — a fixture whose kick-off time is wrong
  // in the feed must not have a real full-time score blanked.
  const kickoff = Date.parse(row.kickoff);
  return isFinite(kickoff) && kickoff > Date.now() && !PLAYED.test(label);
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
// time, so every badge this app has seen is kept by club name and handed to any
// later row that has none. Same for the competition badge, which only two of
// the three sources publish at all.
//
// Keyed with clubKey rather than the matcher's normaliser: that one strips the
// legal form, which made "Barcelona SC" of Ecuador and "FC Barcelona" one club
// and put the Spanish badge on the Ecuadorian rows (data/bzz.ts).
const crestByTeam = new Map<string, any>();
const badgeByLeague = new Map<string, string>();
const leagueKey = (name: string, country: string) =>
  `${normTeam(name)}|${(country || '').toLowerCase().slice(0, 3)}`;

// The same badges, keyed by their raw section name instead of leagueKey's
// (name, country) pair — for a place like a player's or team's honours list,
// which names a competition ("Champions League") with no country to pin it
// down the way a fixture's section has one. Looked up with sameLeagueName
// rather than an exact key, since a trophy list's own spelling is rarely a
// byte-for-byte match for whichever feed's spelling this app happened to
// cache the badge under ("UEFA Champions League").
const leagueLogoByRawName = new Map<string, string>();
const logoListeners = new Set<() => void>();
const emitLogos = () => { for (const fn of logoListeners) fn(); };

/**
 * A competition's badge by name alone. Best-effort and read-only: it only
 * knows whatever this app has already seen a real badge for — mostly this
 * week's fixtures, via the Home list's own prefetch — so a competition with
 * nothing currently in season, or one no source publishes a crest for, comes
 * back undefined and the caller should fall back to something else.
 */
export function leagueLogoFor(name: string): string | undefined {
  if (!name) return undefined;
  for (const [n, url] of leagueLogoByRawName) if (sameLeagueName(n, name)) return url;
  return undefined;
}

/**
 * Live version of leagueLogoFor: re-renders once if the badge resolves after
 * this component mounted (the Home list's prefetch is usually well ahead of
 * a player or team screen being opened, but not always — a cold start can
 * still be fetching when the honours tab is the first thing tapped).
 */
export function useLeagueLogo(name: string): string | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    logoListeners.add(fn);
    return () => { logoListeners.delete(fn); };
  }, []);
  return leagueLogoFor(name);
}

// Kept across launches too — see data/disk.ts. A crest never changes, so this is
// the one thing in the feed that is worth trusting from storage indefinitely.
const CREST_CAP = 4_000;
// The badge this app has seen for a club, wherever it saw it. `{uri}` or a bare
// URL depending on which source supplied it, so callers normalise.
export function crestFor(name: string): string | undefined {
  const hit = name ? crestByTeam.get(clubKey(name)) : undefined;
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
  let learnedLogo = false;
  for (const s of out) {
    const anyS = s as any;
    if (anyS.logo) {
      badgeByLeague.set(leagueKey(s.name, s.country), anyS.logo);
      if (!leagueLogoByRawName.has(s.name)) learnedLogo = true;
      leagueLogoByRawName.set(s.name, anyS.logo);
    }
    for (const row of s.matches) {
      const r = row as any;
      // A blurry 30px badge (or none) gets football-logos.cc's sharp crest when
      // the club and its country match exactly (data/flogos.ts). Only noted
      // here, not written over the row's own badge: TeamLogo asks for it by name
      // (data/crest.ts) and falls back to the original if it fails to load.
      for (const side of ['home', 'away'] as const) {
        if (isLowRes(r[`${side}Logo`])) footballLogoFor(r[`${side}Name`], s.country);
      }
      if (r.homeLogo && r.homeName) crestByTeam.set(clubKey(r.homeName), r.homeLogo);
      if (r.awayLogo && r.awayName) crestByTeam.set(clubKey(r.awayName), r.awayLogo);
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
      const home = r.homeLogo || (r.homeName ? crestByTeam.get(clubKey(r.homeName)) : undefined);
      const away = r.awayLogo || (r.awayName ? crestByTeam.get(clubKey(r.awayName)) : undefined);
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
    // The lower divisions go to Flashscore first. A competition FotMob only lists
    // (internalRank 0), or one neither FotMob lists nor ESPN ranks, has its
    // complete match screens and competition page on Flashscore: lineups, stats,
    // every player linked to a profile, the whole season by round. FotMob's
    // screen for the same Albanian top-flight match had no lineups, no stats and
    // five events.
    const sx = s as any;
    const low = sx.low === true || (sx.low === undefined && s.rank >= UNRANKED);
    if (low) {
      if (sx.fsNav) s.nav = sx.fsNav;
      s.matches = s.matches.map((row) => {
        const r = row as any;
        return r.fsNav && !String(r.nav?.id || '').startsWith('fs:') ? { ...row, nav: r.fsNav } : row;
      });
    }
    s.matches = blankUnstarted(s.matches);
    // Within a section, kick-off order.
    s.matches.sort((a, b) => (Date.parse(a.kickoff) || 0) - (Date.parse(b.kickoff) || 0));
  }
  // Between sections, importance first, then name.
  out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  if (learnedLogo) emitLogos();
  return out.filter((s) => s.matches.length);
}

// Sources in priority order; each one only adds what the ones before it lacked.
export function mergeSources(...sources: Sec[][]): Sec[] {
  const u = emptyUnion();
  for (const src of sources) addSource(u, src);
  return finish(u);
}

export const countMatches = (secs: Sec[]) => secs.reduce((n, s) => n + s.matches.length, 0);

// progressive delivery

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

// warm feeds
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

// The last union built for a day, without fetching anything. data/warm.ts keeps
// today's and LIVE refreshed on a 20s loop for the Home list's benefit, so
// anything else that needs to know what is on — the followed-team watcher, the
// Favourites page's team search — can read them for free rather than starting a
// fifth and sixth copy of the same four requests.
export const cachedFeed = (key: string): DayFeed | undefined => feedCache.get(key);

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

// The sources index a day by its own date boundary — FotMob's in particular
// spills past local midnight — so at 23:00 the feed for "today" also carried the
// small hours of tomorrow, and those matches showed under today. Each row's
// kick-off is turned into the reader's local calendar day and compared to the
// day being shown; a row on another day is dropped.
//
// A row whose kick-off does not parse is also dropped here. On a date-specific
// list a fixture whose time cannot be placed on this day is the exact shape of
// the bug this guards against — Bzzoiro (which carries no crest) listing an
// unscheduled or wrong-day match with an empty `event_date`, which then showed
// under today with no logo and no time. ESPN, FotMob and Flashscore all carry a
// real ISO kick-off, so only those genuinely-unplaceable rows are lost.
function onDay(sections: Sec[], day: Date): Sec[] {
  const sameDay = (iso: string): boolean => {
    const t = Date.parse(iso || '');
    if (!t) return false;
    const d = new Date(t);
    return d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate();
  };
  return sections
    .map((s) => ({ ...s, matches: s.matches.filter((m) => sameDay(String((m as any).kickoff || ''))) }))
    .filter((s) => s.matches.length);
}

export function daySectionsStream(day: Date, emit: (f: DayFeed) => void): () => void {
  // Flashscore's day feed boundary runs ahead of the local day, so a local day's
  // matches are split across two of its offsets — near midnight the bulk of
  // "today" sits in the *previous* offset (measured 2026-10-09 23:20 CET: 539 of
  // today's 558 matches were in offset −1, only 19 in offset 0). Fetching the one
  // offset lost them, which is why a late-evening Home list collapsed to a couple
  // of hundred. Both adjacent FS feeds are pulled and onDay trims each to the day
  // actually being shown; the union dedupes the overlap by match id.
  const prev = new Date(day); prev.setDate(prev.getDate() - 1);
  return cached(feedKey(day), emit, (e) => stream([
    () => espnDaySections(day).then((s) => onDay(s, day)),
    () => fmbDaySections(day).then((s) => onDay(s, day)),
    () => fsDaySections(day).then((s) => onDay(s, day)),
    () => fsDaySections(prev).then((s) => onDay(s, day)),
    // Last. Bzzoiro indexes competitions the other three do not, and its day feed
    // was being built for the detail screen and never merged, so those leagues
    // were missing from the Home list entirely.
    () => bzzDaySections(day).then((s) => onDay(s, day)),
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
