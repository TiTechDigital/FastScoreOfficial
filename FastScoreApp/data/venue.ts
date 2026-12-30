// A ground, and the club that plays there.
//
// FotMob's club response holds the facts it keeps on a stadium — name, city,
// capacity, the year it opened, the surface, where it is — and the club's home
// matches, each of which carries the crowd in its match facts. What it does not
// have is a picture, or when the club itself was founded. Those come from
// Wikipedia (the photo and a line about the ground) and Wikidata (the founding
// date), the same open sources the app already reads squads and old tables from.
//
// Opened without a club (a match's info card names only the ground), the page
// still has Wikipedia's photo and facts to show.

import { fmbGet } from './fmb';
import { fixText } from './espn';

export type VenueMatch = {
  id: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  score: string;
  at: number;
  competition: string;
  attendance: number;
};

export type VenueView = {
  name: string;
  city: string;
  country: string;
  photo: string;
  about: string;
  capacity: number;
  opened: number;
  surface: string;
  lat: number;
  lon: number;
  club: { id: string; name: string; crest: string; color: string } | null;
  founded: number;
  /** Mean crowd over the home matches sampled; 0 when none reported one. */
  avgAttendance: number;
  highAttendance: number;
  matches: VenueMatch[];
};

const WIKI = 'https://en.wikipedia.org';
const WD = 'https://www.wikidata.org/w/api.php';
const UA = { 'Api-User-Agent': 'FastScore/1.0 (football scores app)' };
const TEAM_LOGO = 'https://images.fotmob.com/image_resources/logo/teamlogo';

// Requests that went unanswered. The helpers below turn a failure into "nothing
// found", so the page asks this whether nothing found really means nothing there.
let unanswered = 0;
async function json(url: string): Promise<any> {
  const res = await fetch(url, { headers: UA }).catch((e) => { unanswered++; throw e; });
  if (res.status === 429 || res.status >= 500) unanswered++;
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// A Wikipedia article's summary — the lead image and the one-line description.
async function summary(title: string): Promise<any | null> {
  try {
    const d = await json(`${WIKI}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    return d?.type === 'standard' ? d : null;
  } catch {
    return null;
  }
}

// The best article for a query, with its Wikidata id.
async function searchArticle(q: string): Promise<{ title: string; qid: string } | null> {
  try {
    const d = await json(`${WIKI}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=1&prop=pageprops&ppprop=wikibase_item&format=json&origin=*`);
    const page: any = Object.values(d?.query?.pages || {})[0];
    return page ? { title: String(page.title), qid: String(page.pageprops?.wikibase_item || '') } : null;
  } catch {
    return null;
  }
}

async function claims(qid: string): Promise<Record<string, any[]>> {
  if (!qid) return {};
  try {
    const d = await json(`${WD}?action=wbgetentities&ids=${qid}&props=claims&format=json&origin=*`);
    return d?.entities?.[qid]?.claims || {};
  } catch {
    return {};
  }
}
const yearOf = (c: Record<string, any[]>, p: string): number => {
  const t = String(c[p]?.[0]?.mainsnak?.datavalue?.value?.time || '');
  const m = /^\+?(\d{4})/.exec(t);
  return m ? Number(m[1]) : 0;
};
const amountOf = (c: Record<string, any[]>, p: string): number => {
  // The latest figure is listed last (Anfield: 53,394 then 61,276).
  const all = (c[p] || []).map((x) => Number(String(x?.mainsnak?.datavalue?.value?.amount || '').replace('+', ''))).filter((n) => n > 0);
  return all.length ? all[all.length - 1] : 0;
};

// A wide image, not the 330px thumbnail the summary links by default.
const wide = (src: string) => src.replace(/\/\d+px-([^/]+)$/, '/1280px-$1');

// A real photograph of the ground — not a club crest, a competition logo, or the
// SVG location-map many stadium infoboxes link. A club's Wikipedia article leads
// with its badge, and the stadium test below used to let those through (it
// matched the word "football"), so the badge became the "stadium photo" — the
// Lens bug. Rejected by filename.
// Reject crests, competition logos and anything SVG (a league badge comes through
// as "Russian_Second_League.svg.png" — an SVG rendered to PNG — which the old
// `.svg$` test missed, so the Second League logo showed as Gazovik's "stadium").
const NOT_PHOTO = /logo|crest|badge|escudo|wappen|scudetto|seal|wordmark|emblem|icon|league|cup|championship|\.svg/i;
const isPhoto = (src: string) => !!src && !NOT_PHOTO.test(src);

// A Wikidata image claim (P18) → a Commons file URL at a usable width. This is
// the image the stadium's own data entity points at, so it is a building photo
// rather than whatever a page summary happened to lead with.
const commonsImage = (file: string) =>
  file ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(String(file).replace(/ /g, '_'))}?width=1280` : '';

// A venue word — specific to a ground. NOT "football"/"sports", which also
// appear in a club's or a league's description: matching those is what let the
// "Russian Second League" article through as Gazovik's stadium.
const VENUE_WORD = /\b(stadium|arena|ground|stadion|estadio|estadi|stadio|stade|ballpark|velodrome|racecourse|park|field|venue)\b/i;
// A club, a league or a cup — not a ground. Its lead image is a badge or a
// competition logo, never a photo of the pitch.
const NOT_VENUE = /\b(club|team|league|cup|championship|competition|division|f\.?c\.?|c\.?f\.?|s\.?c\.?|società)\b/i;
const looksLikeVenue = (a: any): boolean => {
  if (!a) return false;
  const desc = String(a.description || '');
  // Explicitly a ground — a venue even when it also names the club that plays
  // there ("Football stadium in Orenburg, home of FC Orenburg").
  if (VENUE_WORD.test(desc)) return true;
  // A club / league / cup → reject outright; its image is a badge.
  if (NOT_VENUE.test(desc)) return false;
  // Otherwise it has to actually mention a venue word somewhere, not merely the
  // word "football".
  return VENUE_WORD.test(`${desc} ${a.extract || ''}`);
};

const pair = (pairs: any, want: string): string => {
  for (const p of Array.isArray(pairs) ? pairs : []) if (String(p?.[0] || '').toLowerCase() === want) return String(p?.[1] ?? '');
  return '';
};

const groundKey = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(stadium|stadion|stadio|estadio|estadi|stade|arena|park|ground|the|de|del|di|du)\b/g, '').replace(/[^a-z0-9]/g, '');
function sameGround(a: string, b: string): boolean {
  const x = groundKey(a), y = groundKey(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

// Wikidata as a last resort for the photo. Many grounds — especially outside the
// English-speaking world — have no English Wikipedia article but do have a
// Wikidata entity carrying a photo (P18). Gazovik Stadium in Orenburg is one: no
// en.wiki page, but Q4131718 holds "Orenburg Stadium.jpg". Searched by name, and
// only an entity whose description reads as a venue is trusted, so a club of the
// same name can never supply its badge here.
async function wikidataVenueImage(name: string, city: string): Promise<string> {
  // The distinctive part of the name, with the generic venue word stripped:
  // FotMob says "Stadion Gazovik", the Wikidata entity is "Gazovik Stadium", and
  // the two only meet on "Gazovik". Searched as "{core} stadium" first, which is
  // what the entity's own label looks like.
  const core = name.replace(new RegExp(VENUE_WORD, 'gi'), '').replace(/\s+/g, ' ').trim();
  const terms = [core ? `${core} stadium` : '', name, core && city ? `${core} ${city}` : ''].filter(Boolean);
  for (const term of terms) {
    try {
      const d = await json(`${WD}?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&format=json&limit=7&origin=*`);
      for (const hit of d?.search || []) {
        const desc = String(hit?.description || '');
        // A venue entity, and never a club / league / cup.
        if (!VENUE_WORD.test(desc) || NOT_VENUE.test(desc)) continue;
        const c = await claims(String(hit.id));
        const url = commonsImage(String(c['P18']?.[0]?.mainsnak?.datavalue?.value || ''));
        if (isPhoto(url)) return url;
      }
    } catch {}
  }
  return '';
}

/** Whether the page would have anything to show beyond the name. */
export const venueHasInfo = (v: VenueView | null): v is VenueView =>
  !!v && !!(v.photo || v.capacity || v.opened || v.club || v.avgAttendance);

const cache = new Map<string, VenueView>();
export const cachedVenue = (name: string, teamId = '') => cache.get(`${teamId}|${name}`);

export async function loadVenue(name: string, teamId = ''): Promise<VenueView | null> {
  const asked = teamId;
  const key = `${asked}|${name}`;
  if (cache.has(key)) return cache.get(key)!;

  const before = unanswered;
  let team = /^\d+$/.test(teamId) ? await fmbGet<any>(`/teams?id=${teamId}`).catch(() => { unanswered++; return null; }) : null;
  // Opened from a match: the home side's ground is only this one when the names
  // agree — a final at a neutral ground, a borrowed stadium, is not theirs.
  if (team && name && !sameGround(String(team?.overview?.venue?.widget?.name || ''), name)) { team = null; teamId = ''; }
  const ov = team?.overview?.venue || {};
  const venueName = fixText(String(ov?.widget?.name || name || ''));
  if (!venueName) return null;
  const city = fixText(String(ov?.widget?.city || ''));
  const clubName = fixText(String(team?.details?.name || ''));

  // The ground's article: by its own title first, then by search, and only if it
  // reads as a ground — "Anfield" is the stadium, but a bare name can be a town.
  let art = await summary(venueName);
  if (!looksLikeVenue(art)) {
    const hit = await searchArticle(`${venueName} ${city} stadium`);
    art = hit ? await summary(hit.title) : null;
    if (!looksLikeVenue(art)) art = null;
  }
  const venueClaims = await claims(String(art?.wikibase_item || ''));

  // The club's founding year, from its own article.
  let founded = 0;
  if (clubName) {
    const hit = await searchArticle(`${clubName} football club`);
    if (hit && hit.title.toLowerCase().includes(clubName.toLowerCase().split(' ')[0])) founded = yearOf(await claims(hit.qid), 'P571');
  }

  // Crowds: the last eight home matches played, each one's match facts.
  const fx: any[] = team?.fixtures?.allFixtures?.fixtures || [];
  const home = fx
    .filter((f) => f?.status?.finished && String(f?.home?.id) === teamId && !f?.status?.cancelled)
    .sort((a, b) => Date.parse(b.status.utcTime) - Date.parse(a.status.utcTime))
    .slice(0, 8);
  const matches: VenueMatch[] = await Promise.all(home.map(async (f) => {
    const d = await fmbGet<any>(`/matchDetails?matchId=${f.id}`, 24 * 60 * 60_000).catch(() => null);
    const box = d?.content?.matchFacts?.infoBox || {};
    // Played away from home this once (a ground share, a closed stand moved the
    // match): its crowd is not this ground's.
    const there = !box?.Stadium?.name || fixText(String(box.Stadium.name)) === venueName;
    return {
      id: String(f.id),
      home: fixText(String(f.home?.name || '')),
      away: fixText(String(f.away?.name || '')),
      homeId: String(f.home?.id || ''),
      awayId: String(f.away?.id || ''),
      score: String(f.status?.scoreStr || ''),
      at: Date.parse(String(f.status?.utcTime || '')) || 0,
      competition: fixText(String(f.tournament?.name || d?.general?.leagueName || '')),
      attendance: there ? Number(String(box?.Attendance || '').replace(/[^0-9]/g, '')) || 0 : 0,
    };
  }));
  const crowds = matches.map((m) => m.attendance).filter((n) => n > 0);

  const [lat, lon] = (ov?.widget?.location || []).map(Number);
  // The lead image first (best framing), but only if it is a real photo and not
  // a crest; otherwise the stadium's own Wikidata image. Fixes grounds that came
  // back as a club badge (Lens) and leaves a real photo untouched.
  const thumb = art?.thumbnail?.source ? wide(String(art.thumbnail.source)) : '';
  const p18 = commonsImage(String(venueClaims['P18']?.[0]?.mainsnak?.datavalue?.value || ''));
  // Wikipedia first (best framing), then the article's Wikidata image, then a
  // Wikidata search by name for grounds with no English article at all.
  const photo = [thumb, p18].find(isPhoto) || await wikidataVenueImage(venueName, city);
  const view: VenueView = {
    name: venueName,
    city: city || '',
    country: '',
    photo,
    about: String(art?.description || ''),
    capacity: Number(pair(ov?.statPairs, 'capacity')) || amountOf(venueClaims, 'P1083'),
    opened: Number(pair(ov?.statPairs, 'opened')) || yearOf(venueClaims, 'P1619') || yearOf(venueClaims, 'P571'),
    surface: pair(ov?.statPairs, 'surface'),
    lat: lat || Number(art?.coordinates?.lat) || 0,
    lon: lon || Number(art?.coordinates?.lon) || 0,
    club: clubName ? {
      id: teamId,
      name: clubName,
      crest: `${TEAM_LOGO}/${teamId}.png`,
      color: String(team?.overview?.teamColors?.darkMode || team?.details?.teamColor || ''),
    } : null,
    founded,
    avgAttendance: crowds.length ? Math.round(crowds.reduce((a, b) => a + b, 0) / crowds.length) : 0,
    highAttendance: crowds.length ? Math.max(...crowds) : 0,
    matches,
  };
  // Kept only when every source answered, so the next visit can fill the gaps.
  if (unanswered === before) cache.set(key, view);
  else if (!venueHasInfo(view)) throw new Error('venue sources unanswered');
  return view;
}
