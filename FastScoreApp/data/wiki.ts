// League tables for seasons no live feed carries.
//
// The three feeds this app is built on stop where their commercial value does:
// FotMob serves a season back to 2010/11, ESPN's standings to 2002/03, and
// Flashscore's archive lists 114 Premier League seasons but publishes their
// tables only through a persisted GraphQL query whose hash rotates with every
// release. Which left everything before 2002 as a champion and a runner-up.
//
// Wikipedia has all of it. Every season of every senior league has an article
// with a standings table in it, the tables are plain wikitables with a stable
// header (Pos, Team, Pld, W, D, L, GF, GA, Pts), and — the part that matters for
// old football — the points are as they were awarded at the time. Preston's
// 1888/89 title reads 40 points because that is what two points for a win came
// to, and nothing here has to know that rule to get it right. Computing tables
// from results, the obvious alternative, gets exactly that wrong.
//
// The last column, where an article has one, names what each position won or
// cost — "Qualification for the Champions League", "Relegation to the Second
// Division" — which is the legend the other sources supply as a colour.
//
// Best-effort and cached: an article that cannot be found or parsed leaves the
// season showing its champion, as before.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { normTeam, matchScore } from './bzz';
import { fixText, colorFor } from './espn';
import type { TableRowVM } from './logic';
import type { Nav } from './nav';

const API = 'https://en.wikipedia.org/w/api.php';
// The REST endpoint, not the action API: it is served from Wikimedia's CDN and
// answers a cached article without touching their app servers, where the action
// API's anonymous rate limit is strict enough to 429 a handful of season lookups
// in a row. `origin=*` made that worse — it forces the anonymous path — so it is
// gone too, and search (the only call that has to use the action API) is the
// last resort rather than the first.
const REST = 'https://en.wikipedia.org/api/rest_v1/page/html/';
const UA = 'FastScore/1.0 (football app; historical league tables)';
const TIMEOUT_MS = 9_000;
// Wikimedia asks for serialised, spaced requests from anonymous clients.
const GAP_MS = 600;
const RETRY_MS = 3_000;
// Wrong guesses are requests too — past this, ask Wikipedia's search instead.
const MAX_TITLE_GUESSES = 4;

const pages = new Map<string, string>();
const tables = new Map<string, TableRowVM[] | null>();
let chain: Promise<unknown> = Promise.resolve();
let lastAt = 0;

/** One request at a time, spaced. */
function queued<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(async () => {
    const wait = GAP_MS - (Date.now() - lastAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await run();
    } finally {
      lastAt = Date.now();
    }
  });
  chain = next.catch(() => {});
  return next;
}

async function fetchText(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: ctrl.signal });
    // Rate-limited: one patient retry, then give the season up for now.
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, RETRY_MS));
      const again = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' } });
      return again.ok ? await again.text() : '';
    }
    return res.ok ? await res.text() : '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function pageHtml(title: string): Promise<string> {
  const had = pages.get(title);
  if (had) return had;
  const html = await queued(() => fetchText(REST + encodeURIComponent(title.replace(/ /g, '_'))));
  // Only a real answer is remembered: caching an empty one would make a
  // rate-limited moment permanent for the session.
  if (html) pages.set(title, html);
  return html;
}

async function searchTitles(query: string): Promise<string[]> {
  const q = new URLSearchParams({
    format: 'json', formatversion: '2', action: 'query', list: 'search',
    srsearch: query, srlimit: '5',
  });
  try {
    const raw = await queued(() => fetchText(`${API}?${q}`));
    const j = raw ? JSON.parse(raw) : null;
    return (j?.query?.search || []).map((x: any) => String(x?.title || '')).filter(Boolean);
  } catch {
    return [];
  }
}

// parsing

const strip = (h: string): string => String(h)
  .replace(/<sup[\s\S]*?<\/sup>/g, '')
  .replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&#?[a-zA-Z0-9]+;/g, ' ')
  // Wikipedia inlines template CSS as text inside cells — a header cell can come
  // out as ".mw-parser-output .hlist dl{…} Pld". Dropped before the header is
  // read, or the column is never found.
  .replace(/\.mw-parser-output[^{]*\{[^}]*\}/g, ' ')
  .replace(/\.mw-parser-output[^\s]*/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const cellsOf = (row: string): string[] =>
  [...row.matchAll(/<t[hd][\s\S]*?<\/t[hd]>/g)].map((m) => strip(m[0]));

// What a position won or cost, as a colour. Wikipedia writes it in prose, and
// the words are consistent enough across a century of articles to read.
function zoneOf(note: string): { color: string; label: string } {
  const n = note.toLowerCase();
  if (!n) return { color: 'transparent', label: '' };
  if (/relegat/.test(n)) return { color: '#FF4646', label: trimNote(note) };
  if (/champions league|european cup|promot/.test(n)) return { color: '#2AD572', label: trimNote(note) };
  if (/europa|uefa cup|cup winners|conference|inter-cities/.test(n)) return { color: '#0046A7', label: trimNote(note) };
  if (/play-?off/.test(n)) return { color: '#8E44AD', label: trimNote(note) };
  return { color: 'transparent', label: '' };
}

// "Qualification for the Champions League first qualifying round" is a sentence,
// not a legend entry. The competition is the part worth keeping.
function trimNote(note: string): string {
  const n = fixText(note);
  const m = /(champions league|europa league|europa conference league|conference league|uefa cup|cup winners' cup|european cup|relegation|promotion|play-?offs?)/i.exec(n);
  if (!m) return n.length > 28 ? n.slice(0, 28) + '…' : n;
  const word = m[1];
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

// A header cell often carries an edit link or a sort hint beside its label
// ("Team v t e"), so a column is found by word rather than by equality.
const WORD = (name: string): RegExp => new RegExp('(^|\\s)' + name + '(\\s|$)');

function parsedTables(html: string): TableRowVM[][] {
  const found = [...html.matchAll(/<table[^>]*class="[^"]*wikitable[^"]*"[\s\S]*?<\/table>/g)].map((m) => m[0]);
  const out: TableRowVM[][] = [];
  for (const t of found) {
    const rows = [...t.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]);
    if (rows.length < 4) continue;
    const head = cellsOf(rows[0]).map((c) => c.toLowerCase());
    // By word, not by equality: a header cell often carries an edit link or a
    // sort hint alongside the label ("v t e Pld"), and an exact match misses it.
    const at = (names: string[]) =>
      head.findIndex((c) => names.some((n) => WORD(n).test(c)));
    const iTeam = at(['team', 'club']);
    const iPts = at(['pts', 'points']);
    const iPld = at(['pld', 'p', 'mp']);
    if (iTeam < 0 || iPts < 0 || iPld < 0) continue;
    const iW = at(['w']), iD = at(['d']), iL = at(['l']);
    const iGF = at(['gf', 'f']), iGA = at(['ga', 'a']);
    const iNote = head.findIndex((c) => /qualification|relegation|notes|promotion|advance/.test(c));

    const table: TableRowVM[] = [];
    for (const r of rows.slice(1)) {
      const c = cellsOf(r);
      if (c.length < 4) continue;
      // "Manchester United (C)" — the letters are the article's own key to
      // champions and relegated clubs, repeated in the note column.
      const name = fixText(String(c[iTeam] || '').replace(/\s*\([A-Z,\s]+\)\s*$/, '')).trim();
      const pts = Number(c[iPts]);
      if (!name || !isFinite(pts)) continue;
      const gf = Number(c[iGF]) || 0;
      const ga = Number(c[iGA]) || 0;
      const gd = gf - ga;
      const zone = zoneOf(iNote >= 0 ? String(c[iNote] || '') : '');
      table.push({
        pos: table.length + 1,
        name,
        color: colorFor(name),
        played: Number(c[iPld]) || 0,
        w: Number(c[iW]) || 0,
        l: Number(c[iL]) || 0,
        gd: (gd > 0 ? '+' : '') + gd,
        pts,
        zone: zone.color,
        zoneLabel: zone.label,
        form: [],
        highlight: false,
        // Wikipedia has no club ids; the row resolves its crest and its club
        // page from the name, which every other name-only row here also does.
        nav: { type: 'none' } as Nav,
      });
    }
    if (table.length >= 3) out.push(table);
  }
  return out;
}

// A season article holds several wikitables — the standings, the results grid,
// attendances. The standings is the one whose length matches the division; with
// no expected size to go on, it is the longest that parsed.
function pickTable(all: TableRowVM[][], want: number): TableRowVM[] | null {
  if (!all.length) return null;
  if (!want) return all.reduce((a, b) => (b.length > a.length ? b : a));
  return all.reduce((a, b) => (Math.abs(b.length - want) < Math.abs(a.length - want) ? b : a));
}

// A group stage reads as several tables of the same small size in one article —
// eight groups of four in the 1994/95 Champions League. Below four tables it is
// more likely to be a results grid than a group stage.
function pickGroups(all: TableRowVM[][]): { name: string; rows: TableRowVM[] }[] {
  const small = all.filter((t) => t.length >= 3 && t.length <= 6);
  if (small.length < 4) return [];
  const size = small[0].length;
  const even = small.filter((t) => Math.abs(t.length - size) <= 1);
  if (even.length < 4) return [];
  return even.map((rows, i) => ({ name: `Group ${String.fromCharCode(65 + i)}`, rows }));
}

// titles

// "1992/1993" → "1992–93" (en dash, two-digit tail), which is how Wikipedia
// names a season; "2024" stays as it is.
function spans(season: string): string[] {
  const two = /^(\d{4})\/(\d{4})$/.exec(String(season || ''));
  if (two) {
    const [, a, b] = two;
    // "2004–05", but "1999–2000": Wikipedia writes the second year in full when
    // the season crosses a century, which is where "1999–00" found nothing.
    const short = `${a}–${b.slice(2)}`;
    const long = `${a}–${b}`;
    return a.slice(0, 2) === b.slice(0, 2) ? [short, long] : [long, short];
  }
  const one = /^(\d{4})$/.exec(String(season || ''));
  return one ? [one[1]] : [String(season || '')];
}

// What a competition has been called. Wikipedia titles the article by the name
// in use at the time, which for old seasons is not the name today: the Premier
// League was the Football League First Division, the Champions League the
// European Cup, Ligue 1 was French Division 1.
const ALIASES: [RegExp, string[]][] = [
  [/premier league/i, ['FA Premier League', 'Premier League', 'Football League First Division', 'Football League']],
  [/championship/i, ['EFL Championship', 'Football League Championship', 'Football League Second Division']],
  [/laliga|la liga|primera divisi/i, ['La Liga', 'Primera División']],
  [/serie a/i, ['Serie A']],
  [/bundesliga/i, ['Bundesliga']],
  [/ligue 1/i, ['Ligue 1', 'French Division 1', 'Division 1 (France)']],
  [/eredivisie/i, ['Eredivisie', 'Dutch Eredivisie']],
  [/primeira liga/i, ['Primeira Liga', 'Campeonato Nacional da Primeira Divisão']],
  [/champions league/i, ['UEFA Champions League', 'European Cup']],
  [/europa league/i, ['UEFA Europa League', 'UEFA Cup']],
  [/conference league/i, ['UEFA Europa Conference League', 'UEFA Conference League']],
];

function namesFor(competition: string): string[] {
  const out: string[] = [];
  for (const [re, names] of ALIASES) if (re.test(competition)) out.push(...names);
  const plain = fixText(competition).replace(/^(spanish|english|italian|german|french|dutch|portuguese)\s+/i, '');
  if (plain && !out.includes(plain)) out.push(plain);
  return out;
}

/** What Wikipedia has for one season: a single table, or a set of groups. */
export type WikiSeason = { table: TableRowVM[]; groups: { name: string; rows: TableRowVM[] }[] };

const seasons = new Map<string, WikiSeason | null>();

// A finished season's table never changes, so what is parsed once is kept for
// good. Wikipedia is the slowest source this app touches — an article is a
// megabyte of HTML and the anonymous rate limit wants a gap between requests —
// and without this every visit to an old season paid for it again.
const STORE = 'fs.wikiTables';
let restored = false;

async function restore(): Promise<void> {
  if (restored) return;
  restored = true;
  try {
    const raw = await AsyncStorage.getItem(STORE);
    if (!raw) return;
    for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, WikiSeason>)) {
      if (!seasons.has(k) && v) seasons.set(k, v);
    }
  } catch {}
}

let saveTimer: any = null;
function persist(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out: Record<string, WikiSeason> = {};
    for (const [k, v] of seasons) if (v) out[k] = v;
    AsyncStorage.setItem(STORE, JSON.stringify(out)).catch(() => {});
  }, 1_000);
}

/**
 * The final standings of one season of one competition, from Wikipedia.
 *
 * `size` is how many clubs the division is expected to have, when the caller
 * knows — it picks the standings out of an article that also carries a results
 * grid. Pass 0 to take the longest table.
 */
export async function wikiSeasonTable(competition: string, season: string, size = 0): Promise<WikiSeason | null> {
  const key = `${normTeam(competition)}|${season}`;
  await restore();
  const had = seasons.get(key);
  if (had !== undefined) return had;

  const forms = spans(season);
  const s = forms[0];
  // Every guess is a request against a rate limit, so this is a short list: the
  // competition's names, newest first, in the season spelling most likely to be
  // right. Anything not covered goes to search, which finds the article in one
  // request instead of five wrong guesses.
  const titles: string[] = [];
  for (const form of forms) for (const name of namesFor(competition)) titles.push(`${form} ${name}`);
  titles.length = Math.min(titles.length, MAX_TITLE_GUESSES);

  let found: WikiSeason | null = null;
  const consider = (html: string) => {
    const all = parsedTables(html);
    if (!all.length) return null;
    const groups = pickGroups(all);
    const table = groups.length ? [] : pickTable(all, size);
    if (!groups.length && !table?.length) return null;
    return { table: table || [], groups };
  };

  for (const title of titles) {
    const html = await pageHtml(title);
    if (!html) continue;
    found = consider(html);
    if (found) break;
  }
  // Nothing under a name we guessed: ask Wikipedia which article this is.
  if (!found) {
    const first = namesFor(competition)[0] || competition;
    for (const title of await searchTitles(`${s} ${first} table`)) {
      // The search will happily return the wrong sport or the wrong country.
      if (!title.includes(s.slice(0, 4))) continue;
      const html = await pageHtml(title);
      if (!html) continue;
      found = consider(html);
      if (found) break;
    }
  }

  // Only a real answer is remembered — a rate-limited moment must not become a
  // permanent "this season has no table".
  if (found) { seasons.set(key, found); persist(); }
  return found;
}

/** Does this table look like the competition it was asked for? */
// squads
//
// FotMob publishes no squad below a certain level of football — for Bari and
// Winterthur its own response says so, listing every tab it has and omitting
// this one, with `squad.squad` null. ESPN's roster endpoint refuses this app
// outright, and TheSportsDB's free tier truncates every squad to ten players,
// which is worse than nothing because it looks like a squad.
//
// Wikipedia has them, in the same shape for every club in the world: the
// {{Football squad}} template, which renders a `wikitable football-squad` of
// number, position, nation and player. It is the same bargain this file already
// makes for old league tables — an encyclopedia rather than a feed, best-effort
// and cached, and worth it because the alternative is a club page with no squad
// on it at all.

export type WikiSquadPlayer = { name: string; shirt: string; role: string; country: string };
export type WikiSquadGroup = { title: string; players: WikiSquadPlayer[] };

// The four groups a squad is read in, and the positions that land in each. The
// template writes the long name in the abbreviation's title attribute.
const POSITION_GROUPS: [RegExp, string][] = [
  [/goalkeeper/i, 'Goalkeepers'],
  [/back|defender/i, 'Defenders'],
  [/midfield/i, 'Midfielders'],
  [/forward|winger|striker/i, 'Forwards'],
];

const groupFor = (role: string): string => {
  for (const [re, title] of POSITION_GROUPS) if (re.test(role)) return title;
  return 'Squad';
};

// "Flag_of_Austria.svg" is the only place the row states a country in full; the
// link beside it is a three-letter code and the association's name.
function flagCountry(cell: string): string {
  const m = cell.match(/File:Flag_of_(?:the_)?([^."]+?)\.svg/i);
  if (!m) return '';
  return decodeURIComponent(m[1])
    .replace(/_/g, ' ')
    // Commons keeps several renderings of the same flag apart by suffix —
    // "Flag_of_Switzerland_(Pantone).svg" — which is a fact about the image file
    // and not about the country.
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
}

function squadTables(html: string): WikiSquadGroup[] {
  const out = new Map<string, WikiSquadPlayer[]>();
  // Every squad table on the page. A club with players out on loan has two, and
  // both are its players.
  const tables = html.split(/<table[^>]*class="[^"]*football-squad/i).slice(1);
  for (const table of tables) {
    const body = table.split(/<\/table>/i)[0] || '';
    for (const row of body.split(/<tr[^>]*>/i).slice(1)) {
      const cells = row.split(/<td[^>]*>/i).slice(1).map((c) => c.split(/<\/td>/i)[0] || '');
      if (cells.length < 4) continue;
      // The template writes a loan inside the player cell — "Ruben Salchli (on
      // loan from Young Boys)" — and that is a note about the player, not part
      // of his name.
      const name = strip(cells[3]).replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (!name) continue;
      const role = (cells[1].match(/<abbr[^>]*title="([^"]+)"/i)?.[1] || strip(cells[1])).trim();
      const player: WikiSquadPlayer = {
        name,
        shirt: strip(cells[0]).replace(/[^0-9]/g, ''),
        role,
        country: flagCountry(cells[2]),
      };
      const title = groupFor(role);
      const list = out.get(title) || [];
      // A player listed in both the squad and the loan table is one player.
      if (!list.some((x) => x.name === player.name)) list.push(player);
      out.set(title, list);
    }
  }
  // In the order a squad is always read, whichever groups exist.
  const order = ['Goalkeepers', 'Defenders', 'Midfielders', 'Forwards', 'Squad'];
  return order
    .filter((t) => out.get(t)?.length)
    .map((t) => ({ title: t, players: out.get(t)! }));
}

const squads = new Map<string, WikiSquadGroup[] | null>();

/**
 * A club's squad from Wikipedia.
 *
 * The article is found by search rather than guessed at: club names and article
 * titles agree far less often than competition names do — Winterthur's article
 * is "FC Winterthur" and Bari's is "S.S.C. Bari".
 *
 * The country, when known, is what stops the wrong club's squad being shown. A
 * name alone is not an identity in football, and a page that does not mention
 * the country the fixtures put this club in is not this club.
 */
export async function wikiSquad(club: string, country = ''): Promise<WikiSquadGroup[] | null> {
  const name = String(club || '').trim();
  if (!name) return null;
  const key = `${normTeam(name)}|${country.toLowerCase()}`;
  const had = squads.get(key);
  if (had !== undefined) return had;

  // Two queries, because a club whose name is also a common word needs the
  // country to be found at all — "Colon" is a punctuation mark before it is
  // Club Atlético Colón.
  const queries = country ? [`${name} football club ${country}`, `${name} football club`] : [`${name} football club`];
  const titles: string[] = [];
  for (const q of queries) {
    for (const t of await searchTitles(q)) if (!titles.includes(t)) titles.push(t);
  }
  let found: WikiSquadGroup[] | null = null;
  for (const title of titles.slice(0, MAX_TITLE_GUESSES + 2)) {
    let html = '';
    try { html = await pageHtml(title); } catch { continue; }
    if (!html || !/football-squad/i.test(html)) continue;
    // The article has to be about a club in the right country. Checked against
    // the lead section, where an article states what it is.
    if (country && !new RegExp(country.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(html.slice(0, 40_000))) continue;
    const groups = squadTables(html);
    // A stub with three players in it is not a squad; a real one has a keeper
    // and enough outfielders to name a side.
    const total = groups.reduce((n, g) => n + g.players.length, 0);
    if (total >= 11) { found = groups; break; }
  }
  squads.set(key, found);
  return found;
}

export function tableLooksRight(rows: TableRowVM[] | null, expect: string[]): boolean {
  if (!rows?.length) return false;
  if (!expect.length) return true;
  // At least one club the caller already knows should be in it — the guard
  // against an article about a different division of the same name.
  return expect.some((name) => rows.some((r) => matchScore(normTeam(r.name), normTeam(name)) >= 50));
}
