// One player, for real.
//
// The player screen used to run entirely off data/logic.ts's synthetic engine: a
// name went in and a plausible-looking age, height and season were generated from
// a hash of it. Every match screen in the app links into it — from a lineup, from
// a goal in the timeline, from a substitution — so it was the one page that
// looked real everywhere and was real nowhere.
//
// Five directories, merged, because no one of them covers football:
//
//   FotMob        /playerData?id= — season numbers, per-competition splits, the
//                 last dozen matches with ratings, the club-by-club career,
//                 honours, market value, contract, percentile traits.
//   ESPN          /athletes/{id}  — age, citizenship, height, weight, position,
//                 shirt, club, country flag. Addressed by ESPN's own athlete id,
//                 so it never has to guess which player is meant.
//   TheSportsDB   /searchplayers  — the cut-out photograph, the birth date, and
//                 /lookupformerteams, the only transfer history published here.
//   Wikipedia     via Wikidata    — a photograph and a sentence on who the player
//                 is, for everyone the three sports APIs have not indexed.
//   Transfermarkt via an unofficial community wrapper — transfer fees and market
//                 value over time, which nothing else here publishes. Asked last
//                 and never depended on; see TM_BASE in data/config.ts.
//
// Any one of them alone still draws a real page. If none knows the player the
// caller gets null and must say so — there is no synthetic profile behind this.
//
// The hard part is knowing *which* player. Where the listing provider gave an id
// the nav carries it (`fmb:961995`, `espn:291609`) and there is nothing to
// resolve; otherwise it comes down to a name and a club — see findPlayer.

import { normTeam, matchScore, searchName, localised, clubNameScore } from './bzz';
import { rowTier, teamTier, type Tier } from './tier';
import { flagForCountry, nationalFlag } from './fmb';
import { fsPlayer, fsSearchPlayer, fsYmd, type FsPlayer } from './fs';
import type { Nav } from './nav';
import { TM_BASES, USE_TRANSFERMARKT, FMB_DATA, ESPN_WEB_BASE } from './config';
import { fmbDown, fmbFetch } from './fmbgate';

const FMB = FMB_DATA;
const PHOTO = 'https://images.fotmob.com/image_resources/playerimages';
const TEAM = 'https://images.fotmob.com/image_resources/logo/teamlogo';
// TheSportsDB's public test key, which is what its own documentation hands out.
const TSDB = 'https://www.thesportsdb.com/api/v1/json/123';
// Transfermarkt's club badges, addressed by the same club id its transfer rows
// carry. Verified 2026-08-24: 200 image/png for every id tried.
const TM_CREST = 'https://tmssl.akamaized.net/images/wappen/head';

// Profiles do not change during a session; the season numbers on them barely
// change during a week. The cache is here so going back and forward between a
// lineup and a player is instant, which is the whole point of the screen.
const cache = new Map<string, any>();
const inflight = new Map<string, Promise<any>>();

// React Native's fetch has no timeout of its own: a connection the phone cannot
// complete stays pending for as long as the OS allows, which on a flaky mobile
// network is minutes. Every call below is awaited before the screen can draw, so
// one stalled host meant a spinner that never resolved and a player page that
// never appeared — the failure looked exactly like a blank screen. Four
// directories are asked here and any of them may be unreachable; none of them is
// allowed to hold the page up.
const TIMEOUT_MS = 8_000;

async function timedFetch(url: string): Promise<Response> {
  // AbortController exists in Hermes, but AbortSignal.timeout does not on every
  // RN version, so the controller is driven by a plain timer.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await (url.startsWith(FMB) ? fmbFetch : fetch)(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getFrom<T = any>(base: string, path: string): Promise<T> {
  const key = base + path;
  const hit = cache.get(key);
  if (hit) return hit as T;
  const running = inflight.get(key);
  if (running) return running;
  const p = (async () => {
    const res = await timedFetch(key);
    if (!res.ok) throw new Error(`player ${res.status}`);
    const data = await res.json();
    // A 200 carrying `null` is FotMob's answer for an id it does not have, and
    // taking it at face value is what produced a profile with a blank name, no
    // photo, no age and no career — a page where every section had been
    // conditioned away. An empty answer is a failure, not a profile.
    if (data == null) throw new Error('empty');
    cache.set(key, data);
    inflight.delete(key);
    return data;
  })().catch((e) => { inflight.delete(key); throw e; });
  inflight.set(key, p);
  return p;
}

const get = <T = any>(path: string): Promise<T> => getFrom<T>(FMB, path);
const tsdb = <T = any>(path: string): Promise<T> => getFrom<T>(TSDB, path);

// Player names, normalised. Deliberately not normTeam: that one strips club noise
// words and is tuned for "FC"/"SC"/"United", which is the wrong instrument for a
// person's name. What matters here is accents and punctuation, because the
// providers disagree about both ("Ødegaard"/"Odegaard", "Vinícius"/"Vinicius").
const COMBINING = new RegExp('[\u0300-\u036f]', 'g');
const normName = (s: string): string =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(COMBINING, '')
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'a').replace(/ß/g, 'ss')
    .replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ð/g, 'd').replace(/þ/g, 'th')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// What a display name actually tells us.
//
// The four providers hand this screen four different shapes, and only one of them
// is searchable:
//
//   "Bukayo Saka"   FotMob lineups, and ESPN's `fullName` where the nav carries it
//   "B. Saka"       ESPN roster cards, and *every* timeline chip in the app
//                   (data/espn.ts abbreviates them so they fit)
//   "Arias S."      Flashscore team sheets — surname FIRST, initial last
//   "Saka"          Flashscore's `LN` fallback, surname alone
//
// FotMob's search is an index over full names. Handing it "B. Saka" returns
// Bridel Bosakani and nothing else; "M. Ødegaard" and "J. Bellingham" return
// nothing at all. So the query has to be the surname on its own, and the initial
// becomes a *check* on the answers rather than part of the question.
//
// Which end the surname sits at is therefore the whole game, and it is not always
// the last token. Flashscore writes "Arias S.", so reading the last token as the
// surname yielded "s" — one character, below the minimum length, and every
// Flashscore team sheet resolved to nothing at all. The Lineups tab is fed by
// Flashscore alone (components/EspnMatch.tsx), so that was every player on it,
// while the Summary tab's ESPN-shaped names worked perfectly. Same screen, same
// player, opposite outcomes. See parseName below for the second half of that
// problem — a surname of more than one word.
type Parsed = {
  initial: string;
  /** The surname's last word — the token every provider's shape ends up sharing. */
  surname: string;
  /**
   * The name with the initials taken out, in the order it was written: "de
   * bruyne" out of "De Bruyne K.", "bukayo saka" out of "Bukayo Saka". It is the
   * strongest query this screen can build, and for a compound surname it is the
   * only one that finds anybody.
   */
  phrase: string;
  whole: string;
};

// Which end the surname sits at is not the question — how many words it is, is.
//
// Reading the token at "the other end" from the initial works for "Arias S." and
// breaks on every compound surname Flashscore writes, because it returns the
// *first* word of a surname that has several:
//
//   "De Bruyne K."        → "de"          (FotMob's "Kevin De Bruyne" → "bruyne")
//   "Van Dijk V."         → "van"         ("Virgil van Dijk"          → "dijk")
//   "Alexander-Arnold T." → "alexander"   ("Trent Alexander-Arnold"   → "arnold")
//
// None of those three ever matched a directory hit, and the gate in findPlayer
// rejects on the surname before anything else is considered — so every one of
// those players resolved to "no profile", on a page that had no other way to say
// it. Prepositions and hyphen halves are a large slice of any European squad.
//
// Dropping the initials first and taking the last word of what is left gives the
// same answer for all four shapes, which is the whole point: "bruyne", "dijk",
// "arnold", from either provider's spelling.
function parseName(raw: string): Parsed {
  const whole = normName(raw);
  const parts = whole.split(' ').filter(Boolean);
  if (!parts.length) return { initial: '', surname: '', phrase: '', whole };

  const initials = parts.filter((p) => p.length === 1);
  const words = parts.filter((p) => p.length > 1);
  // A name that is nothing but initials has no surname to find; keep the old
  // reading rather than returning empty.
  if (!words.length) return { initial: parts[0], surname: parts[parts.length - 1], phrase: whole, whole };

  const surname = words[words.length - 1];
  // The forename's first letter, wherever the provider put it: an explicit
  // initial if there is one, otherwise the leading word of a full name — but
  // never the surname's own first letter, which says nothing.
  const initial = initials[0] || (words.length > 1 ? words[0][0] : '');
  return { initial, surname, phrase: words.join(' '), whole };
}

/** One hit from the search screen's player lookup. */
export type PlayerHit = {
  name: string;
  club: string;
  /** Provider-prefixed id where the directory had one — "fmb:961995". */
  pid: string;
  photo: string;
  /** The club's badge, so a result row is identifiable before it is opened. */
  badge: string;
};

// The search screen's player lookup.
//
// Two directories, because they miss different people. FotMob's suggest index is
// ranked by how much a player is followed, which is what makes it the right thing
// to type into — but it is a *prefix* index over current squads, so a surname
// that starts longer names loses ("kara" never reaches Ercan Kara) and retired
// players are largely absent. TheSportsDB is a flat name index with no ranking
// and much thinner coverage of the lower divisions, and it does have the retired
// ones. So FotMob leads and TheSportsDB fills in behind it.
//
// Each hit carries whatever id the directory gave it. FotMob's goes into the nav
// as `fmb:<id>`, which is what turns opening a result from a name search into an
// exact lookup (see resolveProfile). TheSportsDB's is not carried: this file
// resolves it from the name and club anyway, and a `tsdb:` prefix would only be
// dropped on arrival.
export async function searchPlayers(term: string): Promise<PlayerHit[]> {
  const q = term.trim();
  // Two letters is the shortest thing worth asking either directory — one letter
  // returns the alphabet.
  if (q.length < 2) return [];
  const out: PlayerHit[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  const take = (name: string, club: string, pid: string, photo: string, badge: string) => {
    const key = `${normName(name)}|${normTeam(club)}`;
    if (!name || seen.has(key)) return;
    seen.add(key);
    names.add(normName(name));
    out.push({ name, club, pid, photo, badge });
  };

  try {
    const groups = await get<any>(`/search/suggest?term=${encodeURIComponent(q)}`);
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        // Coaches and referees come back from the same index and are not players.
        if (x?.type !== 'player' || !x.id || x.isCoach) continue;
        const id = String(x.id);
        take(
          String(x.name || ''),
          String(x.teamName || ''),
          `fmb:${id}`,
          `${PHOTO}/${id}.png`,
          x.teamId ? `${TEAM}/${x.teamId}_large.png` : ''
        );
      }
    }
  } catch {
    // One directory being down is not the end of the search: Flashscore's index
    // answers instead, and the name and club it gives open the same profile.
    for (const h of await fsSearchPlayer(q)) take(h.display, h.team, '', h.photo, '');
  }

  try {
    const d = await tsdb<any>(`/searchplayers.php?p=${encodeURIComponent(q)}`);
    for (const p of d?.player || []) {
      if (!/soccer/i.test(String(p?.strSport || ''))) continue;
      // On the name alone, not the name and club. The two directories write the
      // same club differently often enough — "Inter Miami CF" against "Inter
      // Miami", "Rapid Wien" against "Rapid Vienna" — that a club-aware key
      // listed the same man twice. What TheSportsDB is here for is the players
      // FotMob does not have at all, and those collide with nothing.
      if (names.has(normName(String(p.strPlayer || '')))) continue;
      // "Erling Haaland" beside "Erling Braut Haaland" of the same club is one man.
      const words = normName(String(p.strPlayer || '')).split(' ').filter(Boolean);
      const club = normTeam(String(p.strTeam || ''));
      if (words.length > 1 && out.some((o) => normTeam(o.club) === club && words.every((w) => normName(o.name).split(' ').includes(w)))) continue;
      take(
        String(p.strPlayer || ''),
        String(p.strTeam || ''),
        '',
        String(p.strCutout || p.strThumb || ''),
        String(p.strTeamBadge || '')
      );
    }
  } catch {}

  return out.slice(0, 30);
}

// `teamId` matters as much as `team` here. FotMob's PLAYER index flattens a
// women's club to its bare name — Alessia Russo comes back as "Arsenal", the
// same string the men's side gets — while its TEAM index keeps them apart as
// "Arsenal" (9825) and "Arsenal (W)" (258657). So the name cannot tell the two
// squads apart and the id can. See tierGate in findPlayer.
type Suggestion = { id: string; name: string; team: string; teamId: string };

async function suggestPlayers(term: string): Promise<Suggestion[]> {
  const groups = await get<any>(`/search/suggest?term=${encodeURIComponent(term)}`);
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  for (const g of groups || []) {
    for (const s of g?.suggestions || []) {
      if (s?.type !== 'player' || !s.id || s.isCoach) continue;
      const id = String(s.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: String(s.name || ''), team: String(s.teamName || ''), teamId: String(s.teamId ?? '') });
    }
  }
  return out;
}



// The club's squad, as the last way of finding a player.
//
// FotMob's name search is a prefix index over full names, and a surname that is
// the start of longer ones simply loses: "kara" returns Karatas, Karazor and
// Karavaev, and never Ercan Kara — who plays for Rapid Wien and is plainly in the
// directory. No amount of scoring fixes that, because he is not among the
// candidates to score.
//
// But the club is known on every link into this screen, and a squad is thirty
// players. Resolving the club and reading its squad turns a fuzzy search over
// hundreds of thousands of names into an exact match over thirty.
async function fmbTeamId(club: string): Promise<string> {
  return (await fmbTeamNamed(club)).id;
}

/**
 * The club, as FotMob itself spells it: its team id and its own name for it.
 *
 * The name matters as much as the id. Every candidate the player search returns
 * carries a FotMob club name, and the listing provider's spelling is compared
 * against it — so a club the two sources name differently ("Internazionale"
 * against FotMob's "Inter") scores below the gate on *every* player, and a whole
 * squad resolves to nothing. Resolving the club once and comparing against its
 * canonical spelling is what makes that comparison meaningful.
 */
/**
 * The club as FotMob indexes it.
 *
 * `want` is which squad is being asked for. Without it this is tier-blind and
 * always answers with the men's side: searching "Arsenal" returns "Arsenal"
 * (9825) and "Arsenal (W)" (258657), both score 100 because normTeam drops the
 * one-letter marker, and the first one listed wins. A women's fixture then
 * resolved its club to the men's id and every player on it was matched against
 * the wrong squad.
 */
// National sides the feeds name differently from FotMob. Flashscore's "Czech
// Republic" is FotMob's "Czechia", and its team index answers the old name with
// nothing — so every Czech player in a Flashscore lineup resolved to a bare
// team-sheet page while the English ones opened in full.
const NATION_AS_FOTMOB: Record<string, string> = {
  'czech republic': 'Czechia', 'korea republic': 'South Korea', 'republic of korea': 'South Korea',
  'korea dpr': 'North Korea', 'dpr korea': 'North Korea', 'united states': 'USA',
  'turkey': 'Turkiye', 'turkiye': 'Turkiye', "cote d'ivoire": 'Ivory Coast', 'cote divoire': 'Ivory Coast',
  'ir iran': 'Iran', 'china pr': 'China', 'bosnia & herzegovina': 'Bosnia and Herzegovina',
  'bosnia-herzegovina': 'Bosnia and Herzegovina', 'republic of ireland': 'Ireland',
  'cape verde islands': 'Cape Verde', 'cabo verde': 'Cape Verde', 'congo dr': 'DR Congo',
  'macedonia': 'North Macedonia', 'fyr macedonia': 'North Macedonia', 'kyrgyz republic': 'Kyrgyzstan',
  'swaziland': 'Eswatini', 'holland': 'Netherlands',
};
const asFotmobNation = (club: string): string => {
  const k = String(club || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return NATION_AS_FOTMOB[k] || club;
};

async function fmbTeamNamed(club: string, want: Tier = 'senior'): Promise<{ id: string; name: string }> {
  club = asFotmobNation(club);
  const plain = normTeam(club);
  if (!plain) return { id: '', name: '' };
  // Both spellings are searched, not just compared. FotMob indexes the local name
  // only: "Rapid Vienna" returns no teams whatsoever, so translating the query is
  // the difference between thirty candidates and none.
  const terms = [club];
  const local = localised(plain);
  if (local !== plain) terms.push(local);
  // "CA Osasuna" finds nothing; "Osasuna" is the first hit. The squad lookup is
  // the only way to tell two same-surname team-mates apart, so a club id that
  // fails to resolve costs the profile entirely.
  const bare = searchName(local);
  if (bare && !terms.includes(bare)) terms.push(bare);
  // FotMob's team index is a *prefix* index, the same way its player index is, so
  // a longer local name never reaches the shorter canonical one: "Internazionale"
  // returns no teams at all, while "Inter" is the first hit. Truncating the
  // longest word is what closes that gap, and it closes it for a whole club at a
  // time — every Inter player resolved to nothing, because the club behind them
  // did. The candidates still have to pass clubScore below, so a prefix that
  // reaches the wrong club ("Internacional" scores 40 against "Inter") is thrown
  // out exactly as it was before.
  const longest = (bare || local).split(' ').reduce((a, b) => (b.length > a.length ? b : a), '');
  for (const cut of [6, 5]) {
    if (longest.length > cut + 1) {
      const stem = longest.slice(0, cut);
      if (!terms.includes(stem)) terms.push(stem);
    }
  }

  let bestId = '', bestName = '', best = 0;
  for (const term of terms) {
    let groups: any;
    try { groups = await get<any>(`/search/suggest?term=${encodeURIComponent(term)}`); } catch { continue; }
    for (const g of groups || []) {
      for (const x of g?.suggestions || []) {
        if (x?.type !== 'team' || !x.id) continue;
        // The marker lives in the candidate's name — "Arsenal (W)", "Real Madrid
        // U19" — which is exactly what teamTier reads. The club being looked up
        // may not carry one (ESPN calls the WSL side "Brighton & Hove Albion"),
        // so the wanted tier comes from the caller, not from `club`.
        if (teamTier(String(x.name || '')) !== want) continue;
        const score = clubNameScore(club, String(x.name || ''));
        if (score > best) { best = score; bestId = String(x.id); bestName = String(x.name || ''); }
      }
    }
    if (best >= 100) break;
  }
  return best >= 50 ? { id: bestId, name: bestName } : { id: '', name: '' };
}

// The squad tree is nested by role ("Goalkeepers", "Attackers") and its shape has
// moved before now, so this walks it rather than reaching through fixed keys.
type SquadMate = { id: string; name: string; shirt: string };

function collectSquad(node: any, out: SquadMate[]) {
  if (Array.isArray(node)) { for (const x of node) collectSquad(x, out); return; }
  if (!node || typeof node !== 'object') return;
  if (node.id && node.name && !node.teamName && !node.suggestions) {
    // The shirt number is what separates two players a club has with the same
    // surname — see the disambiguation in findInSquad.
    out.push({
      id: String(node.id),
      name: String(node.name),
      shirt: node.shirtNumber != null ? String(node.shirtNumber) : '',
    });
  }
  for (const v of Object.values(node)) collectSquad(v, out);
}

/**
 * Narrowing a list of same-surname squad members down to one.
 *
 * In order of how much each piece of evidence is worth. The shirt number is
 * decisive and the lineup always has it; the full first name is next and comes
 * from whichever directory has already named the player; the bare initial is
 * last and is often no help at all — Osasuna field Raúl García and Rubén Garcia,
 * so "R. García" picks out both of them and the profile used to give up there
 * and fall back to the team sheet.
 */
function narrowSquad<T extends { name: string; shirt?: string }>(
  hits: T[],
  shirt: string,
  first: string,
  initial: string
): T | null {
  if (hits.length === 1) return hits[0];
  if (!hits.length) return null;
  if (shirt) {
    const byShirt = hits.filter((p) => p.shirt && String(p.shirt) === String(shirt));
    if (byShirt.length === 1) return byShirt[0];
  }
  if (first.length > 1) {
    const key = normName(first);
    const byFirst = hits.filter((p) => normName(parseName(p.name).whole).split(' ')[0] === key);
    if (byFirst.length === 1) return byFirst[0];
  }
  if (initial) {
    const byInitial = hits.filter((p) => parseName(p.name).whole.startsWith(initial));
    if (byInitial.length === 1) return byInitial[0];
  }
  return null;
}

/** The first name out of the fullest spelling available, when it is not an initial. */
const firstNameOf = (s: string): string => {
  const w = parseName(String(s || '')).whole.split(' ').filter(Boolean);
  return w.length > 1 && w[0].length > 1 ? w[0] : '';
};

async function findInSquad(
  surname: string,
  initial: string,
  club: string,
  shirt = '',
  first = ''
): Promise<string | null> {
  try {
    const teamId = await fmbTeamId(club);
    if (!teamId) return null;
    const t = await get<any>(`/teams?id=${encodeURIComponent(teamId)}`);
    const squad: SquadMate[] = [];
    collectSquad(t?.squad, squad);
    if (!squad.length) return null;

    const hits = squad.filter((p) => {
      const cand = parseName(p.name);
      return cand.surname === surname || cand.whole.split(' ').includes(surname);
    });
    return narrowSquad(hits, shirt, first, initial)?.id || null;
  } catch {
    return null;
  }
}

/**
 * The FotMob id for a player, from whatever the link that got here carried.
 *
 * `full` is the provider's unabbreviated name when it has one (ESPN rosters do),
 * `name` is what was on screen, and `teamHint` is the club they were listed
 * under. All three are optional and the resolution degrades rather than fails:
 * with a full name it is a direct hit, with a surname and a club it is still
 * exact, and with a surname alone it takes the best-known player of that name.
 */
export async function findPlayer(
  name: string,
  teamHint?: string,
  full?: string,
  shirt?: string,
  tier: Tier = 'senior'
): Promise<string | null> {
  const wanted = parseName(full || name);
  const shown = parseName(name);
  // The surname is the one part every shape agrees on, so it is what has to
  // match — and what stops "B. Saka" landing on Bridel Bosakani.
  const surname = wanted.surname || shown.surname;
  if (surname.length < 2) return null;
  const initial = shown.initial || wanted.initial || (wanted.whole.split(' ')[0] || '')[0] || '';
  const club = teamHint ? normTeam(teamHint) : '';

  // Fullest query first — an exact name finds one player, a surname finds twenty.
  const terms: string[] = [];
  // The initial-stripped phrase sits between the written name and the bare
  // surname: "de bruyne" finds one player where "bruyne" finds a dozen and the
  // literal "De Bruyne K." finds none. For an already-full name it is the same
  // string as the name itself and de-duplicates away.
  for (const t of [full, name, wanted.phrase, shown.phrase, surname]) {
    const q = String(t || '').trim();
    if (q.length >= 2 && !terms.includes(q)) terms.push(q);
  }

  // One pass over the query terms, judged against one spelling of the club.
  //
  // It runs twice at most: first with the club as the listing provider wrote it,
  // and then — only if that found nobody — with the club as FotMob spells it.
  // The club gate below is deliberately strict, and strictness against a name the
  // directory does not use is how an entire squad disappears: FotMob's index
  // answers "Internazionale" with no teams at all, so every Inter player scored
  // below the gate on the club and was skipped, on every term, every time.
  // Which FotMob club id this fixture's squad actually is, for anything that is
  // not the men's first team.
  //
  // The club gate below compares names, and for a women's side the name is the
  // men's side's: FotMob's player index answers Lauren James's club as "Chelsea"
  // and Reece James's as "Chelsea" too. Searching "James" at Chelsea returns
  // Reece and not Lauren, he passes the club gate at 100, and a women's lineup
  // opened a men's profile. The team index does keep them apart, so the id is
  // resolved once here and used to throw out a candidate from the wrong squad.
  //
  // Only for non-senior tiers: the men's first team is the common path and must
  // not pay a request for this.
  let wantTeamId = '';
  if (tier !== 'senior' && teamHint) {
    try { wantTeamId = (await fmbTeamNamed(teamHint, tier)).id; } catch { /* gate stays open */ }
  }
  // Open when the club could not be resolved — a missing id is not evidence
  // against a candidate, and refusing everything would be worse than the
  // mismatch this is here to prevent.
  const tierGate = (h: Suggestion): boolean => !wantTeamId || !h.teamId || h.teamId === wantTeamId;

  const scan = async (clubKey: string): Promise<string | null> => {
    for (const term of terms) {
      let hits: Suggestion[];
      try {
        hits = await suggestPlayers(term);
      } catch {
        continue;
      }
      let bestId: string | null = null, best = -1;
      for (const h of hits) {
        const cand = parseName(h.name);
        // Hard gate. Without it the search's own fuzziness decides, and it will
        // happily answer a two-token query with a player who shares neither token.
        if (cand.surname !== surname && !cand.whole.split(' ').includes(surname)) continue;
        // The wrong squad of the right club. Checked before the name scoring so
        // a near-exact name cannot buy its way past it — that exception exists
        // for a stale club listing, not for a different team entirely.
        if (!tierGate(h)) continue;
        const cScore = clubKey && h.team ? clubNameScore(clubKey, h.team) : -1;
        const nameScore = matchScore(wanted.whole, cand.whole);
        // When the club is known, it is the only thing that gets to confirm a
        // match — a shared surname plus a lucky first-initial used to be enough
        // on its own ("Berg L." at Guam U20, a fixture no directory indexes,
        // matching Lasse Berg Johnsen of Sporting Kansas City on nothing more
        // than his first name also starting with L). The one exception is a
        // near-exact whole name, which is strong enough evidence to survive a
        // stale or mismatched club listing — the transferred or loaned player
        // whose roster entry hasn't caught up — and is in practice only reached
        // once another directory has already named the player exactly (see the
        // retry below), never by an abbreviated scorer label matching by luck.
        if (clubKey && cScore < 50 && nameScore < 80) continue;
        let score = 0;
        // The club is worth more than any amount of name similarity: it is the one
        // piece of evidence that is about *this* player rather than their name.
        // Jude and Jobe Bellingham are separated by nothing else.
        if (cScore >= 50) score += 400;
        // …and how well, on top of that. A club matched only on a prefix scores
        // at the floor (50), a real token match at 100, so a candidate whose club
        // genuinely agrees outranks one that merely shortens to the same stem —
        // Internacional of Porto Alegre against Inter of Milan.
        if (cScore > 0) score += cScore;
        // Then the first initial, which is what a roster card gives us.
        if (initial && cand.whole.startsWith(initial)) score += 200;
        // Then how much of the rest agrees.
        score += nameScore;
        if (score > best) { best = score; bestId = h.id; }
      }
      // A surname on its own is not an identification. "Arias S." at Independiente
      // matched Arias Larissa at Cortuluá purely on the surname — a real player,
      // and the wrong one, which is worse than showing none. Without a club to
      // check (the branch above already required one to agree, or the name to be
      // a near-exact match, whenever a club was known), something still has to
      // agree: the first initial. Everything else is a coin flip between however
      // many professionals share a common surname.
      const CONFIRMED = 200;
      if (bestId && (clubKey || initial) && best < CONFIRMED) { bestId = null; }
      if (bestId) return bestId;
    }
    return null;
  };

  const first = await scan(club);
  if (first) return first;

  // The club, under the name the directory itself uses. Only asked for once the
  // provider's own spelling has failed, so nothing is paid for it on the common
  // path.
  if (club) {
    const canonical = normTeam((await fmbTeamNamed(teamHint || '', tier)).name);
    if (canonical && canonical !== club) {
      const second = await scan(canonical);
      if (second) return second;
    }
  }

  // The search had nothing usable. If the club is known, the squad is exact.
  if (teamHint) {
    const viaSquad = await findInSquad(surname, initial, teamHint, String(shirt || ''), firstNameOf(full || name));
    if (viaSquad) return viaSquad;
  }
  return null;
}

// TheSportsDB
//
// The second directory, and not a duplicate of the first. FotMob is the only one
// of the two with match ratings, per-competition splits and a season-by-season
// career; TheSportsDB is the only one with a cut-out photo, a birth date, and a
// club-by-club transfer history with joined/departed years. So both are asked and
// the answers are merged, and — this is the point — either one alone is enough to
// draw a real page. FotMob being unreachable now costs the stats, not the profile.

type TsdbPlayer = {
  id: string; name: string; team: string; born: string; nationality: string;
  position: string; cutout: string; thumb: string;
};

export type PlayerTransfer = {
  club: string;
  /** The club left behind. Only Transfermarkt reports it. */
  from?: string;
  badge: string;
  joined: string;
  departed: string;
  kind: string;
  /** Formatted transfer fee — Transfermarkt only. */
  fee?: string;
  date?: string;
  /** True when FotMob stated the move type rather than it being inferred. */
  stated?: boolean;
  /** Raw figures, kept for the loan test below rather than for display. */
  feeValue?: number;
  marketValue?: number;
};

/**
 * `name` should be the fullest spelling available — FotMob's canonical one when
 * it resolved, because TheSportsDB's search is a full-name index and neither
 * "B. Saka" nor "Saka" finds anything in it.
 *
 * `strict` demands the first name agree as well as the surname. It is on whenever
 * FotMob has already named the player, and it is what keeps the two Bellinghams
 * apart: searching "Bellingham" returns Jude first, and without a first-name check
 * Jobe's profile was being given Jude's photograph.
 */
async function findTsdb(name: string, club: string, strict: boolean): Promise<TsdbPlayer | null> {
  const wanted = parseName(name);
  const surname = wanted.surname;
  if (surname.length < 2) return null;
  const first = wanted.whole.split(' ')[0] || '';
  const wantFirst = strict && first.length > 1 && first !== surname;

  for (const term of [name, surname]) {
    const q = String(term || '').trim();
    if (q.length < 3) continue;
    try {
      const d = await tsdb<any>(`/searchplayers.php?p=${encodeURIComponent(q)}`);
      const rows: any[] = Array.isArray(d?.player) ? d.player : [];
      let best: any = null, bestScore = -1;
      for (const r of rows) {
        if (!/soccer/i.test(String(r?.strSport || ''))) continue;
        const cand = parseName(String(r.strPlayer || ''));
        // Same hard gate the FotMob side uses: the surname has to be the surname.
        if (cand.surname !== surname && !cand.whole.split(' ').includes(surname)) continue;
        if (wantFirst && !cand.whole.split(' ').includes(first)) continue;
        const cScore = club && r.strTeam ? clubNameScore(club, String(r.strTeam || '')) : -1;
        const nameScore = matchScore(wanted.whole, cand.whole);
        // Same club-is-the-gate rule as the FotMob side (see the comment
        // there) — but only outside `strict`. In strict mode the identity is
        // already locked (FotMob or ESPN named this exact player, first name
        // and all) and this call is only enriching that known person with a
        // photo and a transfer history, so a club TheSportsDB simply hasn't
        // updated yet must not throw the enrichment away.
        if (!strict && club && cScore < 50 && nameScore < 80) continue;
        let score = 0;
        if (cScore >= 50) score += 400;
        if (wanted.initial && cand.whole.startsWith(wanted.initial)) score += 200;
        score += nameScore;
        if (score > bestScore) { bestScore = score; best = r; }
      }
      // Same rule as the FotMob side: a shared surname alone identifies nobody.
      if (best && !strict && (club || wanted.initial) && bestScore < 200) best = null;
      if (best) {
        return {
          id: String(best.idPlayer || ''),
          name: String(best.strPlayer || ''),
          // "_Retired Soccer", "_Free Agent" — its own filing, not clubs.
          team: String(best.strTeam || '').startsWith('_') ? '' : String(best.strTeam || ''),
          born: String(best.dateBorn || ''),
          nationality: String(best.strNationality || ''),
          position: String(best.strPosition || ''),
          cutout: String(best.strCutout || ''),
          thumb: String(best.strThumb || ''),
        };
      }
    } catch {}
  }
  return null;
}

async function tsdbTransfers(id: string): Promise<PlayerTransfer[]> {
  if (!id) return [];
  try {
    const d = await tsdb<any>(`/lookupformerteams.php?id=${encodeURIComponent(id)}`);
    const rows: any[] = Array.isArray(d?.formerteams) ? d.formerteams : [];
    return rows
      .map((r): PlayerTransfer => ({
        club: String(r.strFormerTeam || ''),
        badge: String(r.strBadge || ''),
        joined: String(r.strJoined || ''),
        departed: String(r.strDeparted || ''),
        kind: String(r.strMoveType || ''),
      }))
      .filter((r) => r.club)
      // Most recent move first, which is the order anyone reads a career in.
      .sort((a, b) => (parseInt(b.joined, 10) || 0) - (parseInt(a.joined, 10) || 0));
  } catch {
    return [];
  }
}

// ESPN's athlete record
//
// The third directory, and the only one that never has to guess. ESPN publishes a
// per-athlete resource keyed on exactly the id its own lineups carry — which the
// player nav now brings along (`espn:291609`) — so for any fixture ESPN listed,
// the right player is reached by address rather than by name. It covers the lower
// divisions ESPN indexes, which is where name search is weakest and where a
// profile was most likely to come back empty.
//
// What it has: age, citizenship, height, weight, position, shirt, club, and a
// country flag. What it does not have: a photograph worth using (its soccer
// headshot bucket is effectively empty) or any career history.
const ESPN_ATHLETE = `${ESPN_WEB_BASE}/sports/soccer/all/athletes`;

type EspnAthlete = {
  name: string; team: string; position: string; shirt: string;
  age: string; country: string; height: string; weight: string; flag: string;
};

// ESPN writes 6' 5" and 205 lbs; every other source here is metric.
const metricHeight = (s: string): string => {
  const m = /(\d+)'\s*(\d+)?/.exec(s);
  return m ? `${Math.round((Number(m[1]) * 12 + Number(m[2] || 0)) * 2.54)} cm` : s;
};
const metricWeight = (s: string): string => {
  const m = /([\d.]+)\s*lbs?/i.exec(s);
  return m ? `${Math.round(Number(m[1]) * 0.4536)} kg` : s;
};

async function espnAthlete(id: string): Promise<EspnAthlete | null> {
  if (!id) return null;
  try {
    const d = await getFrom<any>(ESPN_ATHLETE, `/${encodeURIComponent(id)}`);
    const a = d?.athlete;
    if (!a?.displayName) return null;
    return {
      name: String(a.displayName || ''),
      team: String(a.team?.displayName || ''),
      position: String(a.position?.displayName || ''),
      shirt: String(a.jersey || ''),
      age: a.age != null ? String(a.age) : '',
      country: String(a.citizenship || ''),
      height: metricHeight(String(a.displayHeight || '')),
      weight: metricWeight(String(a.displayWeight || '')),
      flag: String(a.flag?.href || ''),
    };
  } catch {
    return null;
  }
}

// Wikipedia
//
// The last resort, and the broadest of the four: essentially every player who has
// appeared in a fully professional league has an article, including the ones no
// sports API has bothered to index. It is the reason a lower-division player now
// gets a photograph and a sentence about who they are instead of a blank page.
//
// Wikidata does the disambiguation — its search returns a one-line description per
// hit ("Croatian association football player"), so a footballer can be told from
// the alpine skier of the same name before the article is ever fetched.
const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const WIKIPEDIA = 'https://en.wikipedia.org/api/rest_v1/page/summary';

type WikiPlayer = { title: string; photo: string; bio: string; description: string };

async function wikiPlayer(name: string): Promise<WikiPlayer | null> {
  const term = String(name || '').trim();
  if (term.length < 3) return null;
  try {
    const s = await getFrom<any>(
      WIKIDATA,
      `?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&type=item&limit=6&format=json&origin=*`
    );
    const hit = (s?.search || []).find((x: any) =>
      /footballer|association football|soccer/i.test(String(x?.description || ''))
    );
    if (!hit?.label) return null;
    const page = await getFrom<any>(WIKIPEDIA, `/${encodeURIComponent(String(hit.label).replace(/ /g, '_'))}`);
    // The article the search led to is not always about a footballer — a shared
    // name can land on a disambiguation page or on the wrong person entirely.
    const extract = String(page?.extract || '');
    if (!/football|soccer/i.test(`${page?.description || ''} ${extract}`)) return null;
    return {
      title: String(page?.title || hit.label),
      photo: String(page?.originalimage?.source || page?.thumbnail?.source || ''),
      bio: extract,
      description: String(page?.description || ''),
    };
  } catch {
    return null;
  }
}

// Transfermarkt
//
// The fifth source, and the only one that knows what a transfer cost or what a
// player has been worth over time. Everything else here reports a single
// present-day market value at best.
//
// It is also the least dependable: Transfermarkt publishes no API, so this talks
// to a community wrapper that scrapes the site (see TM_BASE in data/config.ts).
// Every call is therefore treated as a bonus — asked last, awaited briefly, and
// dropped without comment when it fails, which at the time of writing is most of
// the time on the shared public instance.
//
// Schema below follows the wrapper's own OpenAPI document rather than a sample
// response, so the field names are the contract and not a guess.

type TmProfile = {
  id: string; name: string; fullName: string; image: string; height: string; age: string;
  foot: string; birthplace: string; citizenship: string; shirt: string;
  club: string; contractExpires: string; marketValue: number | null;
};

/** Transfermarkt reports money as a plain integer of euros. */
const euros = (v: number | null | undefined): string => {
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) return `€${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}m`;
  if (n >= 1_000) return `€${Math.round(n / 1_000)}k`;
  return `€${n}`;
};

// Each host is tried in turn, and the one that answers is remembered for the
// rest of the session so the dead one is not paid for on every call.
let tmHost = 0;
async function tm<T = any>(path: string): Promise<T> {
  let last: unknown = new Error('no transfermarkt host');
  for (let i = 0; i < TM_BASES.length; i++) {
    const at = (tmHost + i) % TM_BASES.length;
    try {
      const out = await getFrom<T>(TM_BASES[at], path);
      tmHost = at;
      return out;
    } catch (e) { last = e; }
  }
  throw last;
}


// Transfermarkt's club squad — the deepest coverage of the lower divisions any of
// these five sources has.
//
// Its player search has the same prefix problem FotMob's does: "Esteves" returns
// Lucas at Atlético San Luis, Tomás at Pisa and Luís at Atlas, and never Iñaki
// Esteves of Villa San Carlos in the Argentine third tier. The club squad has him
// outright. This is the same manoeuvre findInSquad() makes against FotMob, aimed
// at the source that actually indexes this end of football.
async function tmClubId(club: string): Promise<string> {
  if (!normTeam(club)) return '';
  const d = await tm<any>(`/clubs/search/${encodeURIComponent(club)}`);
  let bestId = '', best = 0;
  for (const c of d?.results || []) {
    if (!c?.id) continue;
    // Reserve and youth sides carry the parent's name; the senior squad is wanted.
    if (isYouth(String(c.name || ''))) continue;
    const score = clubNameScore(club, String(c.name || ''));
    if (score > best) { best = score; bestId = String(c.id); }
  }
  return best >= 50 ? bestId : '';
}

async function tmFindInSquad(
  surname: string,
  initial: string,
  club: string,
  first = ''
): Promise<string | null> {
  try {
    const clubId = await tmClubId(club);
    if (!clubId) return null;
    const d = await tm<any>(`/clubs/${encodeURIComponent(clubId)}/players`);
    const squad: any[] = Array.isArray(d?.players) ? d.players : [];
    const hits = squad
      .filter((p) => {
        const cand = parseName(String(p?.name || ''));
        return cand.surname === surname || cand.whole.split(' ').includes(surname);
      })
      // Transfermarkt's squad publishes no shirt number, so the full first name
      // is the only thing left — by this point one of the other directories has
      // usually supplied it.
      .map((p) => ({ id: String(p?.id || ''), name: String(p?.name || ''), shirt: '' }));
    return narrowSquad(hits, '', first, initial)?.id || null;
  } catch {
    return null;
  }
}

/** The Transfermarkt id for a player, gated on surname and club like the others. */
// `club` here is the normalised form used for scoring; `clubName` is what the
// club is actually called, which is what a search needs.
async function tmFind(name: string, club: string, clubName = ''): Promise<string | null> {
  const wanted = parseName(name);
  if (wanted.surname.length < 2) return null;
  const d = await tm<any>(`/players/search/${encodeURIComponent(name)}`);
  let bestId: string | null = null, best = -1;
  for (const r of d?.results || []) {
    if (!r?.id) continue;
    const cand = parseName(String(r.name || ''));
    if (cand.surname !== wanted.surname && !cand.whole.split(' ').includes(wanted.surname)) continue;
    let score = matchScore(wanted.whole, cand.whole);
    if (club && clubNameScore(club, String(r?.club?.name || '')) >= 50) score += 400;
    if (wanted.initial && cand.whole.startsWith(wanted.initial)) score += 200;
    if (score > best) { best = score; bestId = String(r.id); }
  }
  // The same confidence gate the FotMob resolver uses: a shared surname alone
  // identifies nobody. Without it, searching "Esteves I." returned Lucas Esteves
  // of Atletico San Luis — a real player, the wrong one — and, worse, it returned
  // him *confidently* enough that the squad lookup below never ran.
  if (bestId && (club || wanted.initial) && best < 200) bestId = null;
  if (bestId) return bestId;

  // The search found nobody usable. The club's squad is exact.
  return await tmFindInSquad(wanted.surname, wanted.initial, clubName || club || '', firstNameOf(name));
}

/** "2034-06-30" → "30 Jun 2034"; anything else as it came. */
const longDate = (s: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${m[1]}` : s;
};

async function tmProfile(id: string): Promise<TmProfile | null> {
  const d = await tm<any>(`/players/${encodeURIComponent(id)}/profile`);
  if (!d?.name) return null;
  const cit: string[] = Array.isArray(d.citizenship) ? d.citizenship : [];
  const place = d.placeOfBirth || {};
  return {
    id: String(d.id || id),
    name: String(d.name || ''),
    fullName: String(d.fullName || ''),
    image: String(d.imageUrl || ''),
    // `height` is centimetres as an integer.
    age: d.age != null ? String(d.age) : '',
    height: d.height ? `${d.height} cm` : '',
    foot: d.foot ? String(d.foot).replace(/^./, (c: string) => c.toUpperCase()) : '',
    birthplace: [place.city, place.country].filter(Boolean).join(', '),
    citizenship: cit.filter(Boolean).join(', '),
    shirt: String(d.shirtNumber || '').replace(/^#/, ''),
    club: String(d?.club?.name || ''),
    contractExpires: longDate(String(d?.club?.contractExpires || '')),
    marketValue: d.marketValue ?? null,
  };
}

// An academy, reserve or B side, by the marker every provider tacks on the name.
// Anchored on separators: without them the bare "b" alternative matches any club
// with a b anywhere in it, which is most of them.
const YOUTH_SIDE = /(^|[\s.])(u\d{1,2}|yth|youth|academy|reserves?|ii|b)([\s.]|$)/i;
const isYouth = (club: string) => YOUTH_SIDE.test(String(club || ''));

// What kind of move a Transfermarkt row describes.
//
// The wrapper flattens Transfermarkt's "loan fee" and "transfer fee" into one
// field and publishes no loan flag, so the fee carries most of the meaning: paid
// is a transfer, zero is a free. A row with no fee at all is a loan, the return
// leg of one, or a step up through an academy — and guessing between those is what
// produced "Loan or return" on a player moving from an under-18 side to an
// under-23 one. A youth side names itself, so that case is read off the clubs and
// everything else is left blank rather than invented; TheSportsDB fills the gap
// where it actually knows the move type.
// The senior club behind a youth, reserve or B side. "West Ham U23" and
// "Bryne FK Yth." are the same badge as the first team — no directory publishes a
// separate crest for them, so resolving on the stripped name is what puts a real
// logo on an academy row instead of a coloured monogram.
export const parentClub = (club: string): string => {
  const bare = String(club || '')
    .replace(/\s*\b(u\d{1,2}|yth|youth|academy|reserves?|ii|b)\b\.?/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return bare || String(club || '');
};

// A player between contracts. Transfermarkt names the origin rather than leaving
// it blank, so the move reads "Without Club → Everton" until it is labelled.
const NO_CLUB = /without club|free agent|unattached|no club|retired/i;

function transferKind(from: string, to: string, fee: unknown, upcoming: unknown): string {
  if (upcoming) return 'Upcoming';
  // Joining from no club at all. This is a fact worth naming — it is the
  // difference between a club paying nothing because the fee was waived and
  // paying nothing because there was nobody to pay.
  if (NO_CLUB.test(from)) return 'Free agent';
  // The other direction: a contract ended and nobody signed them yet.
  if (NO_CLUB.test(to)) return 'Released';
  if (fee === 0) return 'Free transfer';
  if (typeof fee === 'number' && fee > 0) return 'Transfer';
  if (isYouth(from) || isYouth(to)) return 'Youth';
  return '';
}

// Loans, from the shape of the career rather than from a field.
//
// The wrapper publishes no loan flag and puts loan fees in the same column as
// transfer fees, so a paid loan was indistinguishable from a purchase —
// Odegaard's season at Real Sociedad read "Transfer EUR 2.0m". What does give it
// away is the round trip: a player who moves A to B and later moves B back to A
// was lent, not sold. The outbound leg becomes the loan and the return leg is
// named as such instead of pretending to be a signing.
// "22/23" or "2017" to a comparable year. seasonStart() only understands the
// four-digit form, and Transfermarkt files most moves under the short one.
const seasonYear = (v: string): number => {
  const short = String(v || '').match(/(\d{2})\/(\d{2})/);
  if (short) return 2000 + Number(short[1]);
  const long = String(v || '').match(/(\d{4})/);
  return long ? Number(long[1]) : 0;
};

// Was this move priced like a loan? No fee at all, or a fee small beside what
// the player was worth at the time. Anything approaching the valuation is a sale.
const LOAN_FEE_SHARE = 0.3;
function isLoanPriced(t: PlayerTransfer): boolean {
  if (!t.feeValue) return true;
  if (!t.marketValue) return false;
  return t.feeValue / t.marketValue <= LOAN_FEE_SHARE;
}

// FotMob's localisation keys, which are stable, to the words this app uses.
function statedKind(key: string): string {
  if (/back_from_loan/i.test(key)) return 'Loan ended';
  if (/loan/i.test(key)) return 'Loan';
  if (/free_agent/i.test(key)) return 'Free agent';
  if (/free_transfer/i.test(key)) return 'Free transfer';
  if (/retired/i.test(key)) return 'Retired';
  return '';
}

function markLoans(rows: PlayerTransfer[]) {
  const key = (s: string) => normTeam(parentClub(String(s || '')));
  const paired = new Set<number>();
  // Rows arrive newest first, so a return leg sits ABOVE the outbound move it
  // ends. The search starts from the return leg for that reason: treating every
  // row as a possible outbound matched each pair twice and stamped "Loan ended"
  // on Odegaard's permanent EUR 35m move to Arsenal.
  for (let i = 0; i < rows.length; i++) {
    if (paired.has(i)) continue;
    const back = rows[i];
    // A loan ends without a fee. A paid move that happens to reverse an earlier
    // one is a re-signing, not a return — which is exactly what that EUR 35m was.
    if (back.stated) continue;
    if (!back.from || back.fee || /youth|free agent|released/i.test(back.kind)) continue;
    // "Without Club" is not a club. Leaving for nobody and arriving from nobody
    // are a release and a free-agent signing, and pairing them as a round trip
    // turned Pogba's spell out of contract into a loan at "Without Club".
    if (NO_CLUB.test(back.club) || NO_CLUB.test(back.from)) continue;
    for (let j = i + 1; j < rows.length; j++) {
      if (paired.has(j)) continue;
      const out = rows[j];
      // A stated non-loan can never be the outbound leg of one. A stated *loan*
      // can, and should still name its return — its own label is left alone.
      if (out.stated && out.kind !== 'Loan') continue;
      if (!out.from || NO_CLUB.test(out.club) || NO_CLUB.test(out.from)) continue;
      if (key(out.club) !== key(back.from) || key(out.from) !== key(back.club)) continue;
      // A loan and its return are a season or two apart. Without this, Pogba
      // returning to Manchester United in 2022 made his EUR 105m move to Juventus
      // in 2016 a loan \u2014 six years is a career, not a loan spell.
      const span = seasonYear(back.joined) - seasonYear(out.joined);
      if (!(span >= 0 && span <= 2)) continue;
      // And a round trip is not proof on its own: players are sold and bought
      // back. What separates the two is what was paid against what the player was
      // worth. A loan fee is a fraction of the valuation; a transfer fee is
      // comparable to it. Measured on real careers \u2014 Odegaard's loans came in at
      // 5% and 13% of his market value, while Aubameyang's genuine moves that
      // happened to reverse ran 45%, 80% and 180%, and were being called loans.
      // FotMob having called it a loan is evidence enough; otherwise the price has
      // to look like one.
      if (!out.stated && !isLoanPriced(out)) continue;
      paired.add(i);
      paired.add(j);
      if (!out.stated && !/youth|free agent/i.test(out.kind)) out.kind = 'Loan';
      if (!/youth|free agent/i.test(back.kind)) back.kind = 'Loan ended';
      break;
    }
  }
}

// Transfermarkt's moves, plus whatever the career and TheSportsDB knew that it
// does not.
//
// Transfermarkt used to replace the list outright, which was right about the
// spine — it is the only source with fees, both ends of the move and real dates
// — and wrong about everything it omits. Its history routinely starts at the
// first professional move, so academy years, short spells and everything a
// lower-division player did before Transfermarkt noticed him were on screen from
// the career, and then disappeared the moment Transfermarkt answered. A player
// with a thin Transfermarkt record ended up with a *shorter* history than one it
// had never heard of.
//
// So its rows lead, and a prior row survives only where no Transfermarkt move
// covers that club in that stretch of years. Matched on the parent club, so a
// spell filed against "Bryne FK Yth." is not repeated beside the senior move.
function mergeTransfers(rows: PlayerTransfer[], prior: PlayerTransfer[]): PlayerTransfer[] {
  const key = (s: string) => normTeam(parentClub(String(s || '')));
  const yearOf = (t: PlayerTransfer) => seasonYear(t.joined) || seasonYear(t.date || '');
  const covered = (p: PlayerTransfer) => {
    const k = key(p.club);
    if (!k) return true;
    const start = seasonYear(p.joined);
    const end = seasonYear(p.departed) || start;
    return rows.some((t) => {
      // "Dortmund" and "Borussia Dortmund" are one club.
      const same = (c: string) => !!c && (key(c) === k || clubNameScore(c, p.club) >= 50);
      if (!same(t.club) && !same(t.from || '')) return false;
      const y = yearOf(t);
      // A club Transfermarkt names but neither side dates is taken as the same
      // spell: two undated rows for one club is a duplicate, not a return.
      if (!start || !y) return true;
      // A season either way. The career counts a season by its start year and
      // Transfermarkt files the move under the season it happened in, so the two
      // disagree by one whenever a player moved mid-season.
      return y >= start - 1 && y <= end + 1;
    });
  };
  const extra = prior.filter((p) => p.club && !covered(p));
  if (!extra.length) return rows;
  // Newest first, as both lists already are. Anything undated sinks to the
  // bottom rather than interleaving at year zero.
  return [...rows, ...extra].sort((a, b) => yearOf(b) - yearOf(a));
}

async function tmTransfers(id: string): Promise<PlayerTransfer[]> {
  const d = await tm<any>(`/players/${encodeURIComponent(id)}/transfers`);
  const rows: any[] = Array.isArray(d?.transfers) ? d.transfers : [];
  return rows
    .map((r): PlayerTransfer => ({
      // A move to nobody is still a move. Transfermarkt files a retirement, an
      // expired contract and a spell out of the game with an empty or dashed
      // destination, and dropping those rows was taking real events off the
      // history — a player's release read as though he had simply stopped
      // moving. Named plainly instead, and transferKind() below reads it.
      club: clubName(r?.clubTo?.name) || (clubName(r?.clubFrom?.name) ? 'Without club' : ''),
      from: clubName(r?.clubFrom?.name),
      // Transfermarkt serves a crest per club id, which is the only badge that
      // resolves for every row here: the name-based lookup misses abbreviations
      // like "Man Utd" and "Dep. A Coruna", and those were the rows drawing a
      // blank.
      badge: r?.clubTo?.id ? `${TM_CREST}/${r.clubTo.id}.png` : '',
      joined: String(r?.season || r?.date || ''),
      departed: '',
      kind: transferKind(clubName(r?.clubFrom?.name), clubName(r?.clubTo?.name) || 'Without club', r?.fee, r?.upcoming),
      fee: euros(r?.fee),
      date: String(r?.date || ''),
      feeValue: typeof r?.fee === 'number' ? r.fee : undefined,
      marketValue: typeof r?.marketValue === 'number' ? r.marketValue : undefined,
    }))
    // Only a row naming neither end is nothing at all.
    .filter((r) => r.club || r.from);
}

// Transfermarkt writes an unknown club as a dash, an empty string or a literal
// "-", and those were reaching the screen as a badge with no name beside it.
const clubName = (v: unknown): string => {
  const s = String(v ?? '').trim();
  return /^[-–—]*$/.test(s) ? '' : s;
};

export type MarketValuePoint = { date: string; age: string; club: string; value: number; label: string };

async function tmMarketValue(id: string): Promise<MarketValuePoint[]> {
  const d = await tm<any>(`/players/${encodeURIComponent(id)}/market_value`);
  const rows: any[] = Array.isArray(d?.marketValueHistory) ? d.marketValueHistory : [];
  return rows
    .map((r): MarketValuePoint => ({
      date: String(r?.date || ''),
      age: r?.age != null ? String(r.age) : '',
      club: String(r?.clubName || ''),
      value: Number(r?.marketValue) || 0,
      label: euros(r?.marketValue),
    }))
    .filter((r) => r.value > 0);
}

const yearsSince = (iso: string): string => {
  const born = new Date(iso);
  if (!isFinite(born.getTime())) return '';
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const m = now.getMonth() - born.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < born.getDate())) age--;
  return age > 0 && age < 70 ? String(age) : '';
};

export type PlayerFact = { label: string; value: string };
export type PlayerStat = { label: string; value: string };
export type PlayerMatch = {
  id: string;
  /** The side he played for in this match — his club, or his country. */
  team: string;
  teamId: string;
  opponent: string;
  opponentId: string;
  league: string;
  leagueId: string;
  /** Goals for his side and against it, as numbers (null before kick-off). */
  us: number | null;
  them: number | null;
  date: string;
  score: string;
  minutes: string;
  goals: number;
  assists: number;
  yellow: number;
  red: number;
  rating: string;
  motm: boolean;
  /** True when the player did not get on the pitch at all. */
  benched: boolean;
  /** Why, when it was not the bench: "Thigh injury", "Suspended". */
  absent?: string;
  /** 'W' | 'D' | 'L' from this player's side, or '' when unknown. */
  result: string;
  home: boolean;
  /** Crest and match link, for a match from a source without FotMob ids. */
  opponentLogo?: string;
  nav?: Nav;
  /**
   * Goals conceded by this player's side, and whether they kept it out
   * altogether. FotMob publishes neither per match, but it publishes the
   * scoreline and which side the player was on, and for a keeper who played the
   * full match those are the same fact — which is the number that says how his
   * afternoon went, where goals and assists say nothing at all.
   */
  conceded: number;
  cleanSheet: boolean;
};
export type PlayerSeason = {
  year: string;
  club: string;
  clubId: string;
  current: boolean;
  apps: string;
  goals: string;
  assists: string;
  rating: string;
  /** Crest, for a season from a source without FotMob club ids. */
  clubLogo?: string;
  /**
   * FotMob's handles for this season's per-competition stat pages, one per
   * tournament. The career list itself carries only goals and assists, so a
   * keeper's season-by-season clean sheets live behind these — see
   * keeperSeasons(). Empty for a season FotMob has no deep stats for.
   */
  entryIds?: string[];
};

/** A keeper's season, as the deep stat pages report it. */
export type KeeperSeason = { cleanSheets: number; conceded: number; saves: number };
// One competition inside a season — the Premier League line and the Champions
// League line under the same year, which is what a season total hides.
export type PlayerComp = {
  league: string;
  apps: string;
  goals: string;
  assists: string;
  rating: string;
  /** The stat page for this competition this season — a keeper's clean sheets
   *  and goals conceded live there (see keeperComps). */
  entryId?: string;
};
// FotMob's percentile ranking against players in the same role. 0.92 on "Shot
// attempts" means better than 92% of attacking midfielders and wingers.
export type PlayerTrait = { label: string; pct: number };
export type PlayerTrophy = { club: string; league: string; won: string[]; runnerUp: string[] };

export type PlayerView = {
  /** Where the club link goes when the club has no FotMob id (a Flashscore page). */
  teamNav?: Nav;
  id: string;
  name: string;
  /**
   * A goalkeeper's page is a different page. Goals and assists are the wrong
   * numbers for him — they are zero for a career — and clean sheets and goals
   * conceded are the right ones. Set from FotMob's own position label, and from
   * the team sheet's when no directory named a position.
   */
  keeper: boolean;
  photo: string;
  /** Second image to try when `photo` 404s — the two buckets are thin in
   *  different places, so between them most professionals have a face. */
  photoAlt: string;
  teamName: string;
  teamId: string;
  teamColor: string;
  position: string;
  altPositions: string;
  shirt: string;
  facts: PlayerFact[];
  flag: string;
  country: string;
  status: string;
  injury: string;
  leagueName: string;
  season: string;
  stats: PlayerStat[];
  rating: string;
  comps: PlayerComp[];
  traitsTitle: string;
  traits: PlayerTrait[];
  recent: PlayerMatch[];
  seasons: PlayerSeason[];
  international: PlayerSeason[];
  careerTotal: { apps: number; goals: number; assists: number };
  trophies: PlayerTrophy[];
  transfers: PlayerTransfer[];
  /**
   * What each directory actually said, kept only when none of them answered.
   *
   * A profile carrying nothing but the team sheet looks identical whether the
   * player is genuinely unknown to all five directories or the phone could not
   * reach them — and those need opposite responses from whoever is looking at
   * it. The screen prints these under the "only team-sheet details" card.
   */
  notes?: LookupNote[];
  /** A sentence on who the player is, from Wikipedia. */
  bio: string;
  /** This season's full stat sheet for the main competition (FotMob). */
  deep?: SeasonDeep | null;
  /** Every season and competition a stat sheet exists for, newest first. */
  deepEntries?: DeepEntry[];
  /** Market value over time, oldest first. Transfermarkt only. */
  marketHistory: MarketValuePoint[];
  /**
   * How each club spell was joined, as FotMob publishes it — keyed
   * `${startYear}|${normalised club}`.
   *
   * This is the one place in any of the five sources that *states* whether a move
   * was a loan instead of leaving it to be deduced from fees. Everything else
   * here is inference and gets it wrong at the edges.
   */
  moveTypes: Record<string, string>;
  /** Which directories actually answered — shown at the foot of the screen. */
  sources: string[];
};

const num = (v: any): number => {
  const n = Number(v);
  return isFinite(n) ? n : 0;
};

// `playerInformation` is a list of labelled boxes rather than fields, and each
// box carries both a machine key and a pre-formatted fallback string. The
// fallback is what FotMob's own site prints, so it is what gets used — building
// "178 cm" out of the number would only reimplement it worse.
const infoOf = (d: any, translationKey: string): string => {
  for (const row of d?.playerInformation || []) {
    if (row?.translationKey !== translationKey) continue;
    const v = row.value || {};
    return String(v.fallback ?? v.numberValue ?? '') || '';
  }
  return '';
};

// Whether this is a goalkeeper, from whatever names the position.
//
// FotMob says "keeper_long"/"Keeper", ESPN's roster says "Goalkeeper", and a
// team sheet says "GK" or "G". All of them mean the same man and none of them
// agrees on the word.
export const isKeeper = (...words: string[]): boolean =>
  words.some((w) => /^(gk|g|kp)$/i.test(String(w || '').trim()) || /keeper|portero|goali/i.test(String(w || '')));

const statOf = (d: any, id: string): string => {
  for (const s of d?.mainLeague?.stats || []) {
    if (s?.localizedTitleId === id) return String(s.value ?? '');
  }
  return '';
};

// Win, draw or loss from this player's point of view.
const resultOf = (m: any): string => {
  const h = Number(m?.homeScore), a = Number(m?.awayScore);
  if (!isFinite(h) || !isFinite(a)) return '';
  if (h === a) return 'D';
  const homeWon = h > a;
  return m?.isHomeTeam === homeWon ? 'W' : 'L';
};

const dmy = (utc: string): string => {
  const t = new Date(utc);
  if (!isFinite(t.getTime())) return '';
  return `${t.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getMonth()]}`;
};

// senior, youth and national-team spells together — a loan can be filed under
// any of them.
const career_ALL = (d: any): Record<string, any> => d?.careerHistory?.careerItems || {};

/** The full profile for a FotMob player id. */
export async function loadPlayer(id: string): Promise<PlayerView> {
  const d = await get<any>(`/playerData?id=${encodeURIComponent(id)}`);

  const country = infoOf(d, 'country_sentencecase');
  const facts: PlayerFact[] = [];
  const push = (label: string, value: string) => { if (value) facts.push({ label, value }); };
  push('Age', infoOf(d, 'age_sentencecase'));
  push('Nationality', country);
  push('Height', infoOf(d, 'height_sentencecase'));
  push('Preferred foot', infoOf(d, 'preferred_foot'));
  push('Market value', infoOf(d, 'transfer_value'));
  push('Contract until', d?.contractEnd?.utcTime ? String(new Date(d.contractEnd.utcTime).getFullYear()) : '');

  // The season card. Only the numbers FotMob actually published for this player's
  // main competition — a winger with no clean sheets should not get an empty box
  // saying so.
  //
  // And a keeper gets his own four. FotMob already publishes clean sheets and
  // goals conceded for keepers in exactly the place it publishes goals and
  // assists for everyone else, so the card was drawing "Goals 0, Assists 0" for
  // a man who had kept fourteen clean sheets, with the real numbers sitting
  // unread in the same response.
  const keeper = isKeeper(String(d?.positionDescription?.primaryPosition?.key || ''), String(d?.positionDescription?.primaryPosition?.label || ''));
  const stats: PlayerStat[] = [];
  const stat = (label: string, id2: string) => { const v = statOf(d, id2); if (v !== '') stats.push({ label, value: v }); };
  stat('Matches', 'matches_uppercase');
  if (keeper) {
    stat('Clean sheets', 'clean_sheet_title');
    stat('Goals conceded', 'goals_conceded');
    stat('Saves', 'saves');
  } else {
    stat('Goals', 'goals');
    stat('Assists', 'assists');
  }
  stat('Minutes', 'minutes_played');

  // FotMob returns the player's whole season here — 70 matches for a first-choice
  // starter. The card is a glance at recent form, so it gets the last dozen and
  // the Career tab covers the rest.
  const recent: PlayerMatch[] = (d?.recentMatches || []).slice(0, 12).map((m: any): PlayerMatch => {
    // A player who did not get on the pitch has no minutes, no rating and no
    // contribution — and FotMob still sends a `ratingProps` of 0 for them, which
    // was being printed as a red 0.0 next to the words "Unused substitute". Two
    // statements of the same fact, one of them wrong. Nothing is derived from a
    // match that was not played.
    const played = !!m.playedInMatch && num(m.minutesPlayed) > 0;
    const rating = played ? String(m?.ratingProps?.rating ?? '') : '';
    return {
      id: String(m.id || ''),
      team: String(m.teamName || ''),
      teamId: String(m.teamId || ''),
      opponent: String(m.opponentTeamName || ''),
      opponentId: String(m.opponentTeamId || ''),
      league: String(m.leagueName || ''),
      leagueId: String(m.leagueId || ''),
      us: m.homeScore == null ? null : num(m.isHomeTeam ? m.homeScore : m.awayScore),
      them: m.awayScore == null ? null : num(m.isHomeTeam ? m.awayScore : m.homeScore),
      date: dmy(m?.matchDate?.utcTime || ''),
      // Which way round the score goes depends on which side the player was on;
      // showing the raw home-away pair made a 3-0 win look like a 0-3 loss half
      // the time.
      score: m.isHomeTeam ? `${m.homeScore ?? '-'}-${m.awayScore ?? '-'}` : `${m.awayScore ?? '-'}-${m.homeScore ?? '-'}`,
      result: resultOf(m),
      home: !!m.isHomeTeam,
      minutes: played ? `${num(m.minutesPlayed)}'` : '',
      conceded: played ? num(m.isHomeTeam ? m.awayScore : m.homeScore) : 0,
      // Only a full match is a clean sheet for the man who played it. A keeper
      // brought on at 80 minutes with the score at 0-0 did not keep one.
      cleanSheet: played && num(m.minutesPlayed) >= 90 && num(m.isHomeTeam ? m.awayScore : m.homeScore) === 0,
      goals: played ? num(m.goals) : 0,
      assists: played ? num(m.assists) : 0,
      yellow: played ? num(m.yellowCards) : 0,
      red: played ? num(m.redCards) : 0,
      rating: rating && parseFloat(rating) > 0 ? rating : '',
      motm: played && !!m.playerOfTheMatch,
      benched: !played,
    };
  });

  // Season name → the stat-page handles for the competitions inside it. A season
  // is usually one entry (a league) and sometimes several (a league and a cup).
  const entriesBySeason = new Map<string, string[]>();
  for (const row of d?.statSeasons || []) {
    const year = String(row?.seasonName || '');
    if (!year) continue;
    const ids = (row?.tournaments || [])
      .filter((t: any) => t?.hasDeepStats && t?.entryId)
      .map((t: any) => String(t.entryId));
    if (ids.length) entriesBySeason.set(year, ids);
  }

  const seasonRows = (entries: any[]): PlayerSeason[] =>
    (entries || []).map((s: any, i: number): PlayerSeason => ({
      year: String(s.seasonName || ''),
      club: String(s.team || ''),
      clubId: String(s.teamId || ''),
      current: i === 0,
      apps: String(s.appearances ?? '0'),
      goals: String(s.goals ?? '0'),
      assists: String(s.assists ?? '0'),
      rating: String(s?.rating?.rating ?? ''),
      entryIds: entriesBySeason.get(String(s.seasonName || '')) || [],
    }));

  // FotMob's own words for how each spell began. `localizationKey` is the stable
  // machine value; `text` is the English rendering of it.
  const moveTypes: Record<string, string> = {};
  for (const group of Object.values(career_ALL(d))) {
    for (const e of (group as any)?.seasonEntries || []) {
      const key = String(e?.transferType?.localizationKey || '');
      if (!key || !e?.team) continue;
      moveTypes[`${seasonYear(String(e.seasonName || ''))}|${normTeam(parentClub(String(e.team)))}`] = key;
    }
  }

  const career = d?.careerHistory?.careerItems || {};
  const senior = career.senior?.seasonEntries || [];
  const seasons = seasonRows(senior);
  const international = seasonRows(career['national team']?.seasonEntries || []);

  const careerTotal = seasons.reduce(
    (acc, s) => ({ apps: acc.apps + num(s.apps), goals: acc.goals + num(s.goals), assists: acc.assists + num(s.assists) }),
    { apps: 0, goals: 0, assists: 0 }
  );

  // The current season split by competition. A striker's 14 goals mean something
  // different when 11 of them are in a cup — the single season total that used to
  // be the only thing here cannot say so.
  // This season's stat pages, by league: the summary row names a competition
  // by its league id, the stat-season list by the same number as tournamentId.
  const thisSeasonEntries = new Map<string, string>();
  for (const t of (d?.statSeasons || [])[0]?.tournaments || []) {
    if (t?.hasDeepStats && t?.entryId) thisSeasonEntries.set(String(t.tournamentId), String(t.entryId));
  }
  const comps: PlayerComp[] = (senior[0]?.tournamentStats || [])
    .filter((c: any) => num(c.appearances) > 0)
    .map((c: any): PlayerComp => ({
      league: String(c.leagueName || ''),
      apps: String(c.appearances ?? '0'),
      goals: c.goals == null ? '' : String(c.goals),
      assists: c.assists == null ? '' : String(c.assists),
      rating: String(c?.rating?.rating ?? ''),
      entryId: thisSeasonEntries.get(String(c.leagueId)),
    }));

  const traits: PlayerTrait[] = (d?.traits?.items || [])
    .filter((t: any) => typeof t?.value === 'number')
    .map((t: any): PlayerTrait => ({ label: String(t.title || ''), pct: Math.round(Number(t.value) * 100) }));

  // Every trophy, flattened out of the club-then-competition tree FotMob nests
  // them in, and ordered by how many times it was won.
  const trophies: PlayerTrophy[] = [];
  for (const club of d?.trophies?.playerTrophies || []) {
    for (const tour of club?.tournaments || []) {
      const won = (tour?.seasonsWon || []).map(String);
      const runnerUp = (tour?.seasonsRunnerUp || []).map(String);
      if (!won.length && !runnerUp.length) continue;
      trophies.push({ club: String(club.teamName || ''), league: String(tour.leagueName || ''), won, runnerUp });
    }
  }
  trophies.sort((a, b) => b.won.length - a.won.length || a.league.localeCompare(b.league));

  const alt = (d?.positionDescription?.nonPrimaryPositions || [])
    .map((p: any) => String(p?.label || '')).filter(Boolean).join(' · ');

  return {
    id: String(d?.id || id),
    name: String(d?.name || ''),
    keeper,
    photo: `${PHOTO}/${d?.id || id}.png`,
    photoAlt: '',
    teamName: String(d?.primaryTeam?.teamName || ''),
    teamId: String(d?.primaryTeam?.teamId || ''),
    teamColor: String(d?.primaryTeam?.teamColors?.color || '#1450C4'),
    position: String(d?.positionDescription?.primaryPosition?.label || ''),
    altPositions: alt,
    shirt: infoOf(d, 'shirt'),
    facts,
    flag: flagForCountry(String(d?.playerInformation?.find?.((r: any) => r?.countryCode)?.countryCode || '')) || '',
    country,
    status: String(d?.status || ''),
    injury: String(d?.injuryInformation?.expectedReturn?.fallback || d?.injuryInformation?.injury?.fallback || ''),
    leagueName: String(d?.mainLeague?.leagueName || ''),
    season: String(d?.mainLeague?.season || ''),
    stats,
    rating: statOf(d, 'rating'),
    comps,
    traitsTitle: String(d?.traits?.title || ''),
    traits,
    recent,
    seasons,
    international,
    careerTotal,
    trophies,
    transfers: [],
    bio: '',
    marketHistory: [],
    deep: parseDeep(d?.firstSeasonStats),
    deepEntries: deepEntriesOf(d),
    moveTypes,
    sources: ['FotMob'],
  };
}

export const playerTeamLogo = (teamId: string) => (teamId ? `${TEAM}/${teamId}_large.png` : '');

// A keeper's clean sheets, season by season.
//
// The career list FotMob sends with a profile carries goals and assists and
// nothing else, which for a keeper is two columns of zeroes down a whole career.
// The numbers that describe his seasons — clean sheets, goals conceded, saves —
// are published, but one page per season per competition:
//
//   /playerStats?playerId=683762&seasonId=1-0
//
// That is a request per line of the table, so it is not part of loading a
// profile. The Career tab asks for it when it is opened, oldest lines last, and
// the table fills in as the answers arrive. Everything is best-effort: a season
// that does not answer keeps its dash.
const KEEPER_SEASON_CAP = 14;

export async function keeperSeasons(
  playerId: string,
  seasons: PlayerSeason[],
  onRow: (year: string, s: KeeperSeason) => void
): Promise<void> {
  if (!playerId) return;
  for (const season of seasons.slice(0, KEEPER_SEASON_CAP)) {
    const ids = season.entryIds || [];
    if (!ids.length) continue;
    const total: KeeperSeason = { cleanSheets: 0, conceded: 0, saves: 0 };
    let answered = false;
    // A season's competitions are summed: the league line and the cup line are
    // one season on this table, the same way its appearances already are.
    for (const entry of ids) {
      try {
        const d = await get<any>(`/playerStats?playerId=${encodeURIComponent(playerId)}&seasonId=${encodeURIComponent(entry)}`);
        if (!d) continue;
        const found = deepStats(d);
        if (!found) continue;
        answered = true;
        total.cleanSheets += found.cleanSheets;
        total.conceded += found.conceded;
        total.saves += found.saves;
      } catch {
        // One season failing is one dash, not a broken table.
      }
    }
    if (answered) onRow(season.year, total);
  }
}

/**
 * A keeper's clean sheets and goals conceded for each competition this season,
 * from the same stat pages keeperSeasons reads — one request per competition,
 * asked for only on a keeper's profile, filling in as they answer.
 */
export async function keeperComps(
  playerId: string,
  comps: PlayerComp[],
  onRow: (league: string, s: KeeperSeason) => void
): Promise<void> {
  if (!playerId) return;
  for (const c of comps) {
    if (!c.entryId) continue;
    try {
      const d = await get<any>(`/playerStats?playerId=${encodeURIComponent(playerId)}&seasonId=${encodeURIComponent(c.entryId)}`);
      const found = d ? deepStats(d) : null;
      if (found) onRow(c.league, found);
    } catch {
      // That competition keeps its dash.
    }
  }
}

// The stat pages nest their numbers a few levels down and the shape has moved
// before, so this walks for the keys rather than reaching through it. Both
// "clean_sheet_title" and "clean_sheet_team_title" appear, depending on which
// block the value came out of.
// The season sheet. FotMob publishes, per player per competition per season,
// the same grouped sheet a score app shows: a headline row (matches, minutes,
// rating, goals…) and sections — shooting, passing, possession, defending,
// discipline, physical — each number with its per-90 value and its percentile
// against players in the same position in that competition.

export type DeepStat = {
  key: string;
  title: string;
  value: string;
  per90: number;
  /** Percentile 0–100 for the total, and for the per-90 rate. */
  pct: number;
  pct90: number;
  format: 'number' | 'fraction' | 'percent' | 'kph' | 'meter' | string;
};
export type DeepGroup = { id: string; title: string; items: DeepStat[] };
export type DeepShot = {
  x: number; y: number;
  goal: boolean; onTarget: boolean; blocked: boolean;
  xg: number; min: number;
  foot: string; situation: string;
  opponent: string;
};
/** A shot a keeper faced, where it crossed his goal line (metres: y across 0–68, z up). */
export type FacedShot = { y: number; z: number; goal: boolean; xgot: number; min: number; opponent: string; shooter: string };
export type SeasonDeep = {
  top: DeepStat[];
  groups: DeepGroup[];
  shots: DeepShot[];
  /** Every touch this season, 105 × 68, attacking towards x = 105. */
  heat: { x: number; y: number }[];
  faced: FacedShot[];
};
export type DeepEntry = { entryId: string; season: string; league: string; leagueId: string };

const fin = (v: unknown): number => { const n = Number(v); return isFinite(n) ? n : 0; };

const deepItem = (i: any): DeepStat | null => {
  const title = String(i?.title || '').trim();
  const value = String(i?.statValue ?? '').trim();
  if (!title || value === '' || value === 'null') return null;
  return {
    key: String(i?.localizedTitleId || title),
    title,
    value,
    per90: fin(i?.per90),
    pct: Math.round(fin(i?.percentileRank)),
    pct90: Math.round(fin(i?.percentileRankPer90)),
    format: String(i?.statFormat || 'number'),
  };
};

export function parseDeep(f: any): SeasonDeep | null {
  if (!f || typeof f !== 'object') return null;
  const top = (f?.topStatCard?.items || []).map(deepItem).filter(Boolean) as DeepStat[];
  const groups: DeepGroup[] = (f?.statsSection?.items || [])
    .map((g: any): DeepGroup => ({
      id: String(g?.localizedTitleId || g?.title || ''),
      title: String(g?.title || ''),
      items: (g?.items || []).map(deepItem).filter(Boolean) as DeepStat[],
    }))
    .filter((g: DeepGroup) => g.title && g.items.length);
  // The physical numbers are context, not performance: they go last.
  groups.sort((a, b) => Number(/physical/.test(a.id)) - Number(/physical/.test(b.id)));
  const shots: DeepShot[] = (f?.shotmap || [])
    .filter((s: any) => isFinite(Number(s?.x)) && isFinite(Number(s?.y)) && !s?.isOwnGoal)
    .map((s: any): DeepShot => ({
      x: fin(s.x), y: fin(s.y),
      goal: s.eventType === 'Goal',
      // FotMob marks a blocked shot as on target; a score app does not count it.
      onTarget: s.eventType === 'Goal' || (!!s.isOnTarget && !s.isBlocked),
      blocked: !!s.isBlocked,
      xg: fin(s.expectedGoals),
      min: fin(s.min),
      foot: String(s.shotType || ''),
      situation: String(s.situation || ''),
      opponent: String(s.teamId === s.homeTeamId ? s.awayTeamName : s.homeTeamName || ''),
    }));
  const heat = (f?.heatmap?.coordinates || [])
    .map((c: any) => ({ x: Number(c?.x), y: Number(c?.y) }))
    .filter((c: { x: number; y: number }) => isFinite(c.x) && isFinite(c.y));
  // Shots on target the keeper faced, at the point they crossed his line.
  const faced: FacedShot[] = (f?.keeperShotmap || [])
    .filter((s: any) => isFinite(Number(s?.goalCrossedY)) && isFinite(Number(s?.goalCrossedZ)) && (s?.isOnTarget || s?.eventType === 'Goal') && !s?.isBlocked)
    .map((s: any): FacedShot => ({
      y: fin(s.goalCrossedY), z: fin(s.goalCrossedZ),
      goal: s.eventType === 'Goal',
      xgot: fin(s.expectedGoalsOnTarget),
      min: fin(s.min),
      shooter: String(s.playerName || ''),
      opponent: String(s.teamId === s.homeTeamId ? s.homeTeamName : s.awayTeamName || ''),
    }));
  if (!top.length && !groups.length) return null;
  return { top, groups, shots, heat, faced };
}

function deepEntriesOf(d: any): DeepEntry[] {
  const out: DeepEntry[] = [];
  for (const row of d?.statSeasons || []) {
    for (const t of row?.tournaments || []) {
      if (!t?.hasDeepStats || !t?.entryId) continue;
      out.push({ entryId: String(t.entryId), season: String(row.seasonName || ''), league: String(t.name || ''), leagueId: String(t.tournamentId || '') });
    }
  }
  return out;
}

/** The season sheet for one competition-season (an entry from deepEntries). */
export async function loadSeasonDeep(playerId: string, entryId: string): Promise<SeasonDeep | null> {
  if (!playerId || !entryId) return null;
  try {
    return parseDeep(await get<any>(`/playerStats?playerId=${encodeURIComponent(playerId)}&seasonId=${encodeURIComponent(entryId)}`));
  } catch {
    return null;
  }
}

function deepStats(d: any): KeeperSeason | null {
  const want: Record<string, keyof KeeperSeason> = {
    clean_sheet_title: 'cleanSheets',
    clean_sheet_team_title: 'cleanSheets',
    goals_conceded: 'conceded',
    saves: 'saves',
  };
  const out: KeeperSeason = { cleanSheets: 0, conceded: 0, saves: 0 };
  let any = false;
  const seen = new Set<string>();
  const walk = (n: any) => {
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (!n || typeof n !== 'object') return;
    const key = String(n.localizedTitleId || '');
    const field = want[key];
    // Each number once: the same stat appears in the top card and again in the
    // section below it, and adding both doubled every total.
    if (field && !seen.has(field)) {
      const v = Number(String(n.statValue ?? n.value ?? '').replace(/[^0-9.]/g, ''));
      if (isFinite(v)) { out[field] = v; seen.add(field); any = true; }
    }
    for (const v of Object.values(n)) walk(v);
  };
  walk(d);
  return any ? out : null;
}

const blank = (): PlayerView => ({
  id: '', name: '', keeper: false, photo: '', photoAlt: '', teamName: '', teamId: '', teamColor: '#1450C4',
  position: '', altPositions: '', shirt: '', facts: [], flag: '', country: '', status: '', injury: '',
  leagueName: '', season: '', stats: [], rating: '', comps: [], traitsTitle: '', traits: [],
  recent: [], seasons: [], international: [], careerTotal: { apps: 0, goals: 0, assists: 0 },
  trophies: [], transfers: [], bio: '', marketHistory: [], moveTypes: {}, sources: [],
});

const hasFact = (facts: PlayerFact[], label: string) => facts.some((f) => f.label === label);

// The career as a list of club spells, newest first, derived from FotMob's
// season-by-season history.
//
// TheSportsDB's `formerteams` was the only source of this and it is a poor one:
// the rows arrive in no particular order, carry a year at best, and include youth
// and reserve sides interleaved with the senior career. Sorting them by joining
// year was not enough because most rows have no year at all, so everything
// without one collapsed to the bottom in arbitrary order.
//
// FotMob's career list is already ordered by season and names the club for each,
// so consecutive seasons at one club collapse into a spell with a real span. That
// gives the ordering; TheSportsDB then supplies the move type and Transfermarkt
// the fee, matched on club name.
function spellsFromCareer(seasons: PlayerSeason[]): PlayerTransfer[] {
  const out: PlayerTransfer[] = [];
  for (const s of seasons) {
    if (!s.club) continue;
    const open = out[out.length - 1];
    if (open && normTeam(open.club) === normTeam(s.club)) {
      // Seasons run newest-first, so each further one extends the spell backwards.
      open.joined = s.year;
      continue;
    }
    out.push({ club: s.club, badge: '', joined: s.year, departed: s.year, kind: '' });
  }
  // A spell's span reads "joined – left"; a single season shows once rather than
  // as a range of itself.
  for (const sp of out) if (sp.joined === sp.departed) sp.departed = '';
  return out;
}

const seasonStart = (v: string): number => {
  const m = String(v || '').match(/(\d{4})/);
  return m ? Number(m[1]) : 0;
};

// Why a lookup produced nothing.
//
// Every directory here swallows its own errors and answers `null`, which made a
// dead network indistinguishable from a player nobody has heard of — both ended
// on the same "no profile available" card, and there was no way to tell which
// from outside. Each attempt now records what actually happened, and the screen
// prints it when the lookup comes back empty.
export type LookupNote = { source: string; outcome: string };

const note = (log: LookupNote[], source: string, e: unknown) => {
  const msg = String((e as any)?.message || e || '');
  log.push({
    source,
    outcome: /abort/i.test(msg) ? 'timed out'
      : /network|fetch/i.test(msg) ? 'unreachable'
      : msg || 'no match',
  });
};

/** Set by the last lookup, for the screen to show when nothing was found. */
export let lastLookup: LookupNote[] = [];

/**
 * Name → profile, from both directories at once.
 *
 * They are asked in parallel and neither is required: FotMob supplies the stats,
 * the career and the honours, TheSportsDB the photo, the birth date and the
 * transfer history, and each fills whatever the other is missing. If only one
 * answers the page is thinner but every line on it is still real — which is the
 * whole reason there are two.
 *
 * Returns null only when neither directory recognises the player. The caller must
 * not invent a profile in that case.
 */
/**
 * What the lineup that linked here already knew. Passed through so the profile
 * always has something real on it.
 *
 * This is the floor, and it matters more than it looks: Flashscore listed 976 of
 * today's 1220 fixtures, its lineups carry no player id, and the names on them
 * are often a bare surname. No name-indexed directory can resolve "Saka" on its
 * own, so every one of those taps used to end on "no profile available" — while
 * the match screen behind it was already showing that player's photograph,
 * nationality, shirt number and rating. Handing those over costs nothing and
 * means the page is never empty.
 */
export type PlayerSeed = {
  name?: string; club?: string; shirt?: string; position?: string;
  photo?: string; country?: string; flag?: string;
  /**
   * The competition the linking match was in. Needed because the club name on
   * its own does not say which squad this is — ESPN calls the WSL side
   * "Brighton & Hove Albion", exactly like the men's team, and only the
   * competition says otherwise. rowTier() reads the pair.
   */
  league?: string;
  /** This player's line from the match that linked here. */
  rating?: string; goals?: number; assists?: number;
};


// resolved profiles
//
// A profile costs 9.2 requests and 3.6 seconds to assemble (measured over real
// lineups on 2026-08-24), so it is worth keeping once built. data/playerwarm.ts
// fills this in the background for the squads the user is most likely to open,
// and app/player.tsx paints from it on the first frame.
//
// Keyed on what the link actually carried, because that is all the screen knows
// before the lookup runs: the provider's player id when there is one, otherwise
// the name and the club.
const profiles = new Map<string, PlayerView>();
const PROFILE_CAP = 600;

export const profileKey = (name: string, club?: string, pid?: string): string =>
  pid ? `id:${pid}` : `${normName(name)}|${normTeam(String(club || ''))}`;

export const cachedProfile = (key: string): PlayerView | undefined => profiles.get(key);

export function rememberProfile(key: string, view: PlayerView) {
  if (!key || !view) return;
  // A thinner answer never replaces a fuller one.
  //
  // The background warmer runs while the user reads, and the directories behind
  // it fail independently — Transfermarkt in particular is a free host that
  // rate-limits under exactly the kind of steady load a warmer produces. A
  // profile assembled during one of those refusals has no fees, no loan labels
  // and no market history, and caching it over a complete one meant the screen
  // then showed the poorer version for the rest of the session.
  const had = profiles.get(key);
  if (had && had.sources.length > view.sources.length) return;
  // A profile does not go stale in a session, so this is a plain cap rather than
  // a TTL: oldest out when it fills.
  if (profiles.size >= PROFILE_CAP) {
    const oldest = profiles.keys().next().value;
    if (oldest !== undefined) profiles.delete(oldest);
  }
  profiles.set(key, view);
}

/** Did every enabled directory answer for this one? */
export const profileIsComplete = (v: PlayerView): boolean =>
  !USE_TRANSFERMARKT || v.sources.includes('Transfermarkt');


// One lookup per player, however many callers want it.
//
// The tap that opens a profile starts the fetch (see go() in components/ui.tsx)
// and the screen that mounts a moment later asks for the same player. Without
// this they were two independent passes over five directories; now the second
// joins the first's promise, so the screen is waiting on work already a few
// hundred milliseconds along rather than starting again from nothing.
const pending = new Map<string, Promise<PlayerView | null>>();

// The page as soon as there is one.
//
// Transfermarkt is the last thing asked and the slowest to answer, and all it adds
// is fees and a value history. The season, the matches and the career are known
// seconds earlier, so they are handed over then and the rest arrives into them.
const early = new Map<string, PlayerView>();
const earlyListeners = new Map<string, Set<(v: PlayerView) => void>>();

export function onEarlyProfile(key: string, fn: (v: PlayerView) => void): () => void {
  const now = early.get(key);
  if (now) fn(now);
  const set = earlyListeners.get(key) || new Set();
  set.add(fn);
  earlyListeners.set(key, set);
  return () => { set.delete(fn); if (!set.size) earlyListeners.delete(key); };
}

function showEarly(key: string, view: PlayerView) {
  early.set(key, view);
  earlyListeners.get(key)?.forEach((fn) => fn(view));
}

export function playerByName(
  name: string,
  teamHint?: string,
  full?: string,
  pid?: string,
  seed?: PlayerSeed
): Promise<PlayerView | null> {
  const key = profileKey(name, teamHint, pid);
  const already = pending.get(key);
  if (already) return already;
  const run = resolveProfile(name, teamHint, full, pid, seed)
    .finally(() => { pending.delete(key); early.delete(key); });
  pending.set(key, run);
  return run;
}

/**
 * Begin resolving a profile without waiting for it. Called the instant a player
 * is tapped, so the screen opens onto work already in flight.
 */
export function warmProfile(name: string, teamHint?: string, full?: string, pid?: string, seed?: PlayerSeed) {
  if (!name) return;
  if (cachedProfile(profileKey(name, teamHint, pid))) return;
  void playerByName(name, teamHint, full, pid, seed).catch(() => {});
}

/**
 * A player's page from Flashscore — the only profile most players below the top
 * divisions have anywhere this app can reach. FotMob has no lineups at all for a
 * league like the Albanian top flight, so its search for a name Flashscore lined
 * up found nobody, or a namesake.
 */
function fsPlayerView(p: FsPlayer, seed?: PlayerSeed): PlayerView {
  const out = blank();
  out.id = `fs:${p.path}`;
  out.sources = ['Flashscore'];
  out.name = p.name;
  out.keeper = p.keeper;
  out.injury = p.injury;
  out.photo = p.photo;
  out.photoAlt = seed?.photo || '';
  out.teamName = p.teamName;
  out.teamNav = p.teamPath ? ({ type: 'team', id: `fst:${p.teamPath}` } as Nav) : undefined;
  out.position = p.position;
  out.shirt = seed?.shirt != null ? String(seed.shirt) : '';
  out.country = p.country;
  out.flag = flagForCountry(p.country) || '';
  if (p.age) out.facts.push({ label: 'Age', value: p.age });
  if (p.born) {
    const [y, m, d] = p.born.split('-');
    out.facts.push({ label: 'Born', value: `${Number(d)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}` });
  }
  if (p.country) out.facts.push({ label: 'Nationality', value: p.country });
  if (p.position) out.facts.push({ label: 'Position', value: p.position });
  if (p.marketValue) out.facts.push({ label: 'Market value', value: p.marketValue });

  const now = p.league[0];
  const season = now?.season || '';
  out.season = season;
  out.leagueName = now?.competition || '';
  const thisSeason = [...p.league, ...p.cups, ...p.international].filter((r) => r.season === season || r.season === season.replace('/', '-'));
  // The card is headed with the league, so it counts the league; the cups are in
  // the competition list under it.
  const inLeague = p.league.filter((r) => r.season === season && r.competition === out.leagueName);
  const sum = (k: 'apps' | 'goals' | 'assists' | 'yellow' | 'red') => inLeague.reduce((a, r) => a + r[k], 0);
  if (thisSeason.length) {
    out.stats = [
      { label: 'Matches', value: String(sum('apps')) },
      { label: 'Goals', value: String(sum('goals')) },
      { label: 'Assists', value: String(sum('assists')) },
      { label: 'Yellow cards', value: String(sum('yellow')) },
      { label: 'Red cards', value: String(sum('red')) },
    ];
    out.comps = thisSeason.map((r) => ({ league: r.competition, apps: String(r.apps), goals: String(r.goals), assists: String(r.assists), rating: r.rating }));
  }
  out.recent = p.recent.map((m) => {
    const us = m.mineHome ? m.homeScore : m.awayScore;
    const them = m.mineHome ? m.awayScore : m.homeScore;
    const d = m.at ? new Date(m.at) : null;
    return {
      id: m.id,
      team: m.mineHome ? m.home : m.away, teamId: '',
      opponent: m.mineHome ? m.away : m.home, opponentId: '',
      opponentLogo: m.mineHome ? m.awayLogo : m.homeLogo,
      nav: d ? ({ type: 'match', id: `fs:${fsYmd(d)}:${m.id}` } as Nav) : undefined,
      league: m.competition, leagueId: '',
      us, them,
      date: d ? `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}` : m.date,
      score: us != null && them != null ? `${us}-${them}` : '',
      minutes: m.minutes ? `${m.minutes}'` : '',
      goals: m.goals, assists: m.assists, yellow: m.yellow, red: m.red,
      rating: m.rating, motm: false, benched: !m.minutes || m.minutes === '0',
      absent: m.absent || undefined,
      result: m.result, home: m.mineHome,
      conceded: them ?? 0, cleanSheet: them === 0,
    };
  });
  // The career, one row per season and club — league, cups and continental
  // matches added together, the way a career table is read.
  const bySeason = new Map<string, PlayerSeason>();
  // A row without a badge borrows it from the same club elsewhere on the page.
  const badge = new Map<string, string>();
  for (const x of p.transfers) if (x.to && x.toLogo) badge.set(x.to, x.toLogo);
  for (const x of [...p.league, ...p.cups, ...p.international]) if (x.teamLogo) badge.set(x.team, x.teamLogo);
  for (const r of [...p.league, ...p.cups, ...p.international]) {
    const key = `${r.season}|${r.team}`;
    const s = bySeason.get(key) || { year: r.season, club: r.team, clubId: '', clubLogo: r.teamLogo || badge.get(r.team) || '', current: r.season === season, apps: '0', goals: '0', assists: '0', rating: '' };
    s.apps = String(Number(s.apps) + r.apps);
    s.goals = String(Number(s.goals) + r.goals);
    s.assists = String(Number(s.assists) + r.assists);
    bySeason.set(key, s);
  }
  // Club and country are two careers, each newest first. The feed files a super
  // cup after every league season, which read 2016, 2026, 2024.
  const newest = (a: PlayerSeason, b: PlayerSeason) => b.year.localeCompare(a.year);
  const all = [...bySeason.values()];
  out.seasons = all.filter((s) => !nationalFlag(s.club)).sort(newest);
  out.international = all.filter((s) => !!nationalFlag(s.club)).sort(newest);
  const add = (k: 'apps' | 'goals' | 'assists') => out.seasons.reduce((n, s) => n + (Number(s[k]) || 0), 0);
  out.careerTotal = { apps: add('apps'), goals: add('goals'), assists: add('assists') };
  out.transfers = p.transfers.map((t) => ({ club: t.to, from: t.from, badge: t.toLogo, joined: t.date.slice(-4), departed: '', kind: t.kind, fee: t.fee, date: t.date }));
  return out;
}

/** The Flashscore profile for a name with no id — same club, or nothing. */
async function fsPlayerByName(name: string, club: string): Promise<FsPlayer | null> {
  const parsed = parseName(name);
  const hits = await fsSearchPlayer(parsed.surname || name);
  const want = normName(name);
  const sameClub = (t: string) => !club || !t || clubNameScore(t, club) > 0;
  // Flashscore files a player surname first; `display` is the name as spoken.
  const named = hits.filter((h) => sameClub(h.team));
  // Two men with one surname at one club — the initial has to agree.
  const first = parsed.whole.split(' ')[0] || '';
  const initialOk = (h: { display: string }) => {
    if (!first || first === parsed.surname) return true;
    return normName(h.display).split(' ').some((w) => w.startsWith(first.charAt(0)));
  };
  const hit = named.find((h) => normName(h.display) === want || normName(h.name) === want)
    || named.find((h) => !!parsed.surname && normName(h.name).includes(normName(parsed.surname)) && !!club && clubNameScore(h.team, club) > 0 && initialOk(h));
  return hit ? fsPlayer(hit.path).catch(() => null) : null;
}

async function resolveProfile(
  name: string,
  teamHint?: string,
  full?: string,
  pid?: string,
  seed?: PlayerSeed
): Promise<PlayerView | null> {
  const wanted = parseName(full || name);
  const shown = parseName(name);
  const surname = wanted.surname || shown.surname;
  const club = teamHint ? normTeam(teamHint) : '';
  // Which squad of the club this is. The name is tried first and the competition
  // decides when the name is silent — the same two-step rowTier() does for a
  // list row, and the reason a WSL player stops resolving to her men's-team
  // namesake.
  const tier = rowTier(teamHint || '', seed?.league || '');
  // A provider id makes the name optional; without one there is nothing to search.
  if (surname.length < 2 && !pid) return null;

  const [kind, rawId] = String(pid || '').split(':');
  // Flashscore's own player id: the lineup came from Flashscore, whose
  // players below the top divisions no other directory knows.
  //
  // FotMob is still asked, at the same time: a Flashscore lineup of a top-flight
  // match links every player this way, and only FotMob has the season sheet,
  // the ratings and the career. When it knows the player, its page leads.
  let fsFmbId = '';
  let fsv: PlayerView | null = null;
  if (kind === 'fs' && rawId) {
    const [fsp, found] = await Promise.all([
      fsPlayer(rawId).catch(() => null),
      findPlayer(name, teamHint, full, seed?.shirt, tier).catch(() => null),
    ]);
    if (found) fsFmbId = found;
    else if (fsp) fsv = fsPlayerView(fsp, seed);
  }
  const fmbId = (kind === 'fmb' && rawId ? rawId : '') || fsFmbId;
  const espnId = kind === 'espn' && rawId ? rawId : '';

  const log: LookupNote[] = [];
  lastLookup = log;

  // ESPN's own record for this athlete, when the lineup that linked here was
  // ESPN's. No searching, no ambiguity — the id is the player.
  let espn: EspnAthlete | null = null;
  if (espnId) {
    try {
      espn = await espnAthlete(espnId);
      if (!espn) note(log, 'ESPN', 'no record for id ' + espnId);
    } catch (e) { note(log, 'ESPN', e); }
  }

  // FotMob leads on content, and its id needs no resolving when the lineup was
  // FotMob's own. Otherwise it is searched for — using ESPN's full name when we
  // have it, which is a far better query than the "B. Saka" a roster card shows.
  let fmb: PlayerView | null = null;
  try {
    // The shirt number travels with every link into this screen and is the one
    // thing that tells two squad-mates with the same surname apart.
    const id = fmbId || (fsv ? '' : await findPlayer(espn?.name || name, teamHint || espn?.team, full || espn?.name, seed?.shirt, tier));
    if (id) fmb = await loadPlayer(id);
    else note(log, 'FotMob', 'no match');
  } catch (e) {
    note(log, 'FotMob', e);
    fmb = null;
  }

  // FotMob knows the name but nothing about how he plays — no matches, no season
  // — which is its whole record for most of the Albanian top flight. Flashscore
  // has the full profile for the same man.
  if (fmb && !fmb.recent.length && !fmb.stats.length && !fmb.seasons.length) {
    const fsp = await fsPlayerByName(fmb.name || full || name, teamHint || fmb.teamName).catch(() => null);
    if (fsp) {
      const v = fsPlayerView(fsp, seed);
      if (!v.photo) v.photo = fmb.photo;
      else if (!v.photoAlt) v.photoAlt = fmb.photo;
      return v;
    }
  }

  // No FotMob: Flashscore has the season, the matches and the career, whichever
  // provider's lineup the tap came from. It used to be asked only for players
  // ESPN had never heard of, so Haaland — whom ESPN knows by name, height and
  // nothing else — opened a page with no matches on it.
  if (!fmb && !fsv) {
    const fsp = await fsPlayerByName(espn?.name || full || name, teamHint || espn?.team || '').catch(() => null);
    if (fsp) fsv = fsPlayerView(fsp, seed);
    else note(log, 'Flashscore', 'no match');
  }
  // Its full spelling is what FotMob's search may have been missing.
  if (!fmb && fsv && !fmbDown() && kind !== 'fs' && normName(fsv.name) !== normName(espn?.name || full || name)) {
    try {
      const id = await findPlayer(fsv.name, fsv.teamName || teamHint, fsv.name, seed?.shirt, tier);
      if (id) fmb = await loadPlayer(id);
    } catch { /* Flashscore's page stands */ }
  }
  if (fmb) fsv = null;
  const first = fmb || fsv;
  if (first) {
    const now: PlayerView = { ...first, facts: [...first.facts], shirt: first.shirt || espn?.shirt || seed?.shirt || '' };
    if (!hasFact(now.facts, 'Height') && espn?.height) now.facts.push({ label: 'Height', value: espn.height });
    showEarly(profileKey(name, teamHint, pid), now);
  }

  const canonClub = club || normTeam(first?.teamName || espn?.team || '');
  const canonical = first?.name || espn?.name || full || name;

  // Every spelling worth trying, best first. This used to be the single
  // `canonical` name — which is FotMob's when FotMob answered, and the raw
  // "B. Saka" when it did not. That made FotMob a single point of failure for all
  // four sources: its miss left the other two searching an abbreviation that
  // matches nothing anywhere, so one unreachable host emptied the whole page.
  // The surname is always worth a try on its own; it is what the two name-indexed
  // directories can actually match.
  const spellings: string[] = [];
  for (const cand of [first?.name, espn?.name, full, name, surname]) {
    const q = String(cand || '').trim();
    if (q.length >= 3 && !spellings.includes(q)) spellings.push(q);
  }

  const firstOf = async <T,>(label: string, run: (q: string) => Promise<T | null>): Promise<T | null> => {
    let lastErr: unknown = null;
    for (const q of spellings) {
      try {
        const hit = await run(q);
        if (hit) return hit;
      } catch (e) { lastErr = e; }
    }
    note(log, label, lastErr ?? 'no match');
    return null;
  };

  // The two name-indexed directories, run together — Wikipedia costs no latency
  // this way, and the sentence it returns is the one thing on the page that says
  // who the player is rather than what they have done.
  const [tsRes, wikiRes] = await Promise.allSettled([
    firstOf('TheSportsDB', (q) => findTsdb(q, canonClub, !!(first || espn))),
    firstOf('Wikipedia', (q) => wikiPlayer(q)),
  ]);
  const ts = tsRes.status === 'fulfilled' ? tsRes.value : null;
  const wiki = wikiRes.status === 'fulfilled' ? wikiRes.value : null;

  // Only give up when the lineup gave us nothing either. With a seed there is
  // always a real page to draw — thinner, but not invented.
  const seeded = !!(seed?.name || seed?.photo || seed?.country);
  // Second pass at FotMob, with a name it did not have the first time.
  //
  // FotMob is the only source of match ratings, season splits and the career, so
  // a profile without it is a thin one — and its search is the fussiest of the
  // five. When it missed on "Arias S." but TheSportsDB or Wikipedia went on to
  // resolve the player properly, their full spelling is exactly the query FotMob
  // needed, and asking again costs one request. This is what turns a
  // TheSportsDB-only page into a complete one.
  if (!fmb && !fsv && !fmbDown()) {
    const better = [ts?.name, wiki?.title].map((n) => String(n || '').trim()).filter((n) => n.length >= 3);
    for (const q of better) {
      if (spellings.includes(q)) continue;
      try {
        const id = await findPlayer(q, canonClub || ts?.team || '', q, seed?.shirt, tier);
        if (id) {
          fmb = await loadPlayer(id);
          if (fmb) break;
        }
      } catch { /* the page is already whole without it */ }
    }
  }

  // An uncorroborated Wikipedia-only hit against a known club is not trusted
  // below (see the merge further down) — it must not count as a resolved
  // player here either, or the page would render almost entirely blank
  // instead of the honest "no profile available" state.
  const wikiUsable = !!wiki && (!!first || !!fmb || !!ts || !club);
  // Nobody with ids or stats knew this player: Flashscore, by name and club.
  // TheSportsDB alone does not count: it has a face and old clubs, no matches.
  if (!fmb && !espn && !fsv && ts?.name) {
    const fsp = await fsPlayerByName(ts?.name || full || name, teamHint || ts?.team || '').catch(() => null);
    if (fsp) {
      const v = fsPlayerView(fsp, seed);
      const cut = ts?.cutout || ts?.thumb || '';
      if (cut && !v.photo) v.photo = cut;
      else if (cut && !v.photoAlt) v.photoAlt = cut;
      return v;
    }
  }
  const base = fmb || fsv;
  if (!base && !ts && !espn && !wikiUsable && !seeded) return null;

  const out: PlayerView = base ? { ...base, facts: [...base.facts], sources: [...base.sources] } : blank();

  // ESPN fills the identity fields FotMob would otherwise have been the only
  // source of, and is what carries a player FotMob has never indexed.
  if (espn) {
    out.sources = [...out.sources, 'ESPN'];
    out.name = out.name || espn.name;
    out.teamName = out.teamName || espn.team;
    out.position = out.position || espn.position;
    out.shirt = out.shirt || espn.shirt;
    out.country = out.country || espn.country;
    out.flag = out.flag || espn.flag;
    if (!hasFact(out.facts, 'Age') && espn.age) out.facts.unshift({ label: 'Age', value: espn.age });
    if (!hasFact(out.facts, 'Nationality') && espn.country) out.facts.push({ label: 'Nationality', value: espn.country });
    if (!hasFact(out.facts, 'Height') && espn.height) out.facts.push({ label: 'Height', value: espn.height });
    if (!hasFact(out.facts, 'Weight') && espn.weight) out.facts.push({ label: 'Weight', value: espn.weight });
  }

  if (ts) {
    out.sources = [...out.sources, 'TheSportsDB'];
    out.id = out.id || ts.id;
    out.name = out.name || ts.name;
    out.teamName = out.teamName || ts.team;
    out.position = out.position || ts.position;
    out.country = out.country || ts.nationality;
    // FotMob's photo is keyed by the player's own id, so it cannot be someone
    // else; TheSportsDB's cut-outs are community uploads and some are of the
    // wrong man (Saka's, in October 2026, is another player). FotMob's face
    // leads whenever FotMob knows him, and the cut-out is the fallback for the
    // 404s its bucket has outside the big leagues.
    const cut = ts.cutout || ts.thumb;
    if (cut) {
      if (base && out.photo) out.photoAlt = out.photoAlt || cut;
      else {
        out.photoAlt = out.photo || '';
        out.photo = cut;
      }
    }
    if (!hasFact(out.facts, 'Age')) {
      const age = yearsSince(ts.born);
      if (age) out.facts.unshift({ label: 'Age', value: age });
    }
    if (!hasFact(out.facts, 'Nationality') && ts.nationality) {
      out.facts.push({ label: 'Nationality', value: ts.nationality });
    }
    if (!out.flag && ts.nationality) out.flag = flagForCountry(ts.nationality) || '';
    // The one thing neither FotMob nor any of the four match providers publishes.
    if (!fsv || !out.transfers.length) out.transfers = await tsdbTransfers(ts.id);
  }

  // The career is the reliable spine of a transfer history; TheSportsDB supplies
  // what kind of move each one was. Ordering comes from the career, never from
  // TheSportsDB's own row order, which has none.
  if (out.seasons.length && !fsv) {
    const spells = spellsFromCareer(out.seasons);
    if (spells.length) {
      // Matched fuzzily, not on the exact string: the two sources spell the same
      // club differently often enough that exact keys left Haaland with a
      // "Borussia Dortmund" spell from the career *and* a separate "Dortmund" row
      // from TheSportsDB, and neither of them carrying the move type. The
      // single-token prefix test is for the transliterations the club matcher was
      // never built for — "Strømsgodset" against "Stroemsgodset".
      // Nordic and German names get transliterated two ways — "Strømsgodset"
      // becomes both "Stroms-" and "Stroems-" — and normTeam only knows one of
      // them, so the two spellings never met.
      const deTrans = (s: string) => normTeam(s).replace(/oe/g, 'o').replace(/ae/g, 'a').replace(/ue/g, 'u');
      const clubScore = (a: string, b: string): number => {
        const x = normTeam(a), y = normTeam(b);
        if (!x || !y) return 0;
        if (x === y) return 100;
        const direct = matchScore(x, y);
        if (direct >= 50) return direct;
        return deTrans(a) === deTrans(b) ? 90 : 0;
      };
      const sameClubish = (a: string, b: string) => clubNameScore(a, b) > 0;

      for (const sp of spells) {
        // The best match, not the first: "Arsenal" containment-matches both
        // "Arsenal" and "Arsenal U21", and taking whichever came first labelled
        // Saka's senior spell a youth move.
        let known: PlayerTransfer | undefined;
        let bestScore = 0;
        for (const t of out.transfers) {
          const sc = clubNameScore(sp.club, t.club);
          if (sc > bestScore) { bestScore = sc; known = t; }
        }
        if (!known) continue;
        sp.kind = known.kind || '';
        sp.badge = known.badge || '';
        // Years only when the career had none. TheSportsDB's are single years
        // against the career's seasons, and mixing the two produced spans that
        // ran backwards — "2020/2021 – 2017".
        if (!sp.joined) { sp.joined = known.joined; sp.departed = known.departed; }
      }
      // Anything TheSportsDB knows that the career does not — youth sides, spells
      // too short to register a season, and second stints at a club the player
      // had already been at. The club test alone was dropping that last case:
      // a loan out and back, or a return years later, matched the first spell by
      // name and vanished. Both have to be the same club *and* the same stretch
      // of years to count as the same thing.
      const sameSpell = (sp: PlayerTransfer, t: PlayerTransfer) => {
        if (!sameClubish(sp.club, t.club)) return false;
        const start = seasonStart(sp.joined);
        const end = seasonStart(sp.departed) || start;
        const y = seasonStart(t.joined);
        // An undated row cannot be shown to be a separate stint, and repeating
        // the club with no years attached reads as a duplicate.
        if (!y || !start) return true;
        return y >= start - 1 && y <= end + 1;
      };
      const extra = out.transfers.filter((t) => !spells.some((sp) => sameSpell(sp, t)));
      out.transfers = [...spells, ...extra]
        .sort((a, b) => seasonStart(b.joined) - seasonStart(a.joined));
    }
  }

  // Wikidata's search has no club to check a hit against — a bare surname can
  // land on any real footballer anywhere who happens to share it, which is
  // exactly the coincidence a known, uncorroborated club hint exists to catch
  // (see the disqualifying check in findPlayer/findTsdb above). So Wikipedia
  // is trusted on its own only when there was no specific club to check it
  // against in the first place; otherwise it only enriches a player one of
  // the club-aware directories already confirmed.
  if (wiki && (base || ts || !club)) {
    out.sources = [...out.sources, 'Wikipedia'];
    out.name = out.name || wiki.title;
    out.bio = wiki.bio;
    // Commons is the widest photo bucket of the four by a distance, but it is the
    // least consistent in framing, so it goes behind the two sports cut-outs
    // rather than in front of them.
    if (!out.photo) out.photo = wiki.photo;
    else if (!out.photoAlt) out.photoAlt = wiki.photo;
  }

  // The lineup's own knowledge goes in last and only into gaps, so a directory
  // that answered always wins — but nothing it left blank stays blank if the
  // match screen already had it.
  if (seed) {
    if (!out.name && seed.name) out.name = seed.name;
    if (!out.teamName && seed.club) out.teamName = seed.club;
    if (!out.shirt && seed.shirt) out.shirt = seed.shirt;
    if (!out.position && seed.position) out.position = seed.position;
    if (!out.country && seed.country) out.country = seed.country;
    if (!out.flag && seed.flag) out.flag = seed.flag;
    if (seed.photo) {
      if (!out.photo) out.photo = seed.photo;
      else if (!out.photoAlt) out.photoAlt = seed.photo;
    }
    if (!hasFact(out.facts, 'Nationality') && seed.country) {
      out.facts.push({ label: 'Nationality', value: seed.country });
    }
    // Named as a source only when it is carrying the page rather than topping it
    // up, so the footer stays honest about where the content came from.
    const seedOnly = !base && !ts && !espn && !wiki;
    if (seedOnly) {
      out.sources = [...out.sources, 'match lineup'];
      // Everything the team sheet knew, as facts.
      //
      // Without this the page could come out completely blank: every section on
      // Overview is conditional, and a lineup that carried no nationality left
      // `facts` empty, so a player no directory recognised rendered a header and
      // nothing underneath it. These four are real — they are what the sheet the
      // user just tapped was showing.
      const add = (label: string, value: string) => {
        if (value && !hasFact(out.facts, label)) out.facts.push({ label, value });
      };
      add('Club', out.teamName);
      add('Position', out.position);
      add('Shirt', out.shirt);
      // And how they actually did in the match just left. For a player no
      // directory carries, this is the only real performance data that exists.
      if (seed.rating && parseFloat(seed.rating) > 0) add('Rating in this match', seed.rating);
      if (seed.goals) add('Goals in this match', String(seed.goals));
      if (seed.assists) add('Assists in this match', String(seed.assists));
    }
  }

  // Transfermarkt last, and only for what it uniquely knows: fees, and value over
  // time. It is a scraper behind an unofficial wrapper, so it is asked after the
  // page is already complete and everything it returns is additive — if it is
  // down, which it often is, nothing above this line changes.
  if (USE_TRANSFERMARKT && TM_BASES.length) {
    try {
      const tmId = await tmFind(canonical || out.name, canonClub || normTeam(out.teamName), out.teamName || teamHint || '');
      if (tmId) {
        const [profRes, trRes, mvRes] = await Promise.allSettled([
          tmProfile(tmId),
          tmTransfers(tmId),
          tmMarketValue(tmId),
        ]);
        const prof = profRes.status === 'fulfilled' ? profRes.value : null;
        const tmTr = trRes.status === 'fulfilled' ? trRes.value : [];
        const mv = mvRes.status === 'fulfilled' ? mvRes.value : [];

        if (prof || tmTr.length || mv.length) out.sources = [...out.sources, 'Transfermarkt'];

        if (prof) {
          // When nothing but the team sheet named this player, Transfermarkt's
          // spelling is the real one — the sheet only had "Esteves I.".
          const sheetNamedOnly = !base && !espn && !ts && !wiki;
          if (sheetNamedOnly && prof.name) out.name = prof.name;
          out.name = out.name || prof.name;
          if (!hasFact(out.facts, 'Age') && prof.age) out.facts.unshift({ label: 'Age', value: prof.age });
          out.teamName = out.teamName || prof.club;
          out.shirt = out.shirt || prof.shirt;
          if (!out.photo) out.photo = prof.image;
          else if (!out.photoAlt) out.photoAlt = prof.image;
          if (!hasFact(out.facts, 'Height') && prof.height) out.facts.push({ label: 'Height', value: prof.height });
          if (!hasFact(out.facts, 'Preferred foot') && prof.foot) out.facts.push({ label: 'Preferred foot', value: prof.foot });
          if (!hasFact(out.facts, 'Nationality') && prof.citizenship) out.facts.push({ label: 'Nationality', value: prof.citizenship });
          if (!hasFact(out.facts, 'Contract until') && prof.contractExpires) {
            out.facts.push({ label: 'Contract until', value: prof.contractExpires });
          }
          // Transfermarkt's valuation is the one the rest of football quotes, so
          // it replaces FotMob's rather than filling in behind it.
          const val = euros(prof.marketValue);
          if (val) {
            const at = out.facts.findIndex((f) => f.label === 'Market value');
            if (at >= 0) out.facts[at] = { label: 'Market value', value: val };
            else out.facts.push({ label: 'Market value', value: val });
          }
        }

        // Its transfer list carries fees, the club left behind and the real
        // dates; TheSportsDB's carries none of those, so this wins the spine.
        // What TheSportsDB does have is the move *type* — it says Loan where
        // Transfermarkt only says how much was paid — so that is carried across
        // rather than thrown away with the rest of its row.
        if (tmTr.length) {
          const kindByClub = new Map<string, string>();
          for (const old of out.transfers) {
            if (old.kind && old.club) kindByClub.set(normTeam(old.club), old.kind);
          }
          // FotMob's published type first, matched on the season and the club
          // joined. It is the only statement of fact available — the fee ratio
          // below it is a heuristic and TheSportsDB's label describes a club
          // rather than a move.
          for (const t of tmTr) {
            const stated = out.moveTypes[`${seasonYear(t.joined)}|${normTeam(parentClub(t.club))}`];
            const word = stated ? statedKind(stated) : '';
            // FotMob labels a *season at a club*; Transfermarkt records the
            // individual moves inside it, and the two do not always line up.
            // Aubameyang's 11/12 at Saint-Etienne is filed by FotMob as a loan
            // season, and Transfermarkt puts the EUR 1.8m permanent signing in the
            // same season — so the season label was making the purchase a loan.
            //
            // A fee approaching what the player is worth is a purchase whatever
            // the season is called, so a stated loan still has to be priced like
            // one. Everything else FotMob says is taken at its word.
            if (word && !(word === 'Loan' && !isLoanPriced(t))) {
              t.kind = word;
              t.stated = true;
              continue;
            }
            const known = kindByClub.get(normTeam(t.club));
            // Only the categorical facts travel. "Permanent" does not: it is
            // TheSportsDB describing a *spell*, and stamping it on a fee-less row
            // labelled the end of Ødegaard's Arsenal loan a permanent transfer
            // back to Real Madrid.
            //
            // A loan does travel even when a fee was paid, because loan fees are
            // real and Transfermarkt files them in the same column as transfer
            // fees. But TheSportsDB's label describes a *club*, not one move, so
            // it must still be priced like a loan to be applied: Aubameyang was
            // loaned to Saint-Etienne once and then signed there permanently for
            // EUR 1.8m, and the club-level label was marking the permanent move a
            // loan too.
            if (known && /loan/i.test(known) && isLoanPriced(t)) t.kind = 'Loan';
            else if (known && /youth/i.test(known) && !t.fee) t.kind = known;
          }
          markLoans(tmTr);
          // Whatever is still unlabelled after the loans are paired off is a move
          // with no fee attached: a contract running out, a free agent signing
          // elsewhere. Transfermarkt calls those free transfers and so should
          // this, rather than leaving the column blank.
          for (const t of tmTr) if (!t.kind && !t.stated && !t.fee && t.from) t.kind = 'Free transfer';
          // Flashscore's list is the same moves in its own spelling; the loans it
          // names have been carried across above.
          out.transfers = fsv ? tmTr : mergeTransfers(tmTr, out.transfers);
        }
        out.marketHistory = mv;
      }
    } catch {
      // Expected often enough that it is not worth a note — the page is already
      // whole without it.
    }
  }

  // A keeper FotMob never resolved is still a keeper: ESPN's roster says
  // "Goalkeeper", a team sheet says "GK", and either is enough to stop the page
  // offering goals and assists as the headline numbers.
  if (!out.keeper) out.keeper = isKeeper(out.position, espn?.position || '', ts?.position || '', seed?.position || '');

  if (!out.photo && out.id && fmb) out.photo = `${PHOTO}/${out.id}.png`;
  // A profile with no name is not a profile — it is the empty answer that used to
  // reach the screen and render as a page of blank sections.
  if (!out.name) return null;
  // A seed-only result is a failed lookup wearing the team sheet's clothes, and
  // caching it makes the failure permanent for the session: every later tap would
  // be served the empty page instantly instead of trying again. Only a profile a
  // directory actually contributed to is worth keeping.
  const answered = out.sources.some((x) => x !== 'match lineup');
  if (answered) rememberProfile(profileKey(name, teamHint, pid), out);
  // Nothing answered: carry why, so the page can say whether this player is
  // unknown or the network is.
  else out.notes = log.length ? log : [{ source: 'all directories', outcome: 'no match' }];
  return out;
}
