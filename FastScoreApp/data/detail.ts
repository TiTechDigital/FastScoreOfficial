// One match detail load, filled from all three sources.
//
// A row's nav id names the provider that listed it — `espn:{slug}:{id}`,
// `fmb:{id}` or `fs:{id}` — and that provider is the base view. But no provider
// answers everything: ESPN publishes no player photos and no ratings, FotMob
// serves its league table from a separate gzipped host, Flashscore has no
// commentary and no table at all. So whatever the base is missing is fetched from
// the other two, in the order they are worth asking.
//
// The join between sources is the same one the Home list's merge uses: the two
// club names, fuzzy-compared, anchored on the kick-off day.
//
//   base            fills from
//   ESPN            FotMob (lineups pre-kickoff), Flashscore (stats, lineups)
//   FotMob          ESPN (table, commentary), Flashscore (stats)
//   Flashscore      ESPN (table, commentary), FotMob (lineups, photos)
//
// Nothing here throws for a missing supplement — a source that has never heard of
// the fixture simply contributes nothing and the tab it would have filled stays
// hidden.

import { espnMatch, espnFind, type EspnMatchView } from './espn';
import { fmbMatchView, findMatch as fmbFindMatch, lastKey } from './fmb';
import { fsMatchView, fsFind } from './fs';
import { pairScore } from './bzz';
import type { TimelineRow } from './logic';

// Where this fixture lives in each provider. The merge resolves all three anyway
// to fill its gaps, and throwing the ids away meant anything that wanted to poll
// the same match cheaply had to re-run the fuzzy name lookup itself. data/pulse.ts
// races these three addresses for the next goal.
export type MatchRefs = {
  espn?: { league: string; id: string };
  fmb?: { id: string };
  fs?: { day: string; id: string };
};

export type DetailView = EspnMatchView & { coachHome?: string; coachAway?: string; refs?: MatchRefs };

type Source = 'espn' | 'fmb' | 'fs';

// Ask order for a gap, best-answer-first. ESPN leads because it is the only one
// of the three with a league table and running commentary.
const FALLBACKS: Source[] = ['espn', 'fmb', 'fs'];

// `scope` is whatever the provider needs alongside the id: ESPN's league slug,
// Flashscore's day key. FotMob addresses a match by id alone.
function parseId(rawId: string): { source: Source; scope: string; id: string } | null {
  if (rawId.startsWith('espn:')) {
    const [, league, id] = rawId.split(':');
    return id ? { source: 'espn', scope: league, id } : null;
  }
  if (rawId.startsWith('fs:')) {
    const [, day, id] = rawId.split(':');
    return id ? { source: 'fs', scope: day, id } : null;
  }
  if (rawId.startsWith('fmb:')) return { source: 'fmb', scope: '', id: rawId.slice(4) };
  return null;
}

async function loadFrom(source: Source, scope: string, id: string, live: boolean): Promise<DetailView> {
  if (source === 'espn') return await espnMatch(scope, id, live);
  if (source === 'fmb') return await fmbMatchView(id, live);
  return await fsMatchView(scope, id, live);
}

// Resolve the same fixture inside another provider, then load its view. Returns
// null for "that provider does not have this match", which is the common case in
// the lower divisions and must stay silent.
async function borrow(source: Source, base: DetailView, live: boolean): Promise<{ view: DetailView; ref: MatchRefs } | null> {
  const kickoff = base.kickoff ? new Date(base.kickoff) : null;
  if (!kickoff || !isFinite(kickoff.getTime())) return null;
  try {
    if (source === 'espn') {
      const hit = await espnFind(base.home.name, base.away.name, kickoff, pairScore);
      if (!hit) return null;
      return { view: await espnMatch(hit.league, hit.eventId, live), ref: { espn: { league: hit.league, id: hit.eventId } } };
    }
    if (source === 'fmb') {
      const id = await fmbFindMatch(base.home.name, base.away.name, kickoff);
      if (!id) return null;
      return { view: await fmbMatchView(String(id), live), ref: { fmb: { id: String(id) } } };
    }
    const hit = await fsFind(base.home.name, base.away.name, kickoff, pairScore);
    if (!hit) return null;
    return { view: await fsMatchView(hit.day, hit.id, live), ref: { fs: { day: hit.day, id: hit.id } } };
  } catch {
    return null;
  }
}

// What is still missing after the base (and anything borrowed so far). A block
// counts as present the moment it has content — a half-filled tab is still a tab
// the user can read, and re-fetching to improve it is not worth a network call.
// Stats are the exception: a provider that publishes one lonely row (FotMob does
// this on its lower-coverage fixtures) leaves a Stats tab not worth opening, so
// that still counts as a gap.
const MIN_STAT_ROWS = 4;
const statRows = (v: DetailView) => v.statGroups.reduce((n, g) => n + g.rows.length, 0);

// ESPN's soccer boxscore publishes no expected goals at all — its whole stat list
// is shots/passes/tackles counters. FotMob and Flashscore both publish xG (and
// xGOT, xA) on the fixtures their models cover. So a stat block without xG counts
// as a gap even when it has plenty of rows: otherwise every match ESPN happens to
// list loses xG for no reason other than which source got there first.
const hasXg = (v: DetailView) =>
  v.statGroups.some((g) => g.rows.some((r) => /\bxg\b|expected goals/i.test(r.label)));

// A lineup is not one block that is either there or not. Providers publish it in
// pieces and lose different pieces: Flashscore often has an XI with no bench,
// FotMob a full squad with no formation string, ESPN a roster with no
// substitutions before the match is over. Treating "has any lineup at all" as
// answered is what left half-drawn Lineups tabs on matches where another source
// had the missing half all along — so any missing piece counts as a gap and
// fill() then takes only the pieces that are actually missing.
const XI = 11;
const lineupGap = (v: DetailView) =>
  v.homeLineup.length < XI || v.awayLineup.length < XI
  || !v.benchHome.length || !v.benchAway.length
  || !v.formationHome || !v.formationAway
  || !v.substitutions.length;

const gapsIn = (v: DetailView) => ({
  stats: statRows(v) < MIN_STAT_ROWS,
  xg: !hasXg(v),
  lineups: !v.hasLineups || lineupGap(v),
  table: !v.hasTable,
  commentary: !v.commentary.length,
  timeline: !v.timeline.length,
  info: !v.info.length,
  coaches: !v.coachHome && !v.coachAway,
  logos: !v.home.logo || !v.away.logo,
});

const anyGap = (g: ReturnType<typeof gapsIn>) => Object.values(g).some(Boolean);

// Key moments is one provider's event list, and providers disagree about which
// events count. ESPN's keyEvents is scorers/cards/subs and almost never records a
// goal the referee took back; Flashscore and FotMob both publish it. A non-empty
// ESPN timeline used to block the borrow outright, so a chalked-off goal the user
// watched happen was simply absent. This is deliberately not a gap in gapsIn() —
// most matches have no reversed decision at all, and making it one would force
// two extra lookups on every match to discover that.
const goalCount = (v: DetailView) => v.timeline.filter((r) => r.kind === 'event' && r.isGoal).length;
const cancelCount = (v: DetailView) =>
  v.timeline.filter((r) => r.kind === 'event' && r.eventType === 'goal-cancelled').length;

// Surname key, for telling whether two providers are naming the same player.
// One writes "A. Sundgren", another "Alexander Sundgren" and Flashscore
// "Sundgren A." — the surname is the only part all three agree on. Shared with
// the lineup join rather than reimplemented: this file had its own copy, and it
// carried the same trailing-initial bug (see lastKey in data/fmb.ts), which here
// meant every Flashscore bench player keyed to a forename initial and the
// on-the-pitch filter below matched the wrong men.

// Fill in the pieces of the lineup the base is missing, one side and one piece at
// a time.
//
// The rule that keeps this honest: an XI and the bench beneath it must come from
// the same provider *for the same team*, because that is the pair whose shirt
// numbers and substitution minutes have to agree. The two teams are independent —
// taking the home XI from Flashscore and the away XI from FotMob is fine, they
// share nothing. So each side is decided on its own, and a bench is only borrowed
// onto a base XI when the base has no bench at all, with anyone already on the
// pitch filtered out of it.
function fillLineups(out: DetailView, from: DetailView) {
  const sides = [
    { xi: 'homeLineup', bench: 'benchHome', form: 'formationHome', home: true },
    { xi: 'awayLineup', bench: 'benchAway', form: 'formationAway', home: false },
  ] as const;

  for (const s of sides) {
    const mineXI = out[s.xi] as any[];
    const theirXI = from[s.xi] as any[];
    const mineBench = out[s.bench] as any[];
    const theirBench = from[s.bench] as any[];

    // A complete XI beats a partial one. The bench and the formation follow it,
    // because they are the same provider's account of the same team.
    if (theirXI.length >= XI && mineXI.length < XI) {
      (out as any)[s.xi] = theirXI;
      if (theirBench.length) (out as any)[s.bench] = theirBench;
      if (from[s.form]) (out as any)[s.form] = from[s.form];
      continue;
    }

    // The base's XI stands. Only the pieces it is missing are taken.
    if (!mineBench.length && theirBench.length) {
      const onPitch = new Set((out[s.xi] as any[]).map((p) => lastKey(p.name)).filter(Boolean));
      const bench = theirBench.filter((p) => !onPitch.has(lastKey(p.name)));
      if (bench.length) (out as any)[s.bench] = bench;
    }
    if (!out[s.form] && from[s.form]) (out as any)[s.form] = from[s.form];
  }

  // Substitutions name players by name, not by id, so they read correctly
  // against either provider's squad — but they are only worth taking whole, and
  // only when the base has none.
  if (!out.substitutions.length && from.substitutions.length) out.substitutions = from.substitutions;

  out.hasLineups = out.homeLineup.length > 0 || out.awayLineup.length > 0;
}

// A placeholder is not a name. Providers publish an unresolved scorer as an empty
// string, a dash, or literally "TBD"/"Unknown" — all of which reached the screen
// as the scorer of a goal.
const NO_NAME = /^(|-|–|—|\?+|tbd|tba|n\/?a|unknown|own goal)$/i;
const unnamed = (s: string | undefined) => NO_NAME.test(String(s || '').trim());

// Fill in the players the base timeline left blank, from the same minute and side
// in another provider's timeline. Only blanks are touched — a name the base does
// have is never overwritten, because the two feeds abbreviate differently and
// swapping one for the other mid-list would read as two different matches.
function namePlayers(into: TimelineRow[], from: TimelineRow[]): TimelineRow[] {
  const holes = into.some((r) => r.kind === 'event' && unnamed(r.player));
  if (!holes || !from.length) return into;
  const key = (r: any) => `${parseInt(String(r.minute), 10)}|${r.isHome ? 'h' : 'a'}|${r.isGoal ? 'g' : r.eventType || ''}`;
  const named = new Map<string, string>();
  for (const r of from) {
    if (r.kind !== 'event' || unnamed(r.player)) continue;
    const k = key(r);
    if (!named.has(k)) named.set(k, r.player);
  }
  if (!named.size) return into;
  return into.map((r) => {
    if (r.kind !== 'event' || !unnamed(r.player)) return r;
    const hit = named.get(key(r));
    return hit ? { ...r, player: hit } : r;
  });
}

// Copy only the blocks the target is missing. Every other block moves whole — two
// providers name and scope the same figures differently, so a spliced one would
// read as two half-tables.
function fill(into: DetailView, from: DetailView): DetailView {
  const g = gapsIn(into);
  const out: DetailView = { ...into };
  // Stats move as one block rather than row-by-row: two providers name and scope
  // the same counter differently ("Passes" vs "Accurate passes"), and a spliced
  // list would read as two half-tables. The other source wins when the base has
  // barely any rows, or when it has xG and the base does not.
  const takeStats = (g.stats && statRows(from) > statRows(into))
    || (g.xg && hasXg(from) && statRows(from) >= Math.min(statRows(into), MIN_STAT_ROWS));
  if (takeStats) {
    out.statGroups = from.statGroups;
    out.possHome = from.possHome;
    out.possAway = from.possAway;
    out.hasStats = true;
  }
  if (g.lineups && from.hasLineups) fillLineups(out, from);
  if (g.table && from.hasTable) {
    out.tableRows = from.tableRows;
    out.hasTable = true;
    out.tableNote = from.tableNote;
    out.tableGroup = from.tableGroup;
  }
  if (g.commentary && from.commentary.length) out.commentary = from.commentary;
  // The other provider also wins the timeline when it recorded a reversed
  // decision the base did not — but only if it still has every goal the base has,
  // so trading up for the disallowed goal can never lose a real one.
  const takeTimeline = (g.timeline && from.timeline.length)
    || (cancelCount(into) === 0 && cancelCount(from) > 0 && goalCount(from) >= goalCount(into))
    // A thin account against a full one: FotMob files five events for a whole
    // match in the leagues it only lists, where Flashscore has every card and
    // substitution. The fuller one wins when it has every goal too.
    || (from.timeline.length >= into.timeline.length * 2 + 2 && goalCount(from) >= goalCount(into));
  if (takeTimeline) {
    out.timeline = from.timeline;
    // The scorer chips under the score are read off the timeline, so they follow it.
    if (!into.homeScorers.length && !into.awayScorers.length) {
      out.homeScorers = from.homeScorers;
      out.awayScorers = from.awayScorers;
    }
  }
  // A goal whose scorer the base never named. ESPN in particular publishes the
  // event with an empty athlete on plenty of lower-division fixtures, which drew
  // a goal row with no name against it. Another provider almost always has the
  // name, so it is copied across per row — matched on minute and side, which is
  // all two feeds reliably agree on.
  if (out.timeline !== from.timeline) out.timeline = namePlayers(out.timeline, from.timeline);

  if (g.info && from.info.length) out.info = from.info;
  else if (from.info.length > out.info.length) {
    // Not a gap, but one provider knows the stadium and referee and another only
    // the kick-off — keep whichever line the base does not already have.
    const seen = new Set(out.info.map((r) => r.label));
    out.info = [...out.info, ...from.info.filter((r) => !seen.has(r.label))];
  }
  if (g.coaches) {
    out.coachHome = out.coachHome || from.coachHome;
    out.coachAway = out.coachAway || from.coachAway;
  }
  if (!out.home.logo && from.home.logo) out.home = { ...out.home, logo: from.home.logo };
  if (!out.away.logo && from.away.logo) out.away = { ...out.away, logo: from.away.logo };
  // Only ESPN publishes the tie, so a fixture based on any other provider picks
  // it up here — which is most of them, since ESPN leads the merge only when it
  // listed the fixture itself.
  // ESPN is the only one of the three that publishes elapsed seconds, so a
  // fixture based on FotMob or Flashscore gets its running clock from here.
  if (!out.clock && from.clock) out.clock = from.clock;
  // How the tie was settled, and who won it. Only ESPN flags a winner, and only
  // ESPN and Flashscore carry a shootout, so a fixture based on the third
  // provider gets both from whichever of the other two answered.
  if (!out.shootoutHome && from.shootoutHome) {
    out.shootoutHome = from.shootoutHome;
    out.shootoutAway = from.shootoutAway;
  }
  if (!out.winner && from.winner) out.winner = from.winner;
  if (!out.tie && from.tie) out.tie = from.tie;
  if (!out.round && from.round) out.round = from.round;
  if (!out.leagueName && from.leagueName) {
    out.leagueName = from.leagueName;
    out.leagueCountry = out.leagueCountry || from.leagueCountry;
  }
  return out;
}

// Load a match from whichever provider listed it, then top it up from the others.
// `live` only shortens cache TTLs — a finished match is cached for minutes, a
// running one for seconds, so the poll in the detail screen stays cheap.
export async function loadMatchDetail(
  rawId: string,
  live = true,
  onProgress?: (view: DetailView) => void
): Promise<DetailView> {
  const parsed = parseId(rawId);
  if (!parsed) throw new Error(`unroutable match id ${rawId}`);

  // The base provider's own address, so a caller always has at least one to poll.
  const own: MatchRefs =
    parsed.source === 'espn' ? { espn: { league: parsed.scope, id: parsed.id } }
    : parsed.source === 'fs' ? { fs: { day: parsed.scope, id: parsed.id } }
    : { fmb: { id: parsed.id } };

  let view: DetailView = { ...await loadFrom(parsed.source, parsed.scope, parsed.id, live), refs: own };
  onProgress?.(view);

  // Nothing to borrow: a fully-answered base must not cost two extra lookups.
  if (!anyGap(gapsIn(view))) return view;

  const results = await Promise.allSettled(
    FALLBACKS.filter((source) => source !== parsed.source).map(async (source) => {
      const other = await borrow(source, view, live);
      return other ? { source, other } : null;
    })
  );

  for (const result of results) {
    if (result.status !== 'fulfilled' || !result.value?.other) continue;
    view = fill(view, result.value.other.view);
    view.refs = { ...view.refs, ...result.value.other.ref };
    onProgress?.(view);
    // Both borrows were already fetched in parallel above, so there is nothing to
    // save by stopping here — and stopping cost real content: the second source
    // is often the only one that recorded a disallowed goal, which fill() checks
    // for outside the gap list.
  }
  return view;
}
