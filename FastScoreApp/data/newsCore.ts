// Gathering football news: the feeds, reading them, and folding the articles
// that are about the same thing into one story. Pure — no React Native imports —
// because two things run it: the app (data/news.ts), and the news server in
// news-worker/, which writes an original article for each story.
//
// Six feeds are read — BBC Sport, the Guardian, Sky Sports, ESPN, talkSPORT and
// FourFourTwo — and "Tuchel praises England after 7-0 win" from three outlets is
// one story with three sources, not three items. A story covered by more
// outlets, and a newer one, ranks higher.

export type NewsSource = { name: string; url: string; title: string };

export type NewsStory = {
  id: string;
  title: string;
  summary: string;
  /** A written article, when the AI writer produced the story. */
  body?: string;
  image: string;
  /** Newest publication time among its sources, ms. */
  at: number;
  sources: NewsSource[];
  live?: boolean;
  /**
   * The clubs or national teams the story is about, named as they are commonly
   * known — set by the news server, and what the app draws a written article's
   * header from (their crests), since the outlets' photos are not ours to use.
   */
  teams?: string[];
  /** Crest URLs, in the same order as `teams`, when the writer knows them. */
  teamLogos?: string[];
  /** "Transfers", "Match report", "Preview"… */
  category?: string;
  /** The match an article is about, as a nav id, for a link to its page. */
  matchId?: string;
};

export type Feed = { name: string; url: string; weight: number };

export const FEEDS: Feed[] = [
  { name: 'BBC Sport', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml', weight: 1.2 },
  { name: 'The Guardian', url: 'https://www.theguardian.com/football/rss', weight: 1.1 },
  { name: 'Sky Sports', url: 'https://www.skysports.com/rss/11095', weight: 1.1 },
  { name: 'ESPN', url: 'https://www.espn.com/espn/rss/soccer/news', weight: 1 },
  { name: 'talkSPORT', url: 'https://talksport.com/football/feed/', weight: 0.8 },
  { name: 'FourFourTwo', url: 'https://www.fourfourtwo.com/feeds/all', weight: 0.8 },
];

const KEY = 'fs.news.v1';
const FRESH_MS = 10 * 60_000;
const MAX_AGE_MS = 3 * 24 * 60 * 60_000;
const TIMEOUT_MS = 12_000;

// Not news: broadcast guides, betting, shopping.
const NOT_NEWS = /how to watch|live stream|tv channel|betting|\bodds\b|\btips\b|predictions?\b|best .* (deals|kits)|buy |discount|vpn/i;

// XML
//
// RSS is regular enough that a full XML parser is not worth shipping: every
// field this needs is a flat tag inside an <item>.

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
export const decode = (s: string): string =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });

const unCdata = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');

const tag = (item: string, name: string): string => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(item);
  return m ? unCdata(m[1]).trim() : '';
};

// Entities can be double-encoded (talkSPORT's "&amp;#8216;"), so decoding runs
// until the text stops changing.
export const clean = (html: string): string => {
  let s = html;
  for (let i = 0; i < 3; i++) {
    const next = decode(s);
    if (next === s) break;
    s = next;
  }
  return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
};

const firstSentences = (text: string, max = 260): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
};

function imageOf(item: string): string {
  // The widest media:content, when a feed lists several sizes (the Guardian).
  let best = '', bestW = 0;
  for (const m of item.matchAll(/<media:content[^>]*url="([^"]+)"[^>]*>/gi)) {
    const w = parseInt(/width="(\d+)"/.exec(m[0])?.[1] || '0', 10);
    if (!best || w > bestW) { best = m[1]; bestW = w; }
  }
  if (!best) best = /<media:thumbnail[^>]*url="([^"]+)"/i.exec(item)?.[1] || '';
  if (!best) best = /<enclosure[^>]*url="([^"]+)"[^>]*type="image/i.exec(item)?.[1]
    || /<enclosure[^>]*type="image[^"]*"[^>]*url="([^"]+)"/i.exec(item)?.[1] || '';
  if (!best) {
    // An <img> in the body, skipping tracking pixels.
    const body = decode(tag(item, 'content:encoded') || tag(item, 'dc:content') || tag(item, 'description'));
    for (const m of body.matchAll(/<img[^>]*src="([^"]+)"/gi)) {
      if (!/imrworldwide|pixel|1x1|feedburner/i.test(m[1])) { best = m[1]; break; }
    }
  }
  best = decode(best);
  // BBC lists a 240px thumbnail; the same image is served at 976.
  best = best.replace(/(ichef\.bbci\.co\.uk\/ace\/standard\/)\d+\//, '$1976/');
  return best.startsWith('http://') ? 'https://' + best.slice(7) : best;
}

// RSS dates ("Sun, 04 Oct 2026 13:41:00 BST", "Sun, 4 Oct 2026 08:56:10 EST",
// "... +0000") parsed by hand. Hermes, the engine the app runs on, does not
// promise to read this format — Date.parse gave NaN for it on the phone, so every
// article was dropped as undated and the tab was empty — even though Node, where
// this was tested, reads it fine.
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const ZONES: Record<string, number> = {
  gmt: 0, utc: 0, ut: 0, z: 0, bst: 60, ist: 60, cet: 60, cest: 120, eet: 120, eest: 180,
  est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420,
};
export function parseFeedDate(raw: string): number {
  const s = String(raw || '').trim();
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([A-Za-z]+|[+-]\d{4})?/.exec(s);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon == null) return 0;
    let off = 0;
    const z = m[7] || 'GMT';
    if (/^[+-]\d{4}$/.test(z)) off = (z[0] === '-' ? -1 : 1) * (parseInt(z.slice(1, 3), 10) * 60 + parseInt(z.slice(3), 10));
    else off = ZONES[z.toLowerCase()] ?? 0;
    return Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +(m[6] || 0)) - off * 60_000;
  }
  // ISO 8601 (dc:date), which every engine reads.
  const iso = Date.parse(s);
  return isFinite(iso) ? iso : 0;
}

export type Item = { feed: Feed; title: string; summary: string; image: string; link: string; at: number; live: boolean };

function parse(xml: string, feed: Feed): Item[] {
  const out: Item[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0];
    const title = clean(tag(it, 'title'));
    const link = clean(tag(it, 'link')) || clean(tag(it, 'guid'));
    if (!title || !/^https?:/.test(link) || NOT_NEWS.test(title)) continue;
    // Sky's football feed carries the odd racing or rugby story; the URL says.
    if (feed.name === 'Sky Sports' && !/\/football\//.test(link)) continue;
    // A date that cannot be read is no reason to lose the article — it is in the
    // feed now, so it is recent; only one known to be old is dropped.
    const at = parseFeedDate(tag(it, 'pubDate') || tag(it, 'dc:date')) || Date.now();
    if (Date.now() - at > MAX_AGE_MS) continue;
    const raw = tag(it, 'description') || tag(it, 'content:encoded') || tag(it, 'dc:content');
    const summary = firstSentences(clean(raw));
    // Live blogs: the Guardian's /live/ pages, Sky's /live-blog/ ones (whose
    // titles do not always say so) and anything the feed files as a liveblog.
    const live = /\/live-blog\//.test(link) || (/\blive\b/i.test(title) && /\/live\//.test(link)) || /liveblog/i.test(tag(it, 'category'));
    out.push({ feed, title: title.replace(/\s+LIVE!?\s*$/i, ''), summary, image: imageOf(it), link, at, live });
  }
  return out;
}

export async function fetchFeed(feed: Feed): Promise<Item[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(feed.url, { signal: ctrl.signal });
    if (!res.ok) return [];
    return parse(await res.text(), feed);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// grouping the same story

const STOP = new Set(('the a an and or but of to in on at for with from by as is are was were be been has have had will would ' +
  'after before over under into out up down off about than then this that these those it its his her their they he she ' +
  'we you your our not no new says say said could can may might must should just more most how why what who when where ' +
  'v vs live latest news report reports update updates first last two three one win wins beat beats draw game match ' +
  'season week day back set get gets got make makes made take takes big all amid ahead still now ' +
  'hits hit hat trick red card sees returns return handed hand gossip injury injured report star stars boost ' +
  'update league premier club clubs champions cup final title goal goals player players manager boss fans ' +
  'explained options more major key top sunday saturday monday friday weekend international break').split(' '));

const nfd = (s: string) => { try { return s.normalize('NFD'); } catch { return s; } };
const fold = (s: string) => nfd(s).replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]s\b/g, '');

// What a headline is about: its content words, and separately the ones written
// with a capital somewhere other than the start — names of players, clubs,
// places, which is what actually identifies a story.
type Key = { all: Set<string>; names: Set<string> };
const keyOf = (title: string): Key => {
  const all = new Set<string>(), names = new Set<string>();
  const parts = fold(title).split(/[^A-Za-z0-9]+/).filter(Boolean);
  parts.forEach((raw, i) => {
    const w = raw.toLowerCase();
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) return;
    all.add(w);
    if (i > 0 && /^[A-Z]/.test(raw)) names.add(w);
  });
  return { all, names };
};

// Two headlines are the same story when they share at least two content words,
// at least half of the shorter headline's, and at least one name — "hits
// hat-trick" alone is not a story — and were published within two days.
const SAME_MS = 48 * 60 * 60_000;
const sameStory = (a: Key, b: Key): boolean => {
  let shared = 0, named = 0;
  for (const w of a.all) if (b.all.has(w)) { shared++; if (a.names.has(w) || b.names.has(w)) named++; }
  return shared >= 2 && named >= 1 && shared / Math.min(a.all.size, b.all.size) >= 0.5;
};

export const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

export function group(items: Item[]): NewsStory[] {
  // Each article is compared with the first article of each story so far, not
  // with every member: matching any member let A join B and B join C, and a
  // story about City's charges ended up holding one about German promotion.
  // Newest first, so a story's first article is its most recent take.
  const sorted = [...items].sort((a, b) => b.at - a.at);
  const seeds: { key: Key; at: number; items: Item[] }[] = [];
  for (const it of sorted) {
    const key = keyOf(it.title);
    const home = seeds.find((g) => Math.abs(g.at - it.at) <= SAME_MS && sameStory(g.key, key));
    if (home) home.items.push(it);
    else seeds.push({ key, at: it.at, items: [it] });
  }
  const groups = seeds.map((g) => g.items);

  const stories: (NewsStory & { score: number })[] = [];
  for (const g of groups) {
    // One source per outlet: an outlet's own follow-ups are not more coverage.
    const byOutlet = new Map<string, Item>();
    for (const it of g.sort((a, b) => b.at - a.at)) if (!byOutlet.has(it.feed.name)) byOutlet.set(it.feed.name, it);
    const list = [...byOutlet.values()];
    // The lead: the best-weighted outlet with a picture and something to say.
    const lead = [...list].sort((a, b) =>
      (+!!b.image - +!!a.image) || (+!!b.summary - +!!a.summary) || (b.feed.weight - a.feed.weight))[0];
    const at = Math.max(...list.map((x) => x.at));
    const hours = (Date.now() - at) / 3_600_000;
    const weight = list.reduce((n, x) => n + x.feed.weight, 0);
    stories.push({
      id: hash(lead.link),
      title: lead.title,
      summary: lead.summary || list.find((x) => x.summary)?.summary || '',
      image: lead.image || list.find((x) => x.image)?.image || '',
      at,
      live: list.some((x) => x.live),
      sources: list.map((x) => ({ name: x.feed.name, url: x.link, title: x.title })),
      // Coverage counts for more than recency, but a day-old story with two
      // sources still sits below one from the last hour with one.
      score: weight * 1.6 + Math.max(0, 24 - hours) / 8,
    });
  }
  return stories.sort((a, b) => b.score - a.score).map(({ score, ...s }) => s);
}

/** Every feed, fetched in parallel and grouped by story, best first. */
export async function gatherStories(): Promise<NewsStory[]> {
  const all = (await Promise.all(FEEDS.map(fetchFeed))).flat();
  return group(all);
}
