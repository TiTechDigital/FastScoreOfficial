// The competition page's data.
//
// One FotMob response — /api/data/leagues?id= — carries the whole competition:
// the table, every fixture and result with its round, the season's statistical
// leaders (top scorer, most assists, best rated), the transfer window across the
// division, and the roll of past winners. The same trade as data/team.ts: no
// other source here publishes a competition in one request, and ESPN's is spread
// over endpoints keyed by a league slug this app often does not hold.
//
// A competition reaches the screen as a nav id in one of two shapes:
//
//   fmb:87        FotMob's own league id, carried by anything that knew it — a
//                 search result, a club's league, a fixture's competition.
//   name:LaLiga   Named but not identified, which is most of the app: a match
//                 header knows "LaLiga" and a country. Resolved once, then kept.
//
// Nothing is synthetic. A competition FotMob does not carry gets a page saying
// so, exactly as a player or a club does.

import { FMB_DATA, ESPN_V2_BASE, ESPN_SITE_BASE } from './config';
import { fmbDown, fmbFetch } from './fmbgate';
import { normTeam, matchScore, searchName } from './bzz';
import { leagueTier } from './tier';
import { colorFor, fixText, mono } from './espn';
import { fmbTeamLogo, fmbLeagueLogo, CCODE } from './fmb';
import { ESPN_LEAGUE_BY_SLUG, ESPN_LEAGUE_BY_ID } from './espnLeagues';
import { wikiSeasonTable, tableLooksRight } from './wiki';
import { teamNavForId, teamNavForName } from './team';
import { dayText, leagueBadge } from './look';
import { fsArchive, fsDaySections, fsCompetition, fsPastPlayers, fsPlayersByName, fsSearch, fsSeasonOf, type FsPageRow, type FsSeason, type FsStandingsGroup } from './fs';
import type { Nav } from './nav';
import type { TableRowVM } from './logic';

const FMB = FMB_DATA;
const TIMEOUT_MS = 9_000;
/** How long a page of the current season is kept before it is asked for again. */
const VIEW_MS = 10 * 60_000;

const cache = new Map<string, any>();
const cachedAt = new Map<string, number>();
const inflight = new Map<string, Promise<any>>();

async function get<T = any>(path: string): Promise<T> {
  const url = FMB + path;
  const hit = cache.get(url);
  if (hit && (url.includes('&season=') || Date.now() - (cachedAt.get(url) || 0) < VIEW_MS)) return hit as T;
  const running = inflight.get(url);
  if (running) return running;
  const p = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fmbFetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`league ${res.status}`);
      const data = await res.json();
      if (data == null) throw new Error('empty');
      cache.set(url, data);
      cachedAt.set(url, Date.now());
      return data;
    } finally {
      clearTimeout(timer);
      inflight.delete(url);
    }
  })();
  inflight.set(url, p);
  return p;
}

// the view

export type LeagueMatch = {
  id: string;
  round: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  homeScore: string;
  awayScore: string;
  /** Local kick-off time, or the status word once it has started. */
  label: string;
  /** Crests, for rows whose clubs have no FotMob id (a Flashscore-built page). */
  homeLogo?: string;
  awayLogo?: string;
  live: boolean;
  played: boolean;
  date: string;
  at: number;
  nav: Nav;
  /**
   * Which division of a tiered competition this was played in — "A", "B", "C"
   * for the Nations League — and empty for every competition that has only one.
   * Set when divisions are merged onto one page (see withSiblings): without it a
   * merged "Round 1" is three divisions' fixtures in one undifferentiated list.
   */
  division?: string;
};

/** One of FotMob's ranked leaderboards — top scorer, most assists, best rated. */
export type LeagueLeader = {
  title: string;
  players: { name: string; team: string; teamId: string; value: string; photo: string; nav: Nav }[];
  /**
   * Which division of a tiered competition this board is for — "League A" — and
   * empty for a competition with only one. A top scorer is a top scorer *of a
   * division*: the Nations League has three, and one list of three unrelated
   * leaders labelled "Top scorer" states a thing that is not true of any of them.
   */
  division?: string;
};

export type LeagueWinner = {
  season: string;
  winner: string;
  winnerId: string;
  runnerUp: string;
  runnerUpId: string;
  /** Crest and club link, for a champion with no FotMob id. */
  winnerLogo?: string;
  winnerNav?: Nav;
};

/** One table inside a competition played in groups. */
export type LeagueGroup = {
  name: string;
  rows: TableRowVM[];
  /** Which division of a tiered competition, when there is more than one. */
  division?: string;
};

/** One tie in a knockout bracket, over one leg or two. */
export type BracketTie = {
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  /** Aggregate over the tie, or the single match's score. Empty before it is played. */
  homeScore: string;
  awayScore: string;
  /** Which club went through; '' while the tie is still open. */
  winnerId: string;
  /** Each leg, oldest first, so a tie reads the way it was played. */
  /** How a level tie was settled: "4–2 on penalties". */
  note?: string;
  legs: { id: string; score: string; date: string; nav: Nav }[];
  /** Crests and club links, for a bracket whose clubs have no FotMob id. */
  homeLogo?: string;
  awayLogo?: string;
  homeNav?: Nav;
  awayNav?: Nav;
};

export type BracketRound = { stage: string; ties: BracketTie[] };
/** A play-off round's shape without its ties: the stage and how many. */
export type BracketFormat = { stage: string; ties: number };

export type LeagueView = {
  id: string;
  name: string;
  country: string;
  logo: string;
  color: string;
  mono: string;
  season: string;
  seasons: string[];
  /** False for a season that has been played out — nothing on it can move. */
  current: boolean;
  /**
   * The divisions this page covers, in name order — ["League A", "League B",
   * "League C"]. Empty for a competition played as one, which is nearly all of
   * them; the screen shows its division picker only when this has entries.
   */
  divisions?: string[];
  /**
   * The seasons this competition can actually be opened at, newest first.
   *
   * Not the same as the seasons it has been played: FotMob serves a season back
   * to 2010/11 and ESPN's standings reach 2002/03, while the roll of champions
   * runs to 1888/89. The picker offers what can be loaded; History lists every
   * champion and marks which of them open.
   */
  openable: string[];
  /** True for a season assembled from ESPN's standings alone — table, no more. */
  tableOnly: boolean;
  /**
   * True for a season older than any table this app can reach, where the record
   * is who won it and who came second. That is genuinely all that is published
   * for 1902/03, and it is worth showing — the alternative is a picker that
   * stops at 2002 while the History tab lists champions back to 1888.
   */
  summaryOnly: boolean;
  /** The champion and runner-up of the season being shown, when known. */
  champion: LeagueWinner | null;
  table: TableRowVM[];
  /** Non-empty when the competition is played in groups instead of one table. */
  groups: LeagueGroup[];
  /** The knockout rounds, when the competition has any. */
  bracket: BracketRound[];
  /**
   * The play-offs this competition has, when this season's are not drawn yet —
   * last season's rounds, as a format. A league phase or a group stage reads
   * as complete without it, when the season actually ends in knockout rounds.
   */
  bracketFormat?: BracketFormat[];
  results: LeagueMatch[];
  fixtures: LeagueMatch[];
  leaders: LeagueLeader[];
  winners: LeagueWinner[];
};

const num = (v: any): number => {
  const n = Number(v);
  return isFinite(n) ? n : 0;
};

const hhmm = (iso: string): string => {
  const t = new Date(iso);
  if (isNaN(t.getTime())) return '';
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
};

// resolving a competition id

// A cup is not the league of the same name: "Coppa Italia Serie D" is not "Serie D".
const CUP_WORDS = new Set([
  'coppa', 'copa', 'cup', 'coupe', 'pokal', 'taca', 'beker', 'kupa', 'cupa', 'puchar', 'trofeo', 'pohar', 'kupok', 'bokal',
]);

// A country as competitions name themselves, in the local spelling too.
const COUNTRY_WORDS: Record<string, string> = {
  italia: 'Italy', italy: 'Italy', italian: 'Italy', espana: 'Spain', spain: 'Spain', spanish: 'Spain',
  deutschland: 'Germany', germany: 'Germany', german: 'Germany', france: 'France', french: 'France',
  portugal: 'Portugal', portuguese: 'Portugal', brasil: 'Brazil', brazil: 'Brazil', brazilian: 'Brazil',
  argentina: 'Argentina', argentine: 'Argentina', england: 'England', english: 'England', scotland: 'Scotland',
  scottish: 'Scotland', nederland: 'Netherlands', netherlands: 'Netherlands', dutch: 'Netherlands',
  belgique: 'Belgium', belgium: 'Belgium', belgian: 'Belgium', schweiz: 'Switzerland', suisse: 'Switzerland',
  switzerland: 'Switzerland', swiss: 'Switzerland', osterreich: 'Austria', austria: 'Austria', austrian: 'Austria',
  turkiye: 'Turkey', turkey: 'Turkey', turkish: 'Turkey', polska: 'Poland', poland: 'Poland', polish: 'Poland',
  mexico: 'Mexico', mexican: 'Mexico', chile: 'Chile', chilean: 'Chile', colombia: 'Colombia', colombian: 'Colombia',
  peru: 'Peru', ecuador: 'Ecuador', uruguay: 'Uruguay', paraguay: 'Paraguay', albania: 'Albania', shqiperia: 'Albania',
  greece: 'Greece', greek: 'Greece', romania: 'Romania', romanian: 'Romania', serbia: 'Serbia', srbija: 'Serbia',
  croatia: 'Croatia', hrvatska: 'Croatia', danmark: 'Denmark', denmark: 'Denmark', danish: 'Denmark',
  norge: 'Norway', norway: 'Norway', norwegian: 'Norway', sverige: 'Sweden', sweden: 'Sweden', swedish: 'Sweden',
  japan: 'Japan', japanese: 'Japan', korea: 'South Korea', korean: 'South Korea', china: 'China', chinese: 'China',
  russia: 'Russia', russian: 'Russia', ukraine: 'Ukraine', ukrainian: 'Ukraine', czech: 'Czech Republic',
};

// Words that make a competition a different one from the same name without them
// (see extraOk in leagueIdsForName). Only words that name a tier, an age group or
// a separate trophy — a country or a sponsor dropped on the way ("Mexican Liga
// BBVA MX" → "Liga MX") still finds the right league.
const DIVISION_WORDS = new Set([
  'serie', 'primavera', 'lega', 'dilettanti', 'eccellenza', 'promozione', 'juvenil', 'juvenis', 'junior', 'juniors',
  'youth', 'reserve', 'reserves', 'amateur', 'amateurs', 'regional', 'regionale', 'regionalliga', 'oberliga',
  'sub', 'under', 'academy', 'trophy', 'vase', 'plate', 'shield', 'supercup', 'supercopa', 'supercoppa', 'super',
  'tercera', 'segunda',
]);

const idByName = new Map<string, string>();
const tiersByName = new Map<string, string[]>();

/** FotMob's id for a competition named but not identified. */
export async function leagueIdForName(name: string, country = ''): Promise<string> {
  return (await leagueIdsForName(name, country))[0] || '';
}

/**
 * Every FotMob league that answers to this one name, best first.
 *
 * Usually one. But a competition played in divisions is several leagues in
 * FotMob's index and one section everywhere else: the UEFA Nations League is
 * 9806/9807/9808 ("… League A", "… B", "… C") while ESPN publishes the lot as a
 * single "UEFA Nations League". The matcher ignores tokens under three letters —
 * deliberately, so "Sarpsborg 08" still joins "Sarpsborg" — so the A, the B and
 * the C are invisible to it and all three score identically. Whichever the
 * search happened to list first won, and the competition page then showed one
 * division's 48 fixtures out of the ~144 the competition actually has.
 *
 * So the equal-scoring ones are all returned and the caller merges them. The
 * test for a sibling is deliberately strict — the same name *as the matcher sees
 * it* and the same country — because two competitions that merely score alike
 * are not one competition, and merging those would invent a page.
 */
export async function leagueIdsForName(name: string, country = ''): Promise<string[]> {
  const key = normTeam(name);
  if (!key) return [];
  const memo = `${key}|${country.toLowerCase()}`;
  const known = tiersByName.get(memo);
  if (known !== undefined) return known;

  // Every search index here is literal, and the feeds qualify a competition's
  // name with where it is played — sometimes leading ("Spanish LALIGA"),
  // sometimes trailing ("LigaPro Ecuador") — where the plain "LALIGA" or
  // "LigaPro" is what the directory actually indexes. So both ends are tried,
  // one word at a time from each side, rather than only ever dropping the
  // front two — a competition search that only tried "Spanish LALIGA" and
  // "LALIGA" still missed "LigaPro Ecuador", because dropping from the front
  // there leaves "Ecuador", not the club's own name.
  const words = String(name || '').split(/\s+/).filter(Boolean);
  const terms: string[] = [];
  const pushTerm = (v: string | undefined) => {
    const q = String(v || '').trim();
    if (q.length >= 3 && !terms.includes(q)) terms.push(q);
  };
  pushTerm(name);
  pushTerm(key);
  pushTerm(searchName(name));
  for (let i = 1; i < words.length; i++) pushTerm(words.slice(i).join(' '));
  for (let n = words.length - 1; n >= 1; n--) pushTerm(words.slice(0, n).join(' '));

  // Which competition this is, before any name is scored. A women's division is
  // named for the men's one with a word on the end — "Primera División
  // Femenina" — and the matcher reads that as the men's name plus an extra
  // token, which scores as a match. With the country bonus on top it scored
  // high enough to win outright, so every women's league opened the men's page
  // (data/tier.ts).
  const wantTier = leagueTier(name);
  const realCountry = isCountry(country);

  // A name that loses one of these words on the way to a match is naming a
  // different competition. FotMob has no "Coppa Italia Serie D", so the search
  // shortened the name a word at a time until "Coppa Italia" answered, and the
  // fourth-tier cup opened the page of the one Inter plays in. The same went for
  // Serie C's cup, Primavera's, and every "<cup> <tier>" FotMob does not index.
  //
  // A cup word or a country dropped is the same mistake one level up: with no
  // country to check against, "Coppa Italia Serie D" lost "Coppa Italia" and
  // matched Brazil's league "Serie D". A country named in the competition's own
  // name has to be the candidate's country, too.
  const extraOk = (cand: string, ccode: string): boolean => {
    const have = new Set(normTeam(cand).split(' '));
    const words = normTeam(name).split(' ').filter(Boolean);
    if (words.some((w) => !have.has(w) && (DIVISION_WORDS.has(w) || CUP_WORDS.has(w)))) return false;
    const named = words.map((w) => COUNTRY_WORDS[w]).find(Boolean);
    if (named && ccode && !sameCountry(ccode, named)) return false;
    return true;
  };

  // Every candidate, not just the leader: the winner's equals are what the
  // divisions of one competition look like from here.
  type Cand = { id: string; name: string; ccode: string; score: number };
  const cands = new Map<string, Cand>();
  let best = 0;
  for (const term of terms) {
    let groups: any;
    try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(term)}`); } catch { continue; }
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        if (x?.type !== 'league' || !x.id) continue;
        if (leagueTier(String(x.name || '')) !== wantTier) continue;
        if (!extraOk(String(x.name || ''), String(x.ccode || ''))) continue;
        // A named country is a fact about the competition, not a hint. Scored
        // as a bonus only, a league elsewhere that shared more of the name still
        // won: Mexico's "Liga Premier Serie A" opened Liga MX, Niger's "Super
        // Ligue" opened Ligue 1, three Belgian amateur groups opened Qatar's
        // Second Division. Continental and worldwide competitions name a region,
        // not a country, and are left to the name.
        if (realCountry && x.ccode && !sameCountry(String(x.ccode), country)) continue;
        let score = matchScore(key, normTeam(String(x.name || '')));
        if (!score) continue;
        // Half the divisions on earth are called "Premier League" or "Serie A".
        // The country is what separates them, so it is worth more than any
        // amount of extra name agreement.
        if (country && sameCountry(String(x.ccode || ''), country)) score += 200;
        const id = String(x.id);
        const prev = cands.get(id);
        if (!prev || score > prev.score) {
          cands.set(id, { id, name: fixText(String(x.name || '')), ccode: String(x.ccode || ''), score });
        }
        if (score > best) best = score;
      }
    }
    if (best >= (country ? 250 : 100)) break;
  }
  if (best < 50) {
    // Not found is worth remembering; not answered is not.
    if (!fmbDown()) tiersByName.set(memo, []);
    idByName.set(memo, '');
    return [];
  }

  const top = [...cands.values()].filter((c) => c.score === best);
  const lead = top[0];
  // Whether this name may stand for several divisions at all.
  //
  // The name being asked for decides, and it decides by whether it already names
  // a division. "UEFA Nations League" does not, so the A, the B and the C behind
  // it are one competition and belong on one page. "Serie A" does — and "Serie
  // A" and "Serie B" reduce to the same "serie" once the matcher drops the short
  // token, tie on score, share a country, and would otherwise be merged into a
  // single impossible page of two different competitions. "Ligue 1" and "LaLiga
  // 2" are the same trap.
  //
  // The test is exactly the difference between what the matcher reads and what
  // the name says: a name carrying a token the matcher ignores is naming a
  // division with it, and is never merged with anything.
  const namesADivision = normTeam(name) !== searchName(name);
  // The leader then decides what a sibling has to look like: same name under the
  // matcher's own normalisation (which is what made them tie) and same country.
  // Anything that merely scored alike is a different competition.
  const sameAsLead = (c: Cand) =>
    !namesADivision
    && searchName(c.name) === searchName(lead.name)
    && String(c.ccode || '').toUpperCase() === String(lead.ccode || '').toUpperCase();
  // Ordered by name so the divisions read A, B, C rather than in whatever order
  // the search answered, and capped: a name that somehow ties with a dozen
  // leagues is a matching failure, not a twelve-division competition.
  const found = top.filter(sameAsLead).sort((a, b) => a.name.localeCompare(b.name));
  // The divisions the search did not list.
  //
  // FotMob's suggest endpoint caps its answer, and for "UEFA Nations League" the
  // cap falls at three: A, B and C come back and D (id 9809) does not, though
  // asking for it by name finds it immediately. A competition missing a whole
  // division from its picker is the same bug this function exists to fix, one
  // tier down — so each letter the found set does not account for is asked for
  // directly, once, and cached with the rest.
  const extra: Cand[] = [];
  if (found.length > 1) {
    const have = new Set(found.map((c) => normTeam(c.name)));
    const LETTERS = ['A', 'B', 'C', 'D', 'E'];
    for (const letter of LETTERS) {
      const probe = `${name} ${letter}`;
      if (have.has(normTeam(probe))) continue;
      let groups: any;
      try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(probe)}`); } catch { break; }
      for (const g of groups || []) {
        for (const x of g?.suggestions || []) {
          if (x?.type !== 'league' || !x.id) continue;
          const cand: Cand = { id: String(x.id), name: fixText(String(x.name || '')), ccode: String(x.ccode || ''), score: best };
          // Held to the same bar as a searched sibling, plus the requirement that
          // it actually is the division asked for — otherwise "Serie A E" style
          // nonsense queries would drag in whatever the index answered with.
          if (normTeam(cand.name) !== normTeam(probe)) continue;
          if (!sameAsLead(cand)) continue;
          if (found.some((c) => c.id === cand.id) || extra.some((c) => c.id === cand.id)) continue;
          extra.push(cand);
        }
      }
    }
  }
  const out = [...found, ...extra].sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.id).slice(0, 6);
  const ids = out.length ? out : [lead.id];
  tiersByName.set(memo, ids);
  idByName.set(memo, ids[0]);
  return ids;
}

// The feeds spell a country three ways: FotMob answers with a code ("ESP"),
// ESPN with the English name ("Spain") and Flashscore with it shouted
// ("SPAIN"). CCODE is the map FotMob's own sections are labelled from.
const isCountry = (country: string): boolean => {
  const c = String(country || '').trim();
  if (!c) return false;
  if (CCODE[c.toUpperCase()]) return true;
  const n = normTeam(c);
  return Object.values(CCODE).some((v) => normTeam(String(v)) === n);
};

const sameCountry = (ccode: string, country: string): boolean => {
  const a = String(ccode || '').trim().toUpperCase();
  const b = String(country || '').trim();
  if (!a || !b) return false;
  if (a === b.toUpperCase()) return true;
  return normTeam(CCODE[a] || '') === normTeam(b);
};

/**
 * The division a competition nav asks to open on, if any.
 *
 * Home publishes one section per division of a tiered competition (see
 * sectionsFrom in data/espn.ts) and each carries its own division after a `#`,
 * so tapping League B opens League B rather than whichever division the
 * directory happened to list first.
 */
export const divisionOfNav = (navId: string): string => {
  const at = String(navId || '').indexOf('#');
  return at < 0 ? '' : String(navId).slice(at + 1);
};

/** The nav a competition name alone can produce. */
export const leagueNavForName = (name: string, country = ''): Nav =>
  name ? ({ type: 'competition', id: `name:${name}${country ? `@${country}` : ''}` } as Nav) : ({ type: 'none' } as Nav);

/** The nav for a competition whose FotMob id is known. */
export const leagueNavForId = (id: string | number): Nav =>
  id ? ({ type: 'competition', id: `fmb:${id}` } as Nav) : ({ type: 'none' } as Nav);

// search

export type LeagueHit = {
  id: string;
  name: string;
  country: string;
  logo: string;
  /**
   * Set only for a row standing for several divisions at once, where it is a
   * `name:` nav so the competition page merges them (see leagueIdsForName). A
   * plain row has none and is opened by its id, as before.
   */
  nav?: Nav;
};

/** Competitions matching what was typed, for the search tab. */
export async function searchLeagues(term: string): Promise<LeagueHit[]> {
  const q = term.trim();
  if (q.length < 2) return [];
  // FotMob and Flashscore together. FotMob's index is the one with ids the rest
  // of the app reads, but it is short: "serie d" finds only Brazil's, and
  // "coppa italia serie d" finds nothing at all. Flashscore indexes every
  // competition it covers, so whatever FotMob does not list is added from there
  // and opens on its Flashscore page (the `fsl:` route the Home list uses).
  const [fmbHits, fsHits] = await Promise.all([fmbLeagueSearch(q).catch(() => []), fsSearch(q, 'tournament').catch(() => [])]);
  const out: LeagueHit[] = collapseDivisions(fmbHits).map((h) => ({ ...h, country: CCODE[h.country] || h.country }));
  const known = new Set(out.map((h) => `${normTeam(h.name)}|${normTeam(h.country)}`));
  // Flashscore's search is loose ("coppa italia serie d" also answers Serie A
  // and the FIFA Series), so one of its rows is taken only when every word typed
  // is in the name — a short word whole, a longer one as the start of a word.
  // The same rule drops the sponsor-named duplicate of a league FotMob already
  // listed under its plain name ("Abissnet Superiore").
  const qWords = normTeam(q).split(' ').filter(Boolean);
  const hasWords = (name: string) => {
    const w = normTeam(name).split(' ');
    return qWords.every((x) => w.some((y) => (x.length < 3 ? y === x : y.startsWith(x))));
  };
  const INTL = /^(international|world|europe|asia|africa|oceania|south america|north central america|north and central america)$/;
  const fmbNames = new Map<string, string[]>();
  for (const h of out) fmbNames.set(normTeam(h.name), [...(fmbNames.get(normTeam(h.name)) || []), normTeam(h.country)]);
  for (const h of fsHits) {
    if (!h.name || !hasWords(h.name)) continue;
    const key = `${normTeam(h.name)}|${normTeam(h.country)}`;
    if (known.has(key)) continue;
    // FotMob files continental competitions under "International", Flashscore
    // under "Europe" or "South America": the same competition, not a second one.
    const same = fmbNames.get(normTeam(h.name)) || [];
    if (same.length && (INTL.test(normTeam(h.country)) || same.some((c) => INTL.test(c)))) continue;
    known.add(key);
    out.push({
      id: `fsl:${h.path}`,
      name: h.name,
      country: h.country,
      logo: h.image,
      nav: { type: 'competition', id: `fsl:${h.path}` } as Nav,
    });
  }
  // Best match first: the exact name, then names that start with the query
  // ("Serie D - Group A"), then those that contain it ("Coppa Italia Serie D"),
  // then the rest — FotMob's own order kept within each.
  const want = normTeam(q);
  const rank = (h: LeagueHit) => {
    const n = normTeam(h.name);
    return n === want ? 0 : n.startsWith(want) ? 1 : n.includes(want) ? 2 : 3;
  };
  return out
    .map((h, i) => ({ h, i, r: rank(h) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.h)
    .slice(0, 25);
}

async function fmbLeagueSearch(q: string): Promise<LeagueHit[]> {
  const out: LeagueHit[] = [];
  const seen = new Set<string>();
  const terms = [q];
  const bare = searchName(q);
  if (bare && bare !== q) terms.push(bare);
  for (const t of terms) {
    let groups: any;
    try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(t)}`); } catch { continue; }
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        if (x?.type !== 'league' || !x.id) continue;
        const id = String(x.id);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({
          id,
          name: fixText(String(x.name || '')),
          country: String(x.ccode || ''),
          logo: fmbLeagueLogo(id),
        });
      }
    }
    if (out.length) break;
  }
  return out;
}

/**
 * Divisions of one competition, shown as one row.
 *
 * FotMob indexes a tiered competition as several leagues, so searching "nations
 * league" answered with "UEFA Nations League A", "… B" and "… C" — three rows,
 * each opening a third of the competition by its own id, which is the one route
 * into the page that never merges. Collapsed to a single row named for the
 * competition and carrying a `name:` nav, it opens the page that has all of it.
 *
 * The rule is the same one the merge itself uses: same name once the matcher's
 * ignored tokens are dropped, same country, and a shared prefix that is not the
 * whole name. So "Serie A" and "Serie B" — which also reduce to "serie" — are
 * left alone, because their shared prefix leaves nothing to tell them apart.
 */
// Every competition name ESPN publishes, keyed the way the matcher reads names.
// Built once, lazily: the catalogue is 220 entries and most sessions never search
// for a competition at all.
let espnNameSet: Set<string> | null = null;
const espnNames = (): Set<string> => {
  if (!espnNameSet) {
    espnNameSet = new Set<string>();
    for (const meta of ESPN_LEAGUE_BY_ID.values()) {
      const k = searchName(String(meta?.name || ''));
      if (k) espnNameSet.add(k);
    }
  }
  return espnNameSet;
};

function collapseDivisions(hits: LeagueHit[]): LeagueHit[] {
  const groups = new Map<string, LeagueHit[]>();
  for (const h of hits) {
    const key = `${searchName(h.name)}|${String(h.country || '').toUpperCase()}`;
    groups.set(key, [...(groups.get(key) || []), h]);
  }
  const out: LeagueHit[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) { out.push(...group); continue; }
    const words = (h: LeagueHit) => h.name.split(/\s+/).filter(Boolean);
    const first = words(group[0]);
    let n = 0;
    while (n < first.length && group.every((h) => words(h)[n] === first[n])) n++;
    // The whole name shared means the rows are spelled identically and the
    // division is not in the name at all — nothing to collapse them under.
    if (n === 0 || n >= first.length) { out.push(...group); continue; }
    const parent = first.slice(0, n).join(' ');
    // …and the shared part has to be a competition in its own right.
    //
    // Structurally there is nothing to tell "UEFA Nations League A/B/C" from
    // "Serie A"/"Serie B" or "Ligue 1"/"Ligue 2": all of them are a shared stem
    // plus a short token. The difference is that the Nations League is one
    // competition and Serie A and Serie B are two, and the only evidence for
    // that here is whether anyone publishes the stem as a competition. ESPN
    // does, for 220 of them, in the generated catalogue this app already ships
    // — it lists "UEFA Nations League" and nothing called "Serie" or "Ligue".
    if (!espnNames().has(searchName(parent))) { out.push(...group); continue; }
    const lead = [...group].sort((a, b) => a.name.localeCompare(b.name))[0];
    out.push({
      id: lead.id,
      name: parent,
      country: lead.country,
      logo: lead.logo,
      nav: leagueNavForName(parent, lead.country),
    });
  }
  return out;
}

// seasons older than FotMob serves
//
// FotMob answers `season=` back to 2010/11 and returns the *current* season for
// anything older, so a 2004/05 request has to be recognised and sent elsewhere.
// ESPN's standings endpoint takes a season year and reaches back to 2002 —
// measured 2026-08-29 across eng.1: 2002 through 2009 all answer with a full
// twenty-team table, 2001 and earlier answer with nothing.
//
// What comes back is a table and only a table: no fixtures, no leaderboards, no
// bracket. That is worth having — a season page that shows how the league
// finished is the thing people go looking for — as long as the screen says that
// is all it is, which `tableOnly` is for.

const ESPN_STANDINGS = ESPN_V2_BASE;
const ESPN_FLOOR = 2002;
const FMB_FLOOR = 2010;

/** "2005/2006" → 2005; "2024" → 2024; anything unparseable → 0. */
export const seasonYear = (season: string): number => {
  const m = String(season || '').match(/(\d{4})/);
  return m ? Number(m[1]) : 0;
};

// FotMob and ESPN name the same competition differently often enough that this
// is a scored match rather than a lookup, and it is gated: sending the Premier
// League's seasons to the wrong slug would be a page of the wrong league's
// history.
const espnSlugFor = (name: string, country: string): string => {
  let best = 0, slug = '';
  for (const meta of ESPN_LEAGUE_BY_SLUG.values()) {
    let score = matchScore(normTeam(name), normTeam(meta.name));
    if (!score) continue;
    if (country && meta.country && normTeam(meta.country) === normTeam(country)) score += 100;
    if (score > best) { best = score; slug = meta.slug; }
  }
  return best >= 50 ? slug : '';
};

async function espnSeason(view: LeagueView, season: string): Promise<LeagueView | null> {
  const year = seasonYear(season);
  const slug = espnSlugFor(view.name, view.country);
  if (!slug || year < ESPN_FLOOR) return null;
  let d: any;
  try {
    const res = await fetch(`${ESPN_STANDINGS}/${slug}/standings?season=${year}`);
    if (!res.ok) return null;
    d = await res.json();
  } catch {
    return null;
  }
  // ESPN answers an out-of-range season with the current one rather than an
  // error, exactly as FotMob does.
  if (Number(d?.season?.year) !== year) return null;

  // A league is one table; a competition played in groups is several, each a
  // child with its own name.
  const groups: LeagueGroup[] = (d?.children || [])
    .map((c: any): LeagueGroup => ({
      name: fixText(String(c?.name || '')),
      rows: espnRows(c?.standings?.entries),
    }))
    .filter((g: LeagueGroup) => g.rows.length);
  const flat = espnRows(d?.standings?.entries);
  const single = groups.length === 1 ? groups[0].rows : flat;

  if (!single.length && !groups.length) return null;
  return {
    ...view,
    season,
    current: false,
    tableOnly: true,
    champion: view.winners.find((w) => w.season === season) || null,
    table: groups.length > 1 ? [] : single,
    groups: groups.length > 1 ? groups : [],
    results: [],
    fixtures: [],
    bracket: [],
    leaders: [],
  };
}

/**
 * A whole competition page built straight from ESPN, for when FotMob's own
 * directory cannot place it by name at all.
 *
 * The same trade data/team.ts makes for a club it cannot find: ESPN's
 * catalogue is a fraction of FotMob's size (data/espnLeagues.ts lists what it
 * covers) but it is a second, independently-built index, and this app already
 * trusts it for the Home list's own league badges. Unlike espnSeason() below,
 * this needs no FotMob view to extend — it is the whole page, table only, at
 * whatever season ESPN is currently showing. Worth having because the
 * alternative is a competition page that says a real division does not
 * exist, when what actually happened is that one search index's spelling of
 * it did not match.
 */
async function espnColdLeague(name: string, country: string): Promise<LeagueView | null> {
  const slug = espnSlugFor(name, country);
  if (!slug) return null;
  const meta = ESPN_LEAGUE_BY_SLUG.get(slug);
  let d: any;
  // The badge is only on the scoreboard feed; without it the page has a monogram.
  const badge = fetch(`${ESPN_SITE_BASE}/${slug}/scoreboard?limit=1`)
    .then((r) => r.json()).then((b) => String(b?.leagues?.[0]?.logos?.[0]?.href || '')).catch(() => '');
  try {
    const res = await fetch(`${ESPN_STANDINGS}/${slug}/standings`);
    if (!res.ok) return null;
    d = await res.json();
  } catch {
    return null;
  }
  const groups: LeagueGroup[] = (d?.children || [])
    .map((c: any): LeagueGroup => ({
      name: fixText(String(c?.name || '')),
      rows: espnRows(c?.standings?.entries),
    }))
    .filter((g: LeagueGroup) => g.rows.length);
  const flat = espnRows(d?.standings?.entries);
  const single = groups.length === 1 ? groups[0].rows : flat;
  if (!single.length && !groups.length) return null;

  const nm = meta?.name || fixText(String(name || ''));
  return {
    id: '',
    name: nm,
    country: meta?.country || country,
    logo: await badge,
    color: colorFor(nm),
    mono: mono(nm),
    // "2026/27" for a winter league, "2026" for a calendar-year one.
    season: (/^\d{4}-\d{2}\b/.exec(String(d?.season?.displayName || ''))?.[0] || String(d?.season?.year || '')).replace('-', '/'),
    seasons: [],
    current: true,
    openable: [],
    tableOnly: true,
    summaryOnly: false,
    champion: null,
    table: groups.length > 1 ? [] : single,
    groups: groups.length > 1 ? groups : [],
    bracket: [],
    results: [],
    fixtures: [],
    leaders: [],
    winners: [],
  };
}

/**
 * A competition neither FotMob nor ESPN indexes — the cups of Italy's lower
 * tiers, Switzerland's 1. Liga groups, most regional and amateur competitions —
 * from its Flashscore page: the whole season's results and fixtures by round
 * ("1/32-finals", "Round 7"), and its table when it is played as a league.
 */
async function fsLeagueView(path: string): Promise<LeagueView | null> {
  const c = await fsCompetition(path).catch(() => null);
  if (!c) return null;
  // Clubs open their own Flashscore pages: the path rides on every fixture.
  const paths = new Map<string, string>();
  for (const r of [...c.results, ...c.fixtures]) {
    if (r.homePath) paths.set(normTeam(r.homeName), r.homePath);
    if (r.awayPath) paths.set(normTeam(r.awayName), r.awayPath);
  }
  const clubNav = (name: string): Nav => {
    const p = paths.get(normTeam(name));
    return p ? ({ type: 'team', id: `fst:${p}` } as Nav) : teamNavForName(name, 'senior', c.country);
  };
  const toMatch = (r: FsPageRow): LeagueMatch => {
    const played = !r.live && /^(FT|PEN|AET)/i.test(String(r.timeLabel || ''));
    const started = played || !!r.live;
    return {
      id: String(r.eventId || (r.nav as any)?.id || ''),
      round: r.round,
      home: r.homeName, away: r.awayName, homeId: '', awayId: '',
      homeLogo: (r.homeLogo as any)?.uri || '', awayLogo: (r.awayLogo as any)?.uri || '',
      homeScore: started && r.homeScore !== '–' ? String(r.homeScore) : '',
      awayScore: started && r.awayScore !== '–' ? String(r.awayScore) : '',
      label: started ? String(r.timeLabel || '') : hhmm(String(r.kickoff || '')) || String(r.timeLabel || ''),
      live: !!r.live, played, date: dayText(String(r.kickoff || '')), at: Date.parse(String(r.kickoff || '')) || 0,
      nav: r.nav as Nav,
    };
  };
  const results = c.results.map(toMatch).sort((a, b) => b.at - a.at);
  const fixtures = c.fixtures.map(toMatch).sort((a, b) => a.at - b.at);
  const rowsOf = (g: FsStandingsGroup): TableRowVM[] => g.rows.map((r) => ({
    pos: r.pos, name: r.name, color: colorFor(r.name), played: r.played, w: r.w, l: r.l,
    gd: `${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}`, pts: r.pts,
    zone: r.zone?.color || 'transparent', zoneLabel: r.zone?.label || undefined,
    form: [], highlight: false, nav: clubNav(r.name),
    logo: ([...c.results, ...c.fixtures].find((m) => normTeam(m.homeName) === normTeam(r.name))?.homeLogo as any)?.uri
      || ([...c.results, ...c.fixtures].find((m) => normTeam(m.awayName) === normTeam(r.name))?.awayLogo as any)?.uri
      || undefined,
  }));
  const groups = c.standings.length > 1 ? c.standings.map((g) => ({ name: g.name, rows: rowsOf(g) })) : [];
  const table = c.standings.length === 1 ? rowsOf(c.standings[0]) : [];
  const bracket = fsBracket([...c.results, ...c.fixtures], clubNav);
  return {
    id: '',
    name: c.name,
    country: c.country,
    logo: leagueBadge(c.name, c.country, c.logo),
    color: colorFor(c.name),
    mono: mono(c.name),
    season: fsSeasonOf([...c.results, ...c.fixtures]),
    seasons: [],
    current: true,
    openable: [],
    tableOnly: false,
    summaryOnly: false,
    champion: null,
    table,
    groups,
    bracket,
    results,
    fixtures,
    leaders: [],
    winners: [],
  };
}

// A knockout round as Flashscore names it, and how many ties it has when full —
// which is what orders the bracket's columns. "1/32-finals" is the round of 64.
const KO_SIZE: [RegExp, number][] = [
  [/\b1\/(\d+)/, 0],
  [/round of (\d+)/i, -1],
  [/quarter/i, 4], [/semi/i, 2], [/^(the )?final$|^finals?$/i, 1], [/\bfinal\b/i, 1],
];
function koSize(round: string): number {
  for (const [re, n] of KO_SIZE) {
    const m = re.exec(round);
    if (!m) continue;
    if (n === 0) return Number(m[1]);
    if (n === -1) return Number(m[1]) / 2;
    return n;
  }
  return 0;
}

/**
 * The play-offs, from a Flashscore competition's own fixtures: every knockout
 * round as a column of ties, widest first, a two-legged tie as one tie with both
 * legs. Built from the results rather than from a draw feed, so it is exactly
 * what has been played and scheduled — the same picture the Coppa Italia page
 * draws from FotMob's bracket.
 */
function fsBracket(rows: FsPageRow[], clubNav: (name: string) => Nav): BracketRound[] {
  const rounds = new Map<string, FsPageRow[]>();
  for (const r of rows) {
    if (!r.round || !koSize(r.round)) continue;
    const list = rounds.get(r.round) || [];
    list.push(r);
    rounds.set(r.round, list);
  }
  const out: BracketRound[] = [];
  // Qualifying rounds come before the competition proper, whatever their size.
  const order = (stage: string) => koSize(stage) + (/qualif/i.test(stage) ? 10_000 : 0);
  for (const [stage, list] of [...rounds.entries()].sort((a, b) => order(b[0]) - order(a[0]))) {
    const ties = new Map<string, FsPageRow[]>();
    for (const r of list) {
      const key = [r.homeId || r.homeName, r.awayId || r.awayName].sort().join('|');
      const legs = ties.get(key) || [];
      legs.push(r);
      ties.set(key, legs);
    }
    const built: BracketTie[] = [];
    for (const legs of ties.values()) {
      legs.sort((a, b) => (Date.parse(a.kickoff) || 0) - (Date.parse(b.kickoff) || 0));
      const first = legs[0];
      const homeName = first.homeName, awayName = first.awayName;
      const homeId = first.homeId || homeName, awayId = first.awayId || awayName;
      let h = 0, a = 0, played = 0;
      for (const l of legs) {
        const hs = Number(l.homeScore), as = Number(l.awayScore);
        if (!isFinite(hs) || !isFinite(as) || l.live || !/^(FT|PEN|AET)/i.test(String(l.timeLabel || ''))) continue;
        played++;
        if ((l.homeId || l.homeName) === homeId) { h += hs; a += as; } else { h += as; a += hs; }
      }
      const last = legs[legs.length - 1];
      let winnerId = '', note = '';
      if (played === legs.length && played) {
        if (h !== a) winnerId = h > a ? homeId : awayId;
        else if (last.homeShootout && last.awayShootout) {
          const lh = Number(last.homeShootout), la = Number(last.awayShootout);
          const lastHome = (last.homeId || last.homeName) === homeId;
          winnerId = (lh > la) === lastHome ? homeId : awayId;
          note = `${Math.max(lh, la)}–${Math.min(lh, la)} on penalties`;
        }
      }
      const logoOf = (name: string) => {
        const r = legs.find((l) => l.homeName === name) ? (legs.find((l) => l.homeName === name)!.homeLogo as any) : (legs.find((l) => l.awayName === name)?.awayLogo as any);
        return r?.uri || '';
      };
      built.push({
        home: homeName, away: awayName, homeId, awayId,
        homeScore: played ? String(h) : '', awayScore: played ? String(a) : '',
        winnerId, note,
        legs: legs.map((l) => ({
          id: String(l.eventId || ''),
          score: l.homeScore !== '–' ? `${l.homeScore}-${l.awayScore}` : '',
          date: dayText(String(l.kickoff || '')),
          nav: l.nav as Nav,
        })),
        homeLogo: logoOf(homeName), awayLogo: logoOf(awayName),
        homeNav: clubNav(homeName), awayNav: clubNav(awayName),
      });
    }
    const stageName = stage.charAt(0).toUpperCase() + stage.slice(1);
    out.push({ stage: stageName, ties: built });
  }
  return out;
}

/**
 * The Flashscore page for a competition known only by name: the section on the
 * Home list that carries it, or else Flashscore's own search — same name, same
 * country, or nothing. Never a near miss.
 */
// What the feeds call a competition, where Flashscore calls it something else.
const FS_NAMES: Record<string, string> = {
  'carabao cup': 'EFL Cup', 'league cup': 'EFL Cup', 'primeira liga': 'Liga Portugal', 'major league soccer': 'MLS',
  'la liga': 'LaLiga', 'fifa world cup': 'World Championship', 'world cup': 'World Championship',
  'european championship': 'Euro', 'uefa european championship': 'Euro', 'conference league': 'Conference League',
};
const fsPaths = new Map<string, string>();

/** A competition's Flashscore page, by name and country; '' when there is none. */
async function fsLeaguePath(name: string, country: string): Promise<string> {
  const memo = `${normTeam(name)}|${normTeam(country)}`;
  const had = fsPaths.get(memo);
  if (had !== undefined) return had;
  // "UEFA Champions League", "Spanish LaLiga": the organiser or the country in
  // front is the feed's, not part of what the competition is called.
  const bare = name.replace(/^(uefa|fifa|conmebol|concacaf|caf|afc)\s+/i, '')
    .replace(/^(\S+)\s+(?=\S)/, (all, w: string) => (COUNTRY_WORDS[normTeam(w)] ? '' : all));
  const names = [name, FS_NAMES[normTeam(name)], bare, FS_NAMES[normTeam(bare)]]
    .filter((x, i, xs): x is string => !!x && xs.indexOf(x) === i);
  const want = new Set(names.map(normTeam));
  const wantCountry = normTeam(country);
  const sameCountryName = (c: string) => !wantCountry || !c || normTeam(c) === wantCountry;
  const keep = (path: string) => { fsPaths.set(memo, path); return path; };
  for (const q of names) {
    const hits = await fsSearch(q, 'tournament');
    const hit = hits.find((h) => want.has(normTeam(h.name)) && sameCountryName(h.country));
    if (hit) return keep(hit.path);
  }
  for (const off of [0, -1, 1, -2, 2]) {
    const d = new Date(); d.setDate(d.getDate() + off);
    const secs = await fsDaySections(d, 10 * 60_000).catch(() => []);
    const hit = secs.find((s) => want.has(normTeam(s.name)) && sameCountryName(s.country) && String((s.nav as any)?.id || '').startsWith('fsl:'));
    if (hit) return keep(String((hit.nav as any).id).slice(4));
  }
  return '';
}

/** Top scorers and assists for a season, from ESPN, with Flashscore's faces. */
async function espnLeaders(slug: string, season = ''): Promise<LeagueLeader[]> {
  if (!slug) return [];
  const year = seasonYear(season);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const ask = async (q: string) => {
      const res = await fetch(`${ESPN_SITE_BASE}/${slug}/statistics${q}`, { signal: ctrl.signal });
      return res.ok ? res.json() : null;
    };
    const [d, today] = await Promise.all([ask(year ? `?season=${year}` : ''), year ? ask('') : null]);
    if (!d) return [];
    // The response names the current season whichever one it holds, so a season it
    // does not have is told by its scorers being today's.
    const top = (x: any) => JSON.stringify((x?.stats?.[0]?.leaders || []).slice(0, 5).map((p: any) => [p?.athlete?.id, p?.value]));
    if (year && (!today || top(d) === top(today))) return [];
    const TITLES: Record<string, string> = { goalsLeaders: 'Top scorers', assistsLeaders: 'Assists' };
    const boards: LeagueLeader[] = [];
    for (const s of d?.stats || []) {
      const title = TITLES[String(s?.name || '')];
      if (!title) continue;
      const players = (s?.leaders || []).slice(0, 5).map((x: any) => {
        const name = fixText(String(x?.athlete?.displayName || ''));
        const team = fixText(String(x?.athlete?.team?.displayName || ''));
        return {
          name, team, teamId: '', value: String(x?.value ?? ''), photo: '',
          nav: { type: 'player', name, full: name, teamId: team, pid: x?.athlete?.id ? `espn:${x.athlete.id}` : '' } as Nav,
        };
      }).filter((p: { name: string; value: string }) => p.name && Number(p.value) > 0);
      if (players.length) boards.push({ title, players });
    }
    const byClub = new Map<string, Set<string>>();
    for (const p of boards.flatMap((b) => b.players)) byClub.set(p.team, (byClub.get(p.team) || new Set()).add(p.name));
    const faces = new Map<string, string>();
    await Promise.all([...byClub].map(async ([club, names]) => {
      const found = await fsPlayersByName([...names], club, 2500).catch(() => null);
      found?.forEach((v, k) => faces.set(`${k}|${club}`, v.photo));
      // Last year's scorer may be at another club by now.
      const gone = year ? [...names].filter((n) => !faces.get(`${n}|${club}`)) : [];
      if (gone.length) await Promise.race([
        fsPastPlayers(gone, club, (n, photo) => faces.set(`${n}|${club}`, photo)),
        new Promise((r) => setTimeout(r, 3500)),
      ]);
    }));
    for (const p of boards.flatMap((b) => b.players)) {
      p.photo = faces.get(`${p.name}|${p.team}`) || '';
      if (p.photo) p.nav = { ...(p.nav as any), photo: p.photo } as Nav;
    }
    return boards;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** FotMob's ids for the competitions people open most, to know them by name. */
const FMB_NAMES: Record<string, [string, string]> = {
  47: ['Premier League', 'England'], 48: ['Championship', 'England'], 132: ['FA Cup', 'England'], 133: ['EFL Cup', 'England'],
  87: ['LaLiga', 'Spain'], 138: ['Copa del Rey', 'Spain'], 54: ['Bundesliga', 'Germany'], 209: ['DFB Pokal', 'Germany'],
  55: ['Serie A', 'Italy'], 141: ['Coppa Italia', 'Italy'], 53: ['Ligue 1', 'France'], 57: ['Eredivisie', 'Netherlands'],
  61: ['Liga Portugal', 'Portugal'], 130: ['MLS', 'USA'], 268: ['Serie A', 'Brazil'],
  42: ['Champions League', 'Europe'], 73: ['Europa League', 'Europe'], 10216: ['Conference League', 'Europe'],
};

/**
 * The competition page without FotMob: Flashscore's season — table, results,
 * fixtures, bracket, every past season and who won it — with ESPN's scorers.
 * ESPN's table alone is the floor under it.
 */
async function backupLeague(name: string, country: string, season = ''): Promise<LeagueView | null> {
  const slug = espnSlugFor(name, country);
  const meta = slug ? ESPN_LEAGUE_BY_SLUG.get(slug) : undefined;
  const path = await fsLeaguePath(name, country || meta?.country || '').catch(() => '');
  const seasonsP: Promise<FsSeason[]> = path ? fsArchive(path).catch(() => []) : Promise.resolve([]);

  const dress = (v: LeagueView, seasons: FsSeason[]): LeagueView => {
    const winners = seasons.filter((s) => s.winner).map((s): LeagueWinner => ({
      season: s.season, winner: s.winner, winnerId: '', runnerUp: '', runnerUpId: '', winnerLogo: s.winnerLogo,
      winnerNav: s.winnerPath ? ({ type: 'team', id: `fst:${s.winnerPath}` } as Nav) : undefined,
    }));
    const all = seasons.map((s) => s.season);
    return { ...v, winners, seasons: all, openable: all, champion: winners.find((w) => w.season === v.season) || null };
  };

  if (season) {
    const seasons = await seasonsP;
    const at = seasons.findIndex((s) => s.season === season);
    if (at === 0) return backupLeague(name, country);
    const row = seasons[at];
    const [v, leaders] = await Promise.all([
      row ? fsLeagueView(row.path) : null,
      seasonYear(season) >= ESPN_FLOOR ? espnLeaders(slug, season) : [],
    ]);
    if (v && (v.table.length || v.groups.length || v.results.length)) {
      return dress({ ...v, season, current: false, fixtures: [], leaders }, seasons);
    }
    const now = await loadBackup(name, country);
    if (!now) return null;
    return (await espnSeason(now, season)) || (await wikiSeason(now, season)) || summarySeason(now, season);
  }

  const [v, leaders, seasons] = await Promise.all([
    path ? fsLeagueView(path) : null, espnLeaders(slug), seasonsP,
  ]);
  if (v) {
    // Before a ball is kicked ESPN still holds last season's scorers.
    const begun = v.results.length > 0 || [...v.table, ...v.groups.flatMap((g) => g.rows)].some((r) => r.played > 0);
    const out = dress({ ...v, leaders: begun ? leaders : [] }, seasons);
    if (seasons[0]) out.season = seasons[0].season;
    if (out.table.length || out.groups.length) return out;
    // Flashscore's page came without its table: ESPN's.
    const e = await espnColdLeague(name, country);
    return e ? { ...out, table: e.table, groups: e.groups } : out;
  }
  const e = await espnColdLeague(name, country);
  return e ? { ...e, leaders, tableOnly: !leaders.length } : null;
}

/** backupLeague, kept for as long as FotMob is worth not asking again. */
const backups = new Map<string, { at: number; p: Promise<LeagueView | null> }>();
function loadBackup(name: string, country: string, season = ''): Promise<LeagueView | null> {
  const key = `${normTeam(name)}|${normTeam(country)}|${season}`;
  const hit = backups.get(key);
  if (hit && Date.now() - hit.at < VIEW_MS) return hit.p;
  const p = backupLeague(name, country, season);
  backups.set(key, { at: Date.now(), p });
  p.then((v) => { if (!v) backups.delete(key); }, () => backups.delete(key));
  return p;
}

/**
 * A season older than the feeds: Wikipedia has its final table.
 *
 * This is what makes every season openable rather than the last twenty-four.
 * The table is the one that was published at the time, points included — two
 * for a win where that is what a win was worth — which is the thing a table
 * computed from results cannot get right.
 */
async function wikiSeason(view: LeagueView, season: string): Promise<LeagueView | null> {
  const size = view.table.length || view.groups[0]?.rows.length || 0;
  const found = await wikiSeasonTable(view.name, season, size);
  if (!found) return null;
  // Guarded against the wrong article: the champion of that season is known
  // from the roll, so the standings have to contain them. A group stage is
  // checked across all of its groups.
  const champion = view.winners.find((w) => w.season === season);
  const expect = [champion?.winner || ''].filter(Boolean);
  const everyRow = found.groups.length ? found.groups.flatMap((g) => g.rows) : found.table;
  if (!tableLooksRight(everyRow, expect)) return null;
  return {
    ...view,
    season,
    current: false,
    tableOnly: true,
    summaryOnly: false,
    champion: champion || null,
    table: found.table,
    groups: found.groups,
    results: [],
    fixtures: [],
    bracket: [],
    leaders: [],
  };
}

/** A season with no table anywhere: what it holds is who won it. */
function summarySeason(view: LeagueView, season: string): LeagueView | null {
  const champion = view.winners.find((w) => w.season === season);
  if (!champion) return null;
  return {
    ...view,
    season,
    current: false,
    tableOnly: false,
    summaryOnly: true,
    champion,
    table: [],
    groups: [],
    results: [],
    fixtures: [],
    bracket: [],
    leaders: [],
  };
}

function espnRows(entries: any): TableRowVM[] {
  const rows: any[] = Array.isArray(entries) ? entries : [];
  const val = (e: any, name: string): number => {
    const s = (e?.stats || []).find((x: any) => x?.name === name);
    return Number(s?.value) || 0;
  };
  return rows.map((e: any, i: number): TableRowVM => {
    const gd = val(e, 'pointDifferential');
    const name = fixText(String(e?.team?.displayName || ''));
    return {
      pos: val(e, 'rank') || i + 1,
      name,
      short: fixText(String(e?.team?.shortDisplayName || '')),
      color: colorFor(name),
      played: val(e, 'gamesPlayed'),
      w: val(e, 'wins'),
      l: val(e, 'losses'),
      gd: (gd > 0 ? '+' : '') + gd,
      pts: val(e, 'points'),
      zone: e?.note?.color ? '#' + String(e.note.color).replace(/^#+/, '') : 'transparent',
      zoneLabel: fixText(String(e?.note?.description || '')),
      form: [],
      highlight: false,
      // ESPN's club ids are its own and the club page is keyed on FotMob's, so
      // these rows resolve by name (see navFor in components/StandingsTable).
      nav: { type: 'none' } as Nav,
      logo: e?.team?.logos?.[0]?.href || '',
    };
  });
}

/**
 * Which of a competition's seasons a date belongs to.
 *
 * Seasons are spelled two ways and the competition decides which: "2021/2022"
 * for a European winter season, "2024" for the Scandinavian, Brazilian and MLS
 * calendars. Rather than guess from the country, both spellings are built from
 * the date and matched against the list the competition actually publishes.
 *
 * A match in August belongs to the season starting that year; one in May to the
 * season that started the year before.
 */
export function seasonForDate(date: Date, seasons: string[]): string {
  if (!date || isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const startYear = date.getMonth() >= 6 ? y : y - 1;
  const candidates = [`${startYear}/${startYear + 1}`, String(y), String(startYear)];
  for (const c of candidates) if (seasons.includes(c)) return c;
  return '';
}

/** The tie a fixture belongs to in this season's bracket, if it is in one. */
export function tieForMatch(view: LeagueView, home: string, away: string, matchId = ''): { round: number; tie: BracketTie } | null {
  const a = normTeam(home), b = normTeam(away);
  for (let r = 0; r < view.bracket.length; r++) {
    for (const tie of view.bracket[r].ties) {
      // By id where the ids are the same provider's, by the two clubs otherwise
      // — a match reaches this screen from any of four feeds.
      if (matchId && tie.legs.some((l) => l.id === matchId)) return { round: r, tie };
      const h = normTeam(tie.home), w = normTeam(tie.away);
      if ((h === a && w === b) || (h === b && w === a)) return { round: r, tie };
    }
  }
  return null;
}

// loading

// A season being played goes stale: its table and fixtures were kept for as long
// as the app stayed open, which on a phone is days.
const viewAt = new Map<string, number>();
const kept = new Map<string, LeagueView>();
const views = {
  get(key: string): LeagueView | undefined {
    const v = kept.get(key);
    if (v && v.current && Date.now() - (viewAt.get(key) || 0) > VIEW_MS) { kept.delete(key); return undefined; }
    return v;
  },
  set(key: string, v: LeagueView) { kept.set(key, v); viewAt.set(key, Date.now()); },
};

export const cachedLeague = (navId: string, season = ''): LeagueView | undefined =>
  views.get(season ? `${navId}@${season}` : navId);

/**
 * The competition behind a nav id, or null when FotMob does not carry it.
 *
 * `season` asks for a past one — "2024/2025", as `allAvailableSeasons` spells
 * them. The response is the whole competition as it was that year: the final
 * table, all 380 matches, and that season's leaderboards (Mbappé top-scoring
 * 2024/25 rather than whoever leads today). Cached per season, so flicking
 * through the picker costs one request each and nothing after that.
 */
/**
 * One division's view, plus its sibling divisions' matches and group tables.
 *
 * A tiered competition is several leagues to FotMob and one section to everybody
 * else, so a page built from the leader alone was short by every other division:
 * the Nations League showed 48 fixtures of the ~144 it has. The siblings are
 * fetched in parallel and a failure is silent — a division that does not answer
 * costs its own matches and nothing else.
 */
async function withSiblings(view: LeagueView, siblings: string[]): Promise<LeagueView> {
  const others = await Promise.all(siblings.map(async (sid) => {
    try { return buildLeague(sid, await get<any>(`/leagues?id=${encodeURIComponent(sid)}`)); } catch { return null; }
  }));
  const extra = others.filter(Boolean) as LeagueView[];
  if (!extra.length) return view;

  // What distinguishes each division: whatever the division names do not share.
  // "UEFA Nations League A/B/C" all reduce to "A", "B", "C". Computed once and
  // used for both the match tags and the group labels.
  const all = [view, ...extra];
  const words = (v: LeagueView) => v.name.split(/\s+/).filter(Boolean);
  const shared = (() => {
    const first = words(all[0]);
    let n = 0;
    while (n < first.length && all.every((v) => words(v)[n] === first[n])) n++;
    // Never the whole name: two divisions spelled identically have nothing to
    // tell them apart, and an empty label is worse than a repeated one.
    return n >= first.length ? 0 : n;
  })();
  // What the division is called on screen.
  //
  // The distinguishing part on its own is a bare letter — "A" — which says
  // nothing as a heading. The word in front of it in the competition's own name
  // is what makes it read: "UEFA Nations League" + "A" becomes "League A". Only
  // for a marker short enough to be meaningless alone; a division already named
  // in words ("Qualification") is left as it is.
  const parentWords = shared ? words(view).slice(0, shared) : [];
  const lastShared = parentWords.length ? parentWords[parentWords.length - 1] : '';
  const label = (v: LeagueView) => {
    const tail = shared ? words(v).slice(shared).join(' ') : v.name;
    if (!tail) return v.name;
    return tail.length <= 2 && lastShared ? `${lastShared} ${tail}` : tail;
  };

  // Keyed on the match id, so a fixture two divisions both list appears once.
  // They should not, but a provider repeating itself must not double a row.
  const merge = (lists: LeagueMatch[][]) => {
    const seen = new Set<string>();
    const out: LeagueMatch[] = [];
    for (const list of lists) {
      for (const m of list) {
        const k = String(m.id || `${m.at}|${m.home}|${m.away}`);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(m);
      }
    }
    return out;
  };

  const tag = (v: LeagueView, rows: LeagueMatch[]) =>
    rows.map((m) => ({ ...m, division: label(v) }));
  const results = merge(all.map((v) => tag(v, v.results))).sort((a, b) => b.at - a.at);
  const fixtures = merge(all.map((v) => tag(v, v.fixtures))).sort((a, b) => a.at - b.at);

  // Every division names its groups the same way — the Nations League calls them
  // "Grp. 1" to "Grp. 4" in A, in B and in C alike — so twelve merged groups
  // carry four names between them. The division is kept as its own field rather
  // than folded into the name, so the screen can label them while showing all
  // and drop the label once one division has been picked.
  const groupsOfView = (v: LeagueView): LeagueGroup[] => {
    const tag = label(v);
    const own: LeagueGroup[] = v.groups.length
      ? v.groups
      : (v.table.length ? [{ name: v.name, rows: v.table }] : []);
    return own.map((g) => ({ ...g, division: tag }));
  };
  const groups = all.flatMap(groupsOfView);

  // Every division's boards, each tagged with its division and kept in division
  // order, so the Stats tab reads as three sets of leaders rather than one
  // arbitrary set. Not concatenated blindly: a board with no division tag would
  // be indistinguishable from the others once they share a title.
  const leaders = all.flatMap((v) => v.leaders.map((b) => ({ ...b, division: label(v) })));

  // The header named one division ("UEFA Nations League A") on a page that is now
  // all of them. The shared part of the division names is the competition's own
  // name, so that is what it is called; `mono` is derived from the name and has
  // to follow it.
  const parent = shared ? words(view).slice(0, shared).join(' ') : view.name;
  return {
    ...view,
    name: parent,
    mono: mono(parent),
    results,
    fixtures,
    groups,
    leaders,
    divisions: all.map(label).filter(Boolean),
  };
}

export async function loadLeague(navId: string, season = ''): Promise<LeagueView | null> {
  const bare = String(navId || '').split('#')[0];
  const memo = season ? `${bare}@${season}` : bare;
  const had = views.get(memo);
  if (had) return had;

  // "name:UEFA Nations League@Europe#League B" — the part after the `#` says which
  // division the page should open on and is the screen's business, not the
  // loader's: the view is built with every division either way, so all four
  // sections on the Home list share one cached view instead of fetching it four
  // times over.
  const raw = String(navId || '').split('#')[0];
  const [kind, ...rest] = raw.split(':');
  const value = rest.join(':');
  let id = '';
  let named = '';
  let country = '';
  // The other divisions of the same competition, when it has any. Only a name
  // can produce them: an `fmb:` nav already names one division and is taken at
  // its word.
  let siblings: string[] = [];
  if (kind === 'fsl' && value) {
    const v = await fsLeagueView(value);
    if (v) views.set(bare, v);
    return v;
  }
  if (kind === 'fmb' && value) id = value;
  else if (kind === 'name' && value) {
    // "name:Premier League@ENG" — the country is part of the identity.
    const at = value.lastIndexOf('@');
    named = at > 0 ? value.slice(0, at) : value;
    country = at > 0 ? value.slice(at + 1) : '';
    const ids = await leagueIdsForName(named, country);
    id = ids[0] || '';
    siblings = ids.slice(1);
  } else if (/^\d+$/.test(raw)) id = raw;
  else if (raw) {
    named = raw;
    const ids = await leagueIdsForName(raw);
    id = ids[0] || '';
    siblings = ids.slice(1);
  }

  // FotMob's own directory could not place this competition by name at all —
  // the same situation data/team.ts handles for a club, and the same fix:
  // ESPN's independently-built (much smaller) catalogue, tried before giving
  // up. Table only, current season only, but a real page beats one that says
  // a competition FotMob's search happened to miss does not exist.
  if (!id) {
    if (!named) return null;
    const fallback = await loadBackup(named, country, season);
    if (!fallback) return null;
    views.set(memo, fallback);
    return fallback;
  }

  const older = !!season && seasonYear(season) < FMB_FLOOR;
  let d: any;
  try {
    d = await get<any>(`/leagues?id=${encodeURIComponent(id)}${season && !older ? `&season=${encodeURIComponent(season)}` : ''}`);
  } catch (e) {
    const known = named ? [named, country] : FMB_NAMES[id];
    const fallback = known ? await loadBackup(known[0], known[1], season) : null;
    if (!fallback) throw e;
    views.set(memo, fallback);
    return fallback;
  }
  let view = buildLeague(id, d);
  if (!view) {
    // The directory named an id but its own record for it came back empty or
    // unparseable — rare, but the same ESPN fallback covers it rather than
    // dead-ending on a competition the search index clearly does recognise.
    if (!named) return null;
    const fallback = await loadBackup(named, country, season);
    if (!fallback) return null;
    views.set(memo, fallback);
    return fallback;
  }
  // Older than FotMob serves: ESPN's standings carry it, table only. Older than
  // ESPN carries: the roll of champions is the record.
  if (older) {
    // ESPN reaches 2002/03; Wikipedia reaches as far back as the competition
    // does; the roll of champions is the floor under both.
    const fallback =
      (await espnSeason(view, season)) ||
      (await wikiSeason(view, season)) ||
      summarySeason(view, season);
    if (!fallback) return null;
    view = fallback;
  } else if (season && view.season !== season) {
    // FotMob answers an unavailable season with the current one rather than an
    // error, and caching that would put this year's table behind an old label.
    return null;
  } else if (siblings.length) {
    // The competition's other divisions, folded in: fixtures, results, group
    // tables and leaderboards, each of the latter two labelled with the division
    // it belongs to. The bracket and the roll of champions are still left to the
    // division that owns them — those are single facts about one competition,
    // not per-division lists, and stacking them would say what no source said.
    view = await withSiblings(view, siblings);
  }
  // This season's play-offs not drawn yet: last season's rounds give the format.
  if (!older && view.current && !view.bracket.length) {
    const prevSeason = view.seasons.find((x) => x !== view!.season);
    if (prevSeason) {
      try {
        const prev = await get<any>(`/leagues?id=${encodeURIComponent(id)}&season=${encodeURIComponent(prevSeason)}`);
        const fmt = bracketOf(prev?.playoff).map((r) => ({ stage: r.stage, ties: r.ties.length }));
        if (fmt.length) view.bracketFormat = fmt;
      } catch {
        // No format to show; the page reads as it did.
      }
    }
  }
  view.openable = openableSeasons(view, view.seasons, view.winners);
  views.set(memo, view);
  views.set(season ? `fmb:${id}@${season}` : `fmb:${id}`, view);
  return view;
}

function buildLeague(id: string, d: any): LeagueView | null {
  const details = d?.details || {};
  const name = fixText(String(details.name || ''));
  if (!name) return null;

  const matches = (d?.fixtures?.allMatches || []).map(matchOf).filter(Boolean) as LeagueMatch[];
  const played = matches.filter((m) => m.played).sort((a, b) => b.at - a.at);
  const upcoming = matches.filter((m) => !m.played).sort((a, b) => a.at - b.at);

  return {
    id,
    name,
    country: String(details.country || ''),
    logo: fmbLeagueLogo(id),
    color: colorFor(name),
    mono: mono(name),
    season: String(details.selectedSeason || details.latestSeason || ''),
    seasons: (d?.allAvailableSeasons || []).map((x: any) => String(x)),
    current: !details.selectedSeason || String(details.selectedSeason) === String(details.latestSeason),
    tableOnly: false,
    summaryOnly: false,
    champion: null,
    openable: [],
    table: tableOf(d?.table?.[0]?.data),
    groups: groupsOf(d?.table?.[0]?.data),
    bracket: bracketOf(d?.playoff),
    results: played,
    fixtures: upcoming,
    leaders: leadersOf(d?.stats?.players),
    winners: winnersOf(d?.seasons),
  };
}

// Every season this competition can be opened at.
//
// Three grades of record, and all three are worth offering:
//
//   2010/11 onward   FotMob — table, every match, leaderboards, bracket
//   2002/03 onward   ESPN's standings — the final table
//   before that      the roll of champions — who won it, who came second
//
// The oldest grade is thin, but it is what exists: nobody publishes the 1902/03
// First Division match by match. Offering the season and saying what it holds
// beats a picker that stops in 2002 while the History tab lists winners back to
// 1888/89.
function openableSeasons(view: LeagueView, served: string[], champions: LeagueWinner[]): string[] {
  const have = new Set(served);
  const out = [...served];
  for (const w of champions) {
    if (!w.season || have.has(w.season)) continue;
    have.add(w.season);
    out.push(w.season);
  }
  return out.sort((a, b) => seasonYear(b) - seasonYear(a));
}

/**
 * The competition's one table — empty when it is played in groups.
 *
 * A group stage arrives as `composite: true` with a `tables` array instead of a
 * `table` object, which is why the old Champions League seasons had a Table tab
 * with nothing in it. Those go through groupsOf() below.
 */
function tableOf(data: any): TableRowVM[] {
  if (data?.composite) return [];
  const rows: any[] = Array.isArray(data?.table?.all)
    ? data.table.all
    : Array.isArray(data?.table)
      ? data.table
      : [];
  return rowsOf(rows, data?.legend);
}

/** Each group's table, for a competition played in them. */
/**
 * A group's name, spelled out.
 *
 * FotMob abbreviates them — "Grp. 1", "Grp. A" — which is fine in its own narrow
 * column and cryptic as a section heading. Only the abbreviation is touched; a
 * group the source named properly ("Championship Round") is left alone.
 */
const groupName = (raw: string): string => {
  const s = fixText(String(raw || '')).trim();
  if (!s) return '';
  return s.replace(/^grp\.?\s*/i, 'Group ').replace(/^gr\.?\s+/i, 'Group ');
};

function groupsOf(data: any): LeagueGroup[] {
  if (!data?.composite || !Array.isArray(data?.tables)) return [];
  return data.tables
    .map((g: any): LeagueGroup => ({
      name: groupName(String(g?.leagueName || '')),
      rows: rowsOf(
        Array.isArray(g?.table?.all) ? g.table.all : Array.isArray(g?.table) ? g.table : [],
        g?.legend
      ),
    }))
    .filter((g: LeagueGroup) => g.rows.length);
}

/**
 * A row's colour band, named.
 *
 * The table paints the top four green and the bottom three red and says nothing
 * about what either means — which is the whole content of a league table below
 * about fourth place. FotMob publishes the key alongside the rows
 * ("Champions League", "Europa League", "Relegation", and the play-off and
 * qualifying bands beneath them), so the name is carried onto each row and
 * StandingsTable builds its legend from what the table actually contains.
 */
function zoneNamer(legend: any): (pos: number, color: string) => string {
  const byIndex = new Map<number, string>();
  const byColor = new Map<string, string>();
  for (const band of Array.isArray(legend) ? legend : []) {
    const title = fixText(String(band?.title || ''));
    if (!title) continue;
    const colour = String(band?.color || '').toLowerCase();
    if (colour && !byColor.has(colour)) byColor.set(colour, title);
    for (const i of band?.indices || []) byIndex.set(Number(i), title);
  }
  // The index is exact where it is published; the colour covers the tables that
  // give a band a colour and no positions.
  return (pos, color) => byIndex.get(pos - 1) || byColor.get(String(color || '').toLowerCase()) || '';
}

function rowsOf(rows: any[], legend?: any): TableRowVM[] {
  const nameZone = zoneNamer(legend);
  return (rows || []).map((r: any, i: number): TableRowVM => {
    const gd = num(r.goalConDiff);
    return {
      pos: num(r.idx) || i + 1,
      name: fixText(String(r.name || '')),
      short: fixText(String(r.shortName || '')),
      color: colorFor(String(r.name || '')),
      played: num(r.played),
      w: num(r.wins),
      l: num(r.losses),
      gd: (gd > 0 ? '+' : '') + gd,
      pts: num(r.pts),
      zone: String(r.qualColor || '') || 'transparent',
      zoneLabel: nameZone(num(r.idx) || i + 1, String(r.qualColor || '')),
      form: [],
      highlight: false,
      nav: teamNavForId(r.id),
      logo: r.id ? fmbTeamLogo(r.id) : undefined,
    };
  });
}

function matchOf(m: any): LeagueMatch | null {
  if (!m?.id) return null;
  const st = m?.status || {};
  const finished = !!st.finished;
  const started = !!st.started;
  const at = Date.parse(String(st.utcTime || '')) || 0;
  // "3 - 0" → the two halves, so the row can colour and align them separately.
  const parts = String(st.scoreStr || '').split('-').map((x) => x.trim());
  return {
    id: String(m.id),
    round: String(m.round ?? m.roundName ?? ''),
    home: fixText(String(m?.home?.name || '')),
    away: fixText(String(m?.away?.name || '')),
    homeId: String(m?.home?.id || ''),
    awayId: String(m?.away?.id || ''),
    homeScore: started || finished ? parts[0] || '' : '',
    awayScore: started || finished ? parts[1] || '' : '',
    label: finished
      ? String(st?.reason?.short || 'FT')
      : started
        ? String(st?.liveTime?.short || 'LIVE').replace(/[^0-9A-Za-z']/g, '')
        : hhmm(String(st.utcTime || '')),
    live: started && !finished,
    played: finished,
    date: dayText(String(st.utcTime || '')),
    at,
    nav: { type: 'match', id: `fmb:${m.id}` } as Nav,
  };
}

// FotMob ships one entry per leaderboard, each with its own top three. The
// screen wants the board, not the winner alone: "top scorer" with a single name
// under it says less than the three who are actually leading it.
//
// It ships forty of them, though — "accurate long balls per 90", "possession won
// final 3rd per 90" — and a page of forty leaderboards is a page nobody reads.
// These are the ones a league table is actually read alongside, in this order.
const BOARDS: [RegExp, string][] = [
  [/^top scorer/i, 'Top scorers'],
  [/^assists$/i, 'Assists'],
  [/^goals \+ assists/i, 'Goals + assists'],
  [/rating/i, 'Player rating'],
  [/^clean sheets/i, 'Clean sheets'],
  [/^yellow cards/i, 'Yellow cards'],
  [/^red cards/i, 'Red cards'],
];

const boardName = (header: string): string => {
  for (const [re, label] of BOARDS) if (re.test(header)) return label;
  return '';
};

function leadersOf(players: any): LeagueLeader[] {
  const rows: any[] = Array.isArray(players) ? players : [];
  const out: LeagueLeader[] = [];
  for (const row of rows) {
    // FotMob names its rating after itself; on this page it is the player's.
    const title = boardName(fixText(String(row?.header || '')));
    const top: any[] = Array.isArray(row?.topThree) && row.topThree.length
      ? row.topThree
      : row?.participant ? [row.participant] : [];
    const list = top.map((p: any) => ({
      name: fixText(String(p?.name || '')),
      team: fixText(String(p?.teamName || '')),
      teamId: String(p?.teamId || ''),
      value: String(p?.stat?.value ?? p?.value ?? ''),
      photo: p?.id ? `https://images.fotmob.com/image_resources/playerimages/${p.id}.png` : '',
      nav: {
        type: 'player',
        name: fixText(String(p?.name || '')),
        teamId: fixText(String(p?.teamName || '')),
        pid: p?.id ? `fmb:${p.id}` : '',
        photo: p?.id ? `https://images.fotmob.com/image_resources/playerimages/${p.id}.png` : '',
      } as Nav,
    })).filter((p) => p.name);
    if (title && list.length && !out.some((b) => b.title === title)) out.push({ title, players: list });
  }
  // Back into the order BOARDS declares, whatever order the response used.
  const rank = (t: string) => BOARDS.findIndex(([, label]) => label === t);
  return out.sort((a, b) => rank(a.title) - rank(b.title));
}

// FotMob names the rounds by the fraction of the field left — "1/8", "1/4" —
// which is how a bracket is labelled in most of Europe and nowhere in English
// football. The English names are what the rest of this app uses.
const STAGE_NAMES: Record<string, string> = {
  '1/64': 'Round of 128',
  '1/32': 'Round of 64',
  '1/16': 'Round of 32',
  '1/8': 'Round of 16',
  '1/4': 'Quarter-finals',
  '1/2': 'Semi-finals',
  final: 'Final',
  'third place': 'Third place',
  // UEFA's knockout play-off round is named rather than numbered, and it holds
  // the same sixteen clubs the round of 16 does — so falling back to the
  // participant count gave the Europa League two rounds both called "Round of
  // 16", one of which was the play-off.
  playoff: 'Play-off round',
  'play-off': 'Play-off round',
  qualification: 'Qualifying',
  qualifying: 'Qualifying',
  preliminary: 'Preliminary round',
};

const stageName = (stage: string, count: number): string => {
  const key = String(stage || '').toLowerCase().trim();
  if (STAGE_NAMES[key]) return STAGE_NAMES[key];
  // An unnamed round is still describable by how many clubs are in it.
  if (count >= 2) return count === 2 ? 'Final' : `Round of ${count}`;
  return fixText(String(stage || 'Knockout'));
};

function bracketOf(playoff: any): BracketRound[] {
  const rounds: any[] = Array.isArray(playoff?.rounds) ? playoff.rounds : [];
  return rounds
    .map((r: any): BracketRound => ({
      stage: stageName(String(r?.stage || ''), Number(r?.participantCount) || 0),
      ties: (r?.matchups || []).map(tieOf).filter(Boolean) as BracketTie[],
    }))
    .filter((r) => r.ties.length);
}

function tieOf(m: any): BracketTie | null {
  const home = fixText(String(m?.homeTeam || ''));
  const away = fixText(String(m?.awayTeam || ''));
  if (!home && !away) return null;
  const legs = (m?.matches || [])
    .map((x: any) => ({
      id: String(x?.matchId || ''),
      // Written from the tie's home side outwards, not the leg's, so the two
      // legs of one tie read in the same direction as the aggregate above them.
      score: String(x?.status?.scoreStr || ''),
      date: dayText(String(x?.status?.utcTime || '')),
      at: Date.parse(String(x?.status?.utcTime || '')) || 0,
      nav: { type: 'match', id: `fmb:${x?.matchId}` } as Nav,
    }))
    .filter((l: any) => l.id)
    .sort((a: any, b: any) => a.at - b.at)
    .map(({ at, ...leg }: any) => leg);

  const played = m?.homeScore != null && m?.awayScore != null;
  return {
    home: home || 'TBD',
    away: away || 'TBD',
    homeId: String(m?.homeTeamId || ''),
    awayId: String(m?.awayTeamId || ''),
    homeScore: played ? String(m.homeScore) : '',
    awayScore: played ? String(m.awayScore) : '',
    winnerId: m?.winner ? String(m.winner) : '',
    legs,
  };
}

function winnersOf(seasons: any): LeagueWinner[] {
  const rows: any[] = Array.isArray(seasons) ? seasons : [];
  return rows
    .map((s: any): LeagueWinner => ({
      season: String(s?.seasonName || ''),
      winner: fixText(String(s?.winner?.name || '')),
      winnerId: String(s?.winner?.id || ''),
      runnerUp: fixText(String(s?.loser?.name || '')),
      runnerUpId: String(s?.loser?.id || ''),
    }))
    .filter((s) => s.season && s.winner);
}
