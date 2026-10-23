// High-resolution transparent crests from football-logos.cc.
//
// Flashscore is the widest feed but serves 30×30 badges, and the directories in
// data/crest.ts do not know many of the clubs only Flashscore lists (Công An Hà
// Nội, most of the Balkans). football-logos.cc publishes a curated, transparent
// 256×256 PNG for some 4,200 clubs. The index (data/footballLogos.json) is built
// from its country pages — `[category/slug, contentHash, displayName]` — so a
// lookup is a synchronous map read with no request until the image itself.
//
// Matching is strict, because a wrong crest is worse than a blurry one:
//   - the whole name has to agree, short tokens included — "SC São Paulo" is not
//     São Paulo FC and "Santa Cruz MT" is not Santa Cruz of Recife. Only the
//     generic "football club" marks (FC, FK, AFC…) and squad markers (U20, W,
//     II) are set aside, since a youth or women's side wears the club's crest;
//   - the club's country, from the feed section the row sits in, has to be the
//     logo's country — Colombia's Boca Juniors never gets Argentina's;
//   - in a continental section, which names no country, only a distinctive
//     multi-word name with a single club behind it in the whole index is taken —
//     so Yemen's Al Wahda never wears the Emirati club's crest.
// What resolved with a country is then remembered by name, for screens that
// only know the club's name (a team page, a match header).

import RAW from './footballLogos.json';

const BASE = 'https://assets.football-logos.cc/logos';

// A display name the site gives that another club is better known by: FCSB is
// listed as "FC Steaua București", which is also the name of a different club.
const SKIP_NAMES = new Set(['fc steaua bucuresti']);

const GENERIC = /\b(fc|fk|afc|cf|cfc|ofk|club de futbol|football club|futbol club)\b/g;
const SQUAD = /\b(u ?\d{2}|under \d{2}|w|women|womens|ladies|fem|feminino|femenino|ii|iii|b|2|reserves?)$/;

function norm(s: string): string {
  return s.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ı/g, 'i')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The name as matched: whole, minus the generic and squad marks. */
function keyOf(name: string): string {
  let k = norm(name).replace(GENERIC, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2 && SQUAD.test(k); i++) k = k.replace(SQUAD, '').trim();
  return k;
}

// Feed country names that are not simply the site's category slug.
const ALIAS: Record<string, string> = {
  'united states': 'usa', 'korea republic': 'south-korea', 'republic of korea': 'south-korea',
  'ireland': 'republic-of-ireland', 'united arab emirates': 'uae', 'czechia': 'czech-republic',
  'bosnia herzegovina': 'bosnia-and-herzegovina', 'bosnia': 'bosnia-and-herzegovina', 'macedonia': 'north-macedonia',
  'turkiye': 'turkey', 'hong kong china': 'hong-kong', 'chinese taipei': 'taiwan',
};
const catOf = (country: string): string => {
  const c = norm(country);
  return ALIAS[c] || c.replace(/ /g, '-');
};

// Continental and worldwide sections name no club's country.
const NOT_A_COUNTRY = /^(international|world|europe|asia|africa|oceania|north-central-america|south-america|americas|concacaf|conmebol|uefa|afc|caf|ofc|fifa|club-friendlies|friendlies)$/;

type Entry = { cat: string; url: string };
let index: Map<string, Entry[]> | null = null;

function build(): Map<string, Entry[]> {
  const map = new Map<string, Entry[]>();
  for (const [path, hash, name] of RAW as [string, string, string][]) {
    const i = path.indexOf('/');
    const cat = path.slice(0, i), slug = path.slice(i + 1);
    const url = `${BASE}/${cat}/256x256/${slug}.${hash}.png`;
    // The display name and the slug both name the club ("Thể Công – Viettel",
    // "the-cong-viettel"); either is how a feed may spell it.
    const keys = new Set([keyOf(slug.replace(/-/g, ' '))]);
    if (!SKIP_NAMES.has(norm(name))) keys.add(keyOf(name));
    for (const k of keys) {
      if (!k) continue;
      const list = map.get(k) || [];
      if (!list.some((e) => e.url === url)) list.push({ cat, url });
      map.set(k, list);
    }
  }
  return map;
}

const resolved = new Map<string, string>();
const placesOf = new Map<string, Set<string>>();
const byKey = new Map<string, Set<string>>();
const keyPlaces = new Map<string, Set<string>>();

/**
 * A sharp transparent crest for this club as it appears in a section of the
 * given country, or nothing when unknown or not certain.
 */
export function footballLogoFor(name: string | undefined, country: string | undefined): string | undefined {
  if (!name) return undefined;
  if (!index) index = build();
  const k = keyOf(name);
  const list = k ? index.get(k) : undefined;
  if (!list?.length) return undefined;
  // A women's side is often a separate club in its own right ("Seoul W" is not
  // FC Seoul); only a distinctive multi-word name is trusted to share a crest.
  if (/\b(w|women|womens|ladies|fem|feminino|femenino)$/.test(norm(name)) && !k.includes(' ')) return undefined;
  const cat = country ? catOf(country) : '';
  let url: string | undefined;
  if (cat && !NOT_A_COUNTRY.test(cat)) {
    const mine = list.filter((e) => e.cat === cat);
    url = mine.length === 1 ? mine[0].url : undefined;
  } else {
    const words = k.split(' ').filter((w) => w.length >= 3 && w !== 'al' && w !== 'el');
    url = list.length === 1 && words.length >= 2 ? list[0].url : undefined;
  }
  // Two clubs can share a name across countries (Boca Juniors of Argentina and
  // of Colombia). The by-name answer is only given when every country the name
  // was seen in agrees on one crest.
  const n = norm(name);
  if (cat && !NOT_A_COUNTRY.test(cat)) {
    const set = placesOf.get(n) || new Set<string>();
    set.add(cat);
    placesOf.set(n, set);
    // …and under the base name, so a youth side of the Colombian Boca Juniors
    // never borrows the Argentine club's crest.
    const kp = keyPlaces.get(k) || new Set<string>();
    kp.add(cat);
    keyPlaces.set(k, kp);
  }
  if (url) {
    resolved.set(n, url);
    const set = byKey.get(k) || new Set<string>();
    set.add(url);
    byKey.set(k, set);
  }
  return url;
}

/** The crest already resolved for this exact club name, for screens with no country. */
export function footballLogo(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const n = norm(name);
  if ((placesOf.get(n)?.size || 0) > 1) return undefined;
  const hit = resolved.get(n);
  if (hit) return hit;
  // The same club under another squad's name: "Reggina U20" resolved in an
  // Italian section answers for "Reggina", and the other way round — a youth or
  // reserve side wears its club's crest. Only when every resolution under that
  // base name agreed on one crest.
  const k = keyOf(name);
  if ((keyPlaces.get(k)?.size || 0) > 1) return undefined;
  const urls = k ? byKey.get(k) : undefined;
  return urls && urls.size === 1 ? [...urls][0] : undefined;
}
