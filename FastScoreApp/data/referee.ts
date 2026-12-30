// A referee's profile.
//
// FotMob has no referee endpoint, but every match it covers names the referee in
// its match facts with an id, the country and a block of numbers in that league
// that covers an unlabelled longer span, not this season. This season is worked
// out from the league's own results (each one's match facts names its referee)
// by refereeSeason(), and Wikipedia adds a photo and a line when it has one.

import { FMB_DATA } from './config';
import { fmbFetch } from './fmbgate';
import { fmbGet, findMatch } from './fmb';
import { fixText } from './espn';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type RefStat = { key: string; label: string; value: string; avg?: string; above?: boolean; fill?: number };

export type RefMatch = {
  id: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  score: string;
  at: number;
  yellow: number;
  red: number;
};

export type RefereeView = {
  id: string;
  name: string;
  country: string;
  flag: string;
  /** FotMob keeps referees in the player image bucket, by the same id. */
  photo: string;
  /** Wikipedia's lead image, for when FotMob has none. */
  photoAlt: string;
  about: string;
  born: number;
  league: string;
  leagueId: string;
  stats: RefStat[];
  /** False when the figures are FotMob's longer record, not this season's. */
  thisSeason: boolean;
  matches: RefMatch[];
};

const UA = { 'Api-User-Agent': 'FastScore/1.0 (football scores app)' };
const WIKI = 'https://en.wikipedia.org';

const LABEL: Record<string, string> = {
  matches: 'Matches',
  yellowCards: 'Yellow cards',
  redCards: 'Red cards',
  penalties: 'Penalties',
  fouls: 'Fouls',
};

const num = (n: number, per: boolean) => (per ? n.toFixed(2) : String(Math.round(n)));

function statsOf(raw: any[]): RefStat[] {
  return (raw || [])
    .filter((s) => LABEL[s?.type])
    .map((s) => {
      const per = s.valueType === 'perMatch';
      return {
        key: String(s.type),
        label: per ? `${LABEL[s.type]} per match` : LABEL[s.type],
        value: num(Number(s.value) || 0, per),
        avg: s.average != null ? num(Number(s.average), per) : undefined,
        above: s.averageType ? s.averageType === 'above' : undefined,
        fill: s.fillPercentage != null ? Number(s.fillPercentage) : undefined,
      };
    });
}

const answer = (r: Response) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); };

/** `down` when Wikipedia did not answer, as opposed to not knowing the referee. */
async function wiki(name: string): Promise<{ photo: string; about: string; born: number; down?: boolean }> {
  const none = { photo: '', about: '', born: 0 };
  try {
    // One request for the article, its first paragraph and its picture.
    const q = await fetch(`${WIKI}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${name} football referee`)}&gsrlimit=1&prop=extracts|pageimages|description&exintro=1&explaintext=1&piprop=thumbnail&pithumbsize=500&format=json&origin=*`, { headers: UA }).then(answer);
    const s: any = Object.values(q?.query?.pages || {})[0];
    if (!s?.title) return none;
    // Only a page about this person: the surname in the title, "referee" in the description.
    const surname = name.trim().split(/\s+/).pop()!.toLowerCase();
    if (!String(s.title).toLowerCase().includes(surname)) return none;
    if (!/referee|official/i.test(`${s.description || ''} ${s.extract || ''}`)) return none;
    const born = Number(/\(born[^)]*?(\d{4})\)/.exec(String(s?.extract || ''))?.[1]) || Number(/\b(19[4-9]\d|20[0-1]\d)\b/.exec(String(s?.extract || '').slice(0, 160))?.[1]) || 0;
    return {
      photo: s?.thumbnail?.source ? String(s.thumbnail.source) : '',
      about: String(s?.description || ''),
      born,
    };
  } catch {
    return { ...none, down: true };
  }
}

// This season, worked out here.
//
// The numbers FotMob prints beside a referee are not this season's: three
// matchdays into 2026/27 they credited Peter Bankes with 47 Premier League
// matches and Thomas Bramall with 33, and the block carries no season to say
// which span it covers. So the season is read off the league's own results —
// every finished match this season, its referee, cards, penalties and fouls —
// and the league average comes from the same matches, so the two always
// describe the same games.
//
// Each match is boiled down to one small summary the moment it is read and
// kept on the phone: a finished match never changes, so a league is fetched
// once and the next referee page from it opens straight away, and a few
// hundred full match responses are never held in memory at once.
type MatchSum = {
  ref: string; home: string; away: string; homeId: string; awayId: string;
  score: string; at: number; y: number; r: number; pens: number; fouls: number;
};
const SUM_KEY = 'ref.matches.v1';
const sums = new Map<string, MatchSum>();
let sumsLoaded: Promise<void> | null = null;
const loadSums = () => (sumsLoaded ??= AsyncStorage.getItem(SUM_KEY)
  .then((raw) => { if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, MatchSum>)) sums.set(k, v); })
  .catch(() => {}));
let saveT: any = null;
const saveSums = () => {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    // A season and a half is plenty; older matches drop off.
    const out: Record<string, MatchSum> = {};
    for (const [k, v] of sums) if (Date.now() - v.at < 540 * 86_400_000) out[k] = v;
    AsyncStorage.setItem(SUM_KEY, JSON.stringify(out)).catch(() => {});
  }, 1500);
};

async function summarise(m: any): Promise<MatchSum | null> {
  const id = String(m.id);
  if (sums.has(id)) return sums.get(id)!;
  const res = await fmbFetch(`${FMB_DATA}/matchDetails?matchId=${id}`).catch(() => null);
  if (!res?.ok) return null;
  const d = await res.json().catch(() => null);
  const box = d?.content?.matchFacts?.infoBox;
  if (!box) return null;
  const ev: any[] = (d?.content?.matchFacts?.events?.events || []).filter((e: any) => !e?.isPenaltyShootoutEvent);
  const cards = ev.filter((e) => e?.type === 'Card');
  const pens = ev.filter((e) => e?.type === 'MissedPenalty' || (e?.type === 'Goal' && /penalty/i.test(String(e?.shotmapEvent?.situation || e?.goalDescription || '')))).length;
  const all = (d?.content?.stats?.Periods?.All?.stats || []).flatMap((g: any) => g?.stats || []);
  const foulRow = all.find((s: any) => /^fouls committed$/i.test(String(s?.title || '')));
  const fouls = foulRow ? (Number(foulRow.stats?.[0]) || 0) + (Number(foulRow.stats?.[1]) || 0) : -1;
  const sum: MatchSum = {
    ref: String(box?.Referee?.id || ''),
    home: fixText(String(m.home?.name || '')),
    away: fixText(String(m.away?.name || '')),
    homeId: String(m.home?.id || ''),
    awayId: String(m.away?.id || ''),
    score: String(m.status?.scoreStr || ''),
    at: Date.parse(String(m.status?.utcTime || '')) || 0,
    y: cards.filter((e) => /^yellow$/i.test(String(e.card || ''))).length,
    r: cards.filter((e) => /red/i.test(String(e.card || ''))).length,
    pens,
    fouls,
  };
  sums.set(id, sum);
  saveSums();
  return sum;
}

export type Season = { matches: RefMatch[]; stats: RefStat[] };

async function seasonFor(refId: string, leagueId: string, onProgress?: (done: number, total: number) => void): Promise<Season> {
  const none: Season = { matches: [], stats: [] };
  if (!leagueId) return none;
  await loadSums();
  const lg = await fmbGet<any>(`/leagues?id=${leagueId}`, 30 * 60_000).catch(() => null);
  const done = (lg?.fixtures?.allMatches || [])
    .filter((m: any) => m?.status?.finished && !m?.status?.cancelled)
    .sort((a: any, b: any) => Date.parse(b.status.utcTime) - Date.parse(a.status.utcTime))
    .slice(0, 200);
  const read: { id: string; s: MatchSum }[] = [];
  // Twelve at a time: kind to the source, and only the first visit pays it —
  // matches already summarised on the phone come back without a request.
  onProgress?.(0, done.length);
  for (let i = 0; i < done.length; i += 12) {
    const batch = await Promise.all(done.slice(i, i + 12).map(async (m: any) => ({ id: String(m.id), s: await summarise(m) })));
    for (const b of batch) if (b.s) read.push(b as { id: string; s: MatchSum });
    onProgress?.(Math.min(done.length, i + 12), done.length);
  }
  const mine = read.filter((x) => x.s.ref === refId);
  if (!mine.length) return none;

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const leagueY = avg(read.map((x) => x.s.y));
  const myY = avg(mine.map((x) => x.s.y));
  const leagueF = avg(read.filter((x) => x.s.fouls >= 0).map((x) => x.s.fouls));
  const myFoulsKnown = mine.filter((x) => x.s.fouls >= 0);
  const myF = avg(myFoulsKnown.map((x) => x.s.fouls));
  // The bar's midpoint is the league average; the referee's value sits either
  // side of it in proportion.
  const vs = (mineV: number, lgV: number) => ({
    fill: lgV ? Math.min(100, (mineV / (lgV * 2)) * 100) : 50,
    above: mineV > lgV * 1.03 ? true : mineV < lgV * 0.97 ? false : undefined,
  });
  const stats: RefStat[] = [
    { key: 'matches', label: 'Matches', value: String(mine.length) },
    { key: 'yellowCards', label: 'Yellow cards per match', value: myY.toFixed(2), avg: leagueY.toFixed(2), ...vs(myY, leagueY) },
    { key: 'redCards', label: 'Red cards', value: String(mine.reduce((a, x) => a + x.s.r, 0)) },
    { key: 'penalties', label: 'Penalties', value: String(mine.reduce((a, x) => a + x.s.pens, 0)) },
    ...(myFoulsKnown.length && leagueF ? [{ key: 'fouls', label: 'Fouls per match', value: myF.toFixed(2), avg: leagueF.toFixed(2), ...vs(myF, leagueF) }] : []),
  ];
  const matches: RefMatch[] = mine.map(({ id, s }) => ({
    id, home: s.home, away: s.away, homeId: s.homeId, awayId: s.awayId, score: s.score, at: s.at, yellow: s.y, red: s.r,
  }));
  return { matches, stats };
}

const seasons = new Map<string, Promise<Season>>();

/**
 * This season's numbers for a referee in their league. Kept apart from the
 * profile so the page opens at once and fills these in as the league is read.
 */
export function refereeSeason(refId: string, leagueId: string, onProgress?: (done: number, total: number) => void): Promise<Season> {
  if (!refId || !leagueId) return Promise.resolve({ matches: [], stats: [] });
  const key = `${refId}|${leagueId}`;
  let p = seasons.get(key);
  if (!p) {
    p = seasonFor(refId, leagueId, onProgress).catch(() => ({ matches: [], stats: [] }));
    seasons.set(key, p);
  }
  return p;
}

const cache = new Map<string, RefereeView>();

export async function loadReferee(opts: { name: string; matchId?: string; home?: string; away?: string; at?: number }): Promise<RefereeView | null> {
  const key = `${opts.name}|${opts.matchId || ''}`;
  if (cache.has(key)) return cache.get(key)!;

  let matchId = /^\d+$/.test(opts.matchId || '') ? opts.matchId! : '';
  if (!matchId && opts.home && opts.away && opts.at) {
    matchId = String((await findMatch(opts.home, opts.away, new Date(opts.at)).catch(() => null)) || '');
  }
  let down = false;
  const d = matchId ? await fmbGet<any>(`/matchDetails?matchId=${matchId}`, 60 * 60_000).catch(() => { down = true; return null; }) : null;
  const r = d?.content?.matchFacts?.infoBox?.Referee || null;
  const name = fixText(String(r?.text || opts.name || ''));
  if (!name) return null;

  const w = await wiki(name);

  const view: RefereeView = {
    id: String(r?.id || ''),
    name,
    country: String(r?.country || ''),
    flag: String(r?.imgUrl || ''),
    photo: r?.id ? `https://images.fotmob.com/image_resources/playerimages/${r.id}.png` : w.photo,
    photoAlt: r?.id ? w.photo : '',
    about: w.about,
    born: w.born,
    league: fixText(String(r?.leagueName || '')),
    leagueId: String(r?.leagueId || d?.general?.parentLeagueId || d?.general?.leagueId || ''),
    // FotMob's own figures, labelled as the longer record they are; the screen
    // swaps in this season's from refereeSeason() once the league is read.
    stats: statsOf(r?.stats),
    thisSeason: false,
    matches: [],
  };
  if (!down && !w.down) cache.set(key, view);
  else if (!refereeHasInfo(view)) throw new Error('referee sources unanswered');
  return view;
}

/** Whether there is anything to show beyond the name. */
export const refereeHasInfo = (v: RefereeView | null): v is RefereeView =>
  !!v && !!(v.id || v.stats.length || v.photo || v.country);
