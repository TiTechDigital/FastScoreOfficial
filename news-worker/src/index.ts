// FastScore's news server.
//
// Every 30 minutes (wrangler.toml) it gathers the football feeds the app used to
// read itself, groups them by story (../FastScoreApp/data/newsCore.ts), reads
// the full text of each source article, and has DeepSeek write FastScore's own
// article for every story it has not written yet (src/write.ts). The articles
// are kept in KV and served to the app at GET /stories.
//
// The app shows these as its own: no outlet names, no links out, nothing opened
// in a browser. Which outlets a story came from is still kept here, under
// `sources:{id}`, so any article can be checked against its reporting.

import { gatherStories, type NewsStory } from '../../FastScoreApp/data/newsCore';
import { articleText } from './extract';
import { writeArticle } from './write';

export interface Env {
  NEWS: KVNamespace;
  DEEPSEEK_API_KEY: string;
  DEEPSEEK_MODEL?: string;
  RUN_KEY?: string;
  MAX_NEW_PER_RUN?: string;
  KEEP?: string;
}

// source URL → the article written from it ('' when the model declined it), and when.
type Seen = Record<string, { id: string; at: number }>;

const SEEN_TTL_MS = 5 * 24 * 60 * 60_000;
const MAX_SOURCES = 3;

const json = (data: unknown, maxAge = 60) =>
  new Response(JSON.stringify(data), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': `public, max-age=${maxAge}`,
      'access-control-allow-origin': '*',
    },
  });

async function run(env: Env): Promise<{ written: number; skipped: number; failed: number }> {
  const maxNew = Math.max(0, parseInt(env.MAX_NEW_PER_RUN || '4', 10) || 4);
  const keep = Math.max(10, parseInt(env.KEEP || '60', 10) || 60);
  const model = env.DEEPSEEK_MODEL || 'deepseek-v4-pro';

  const [stories, seen, published] = await Promise.all([
    gatherStories(),
    env.NEWS.get<Seen>('seen', 'json').then((v) => v || {}),
    env.NEWS.get<NewsStory[]>('stories', 'json').then((v) => v || []),
  ]);

  // Live blogs change by the minute and are not one story; everything any of
  // whose sources has been handled before is not new.
  const fresh = stories.filter((s) => !s.live && !s.sources.some((src) => seen[src.url]));

  const written: NewsStory[] = [];
  let skipped = 0, failed = 0, attempts = 0;
  for (const story of fresh) {
    if (written.length >= maxNew || attempts >= maxNew * 2) break;
    attempts++;
    const sources = story.sources.slice(0, MAX_SOURCES);
    const texts = await Promise.all(sources.map((s) => articleText(s.url)));
    // Nothing to write from: no source page could be read and the feed summary
    // alone is a sentence.
    if (!texts.some((t) => t.length > 400) && story.summary.length < 200) {
      for (const s of story.sources) seen[s.url] = { id: '', at: Date.now() };
      skipped++;
      continue;
    }
    let out;
    try {
      out = await writeArticle(env.DEEPSEEK_API_KEY, model, sources.map((s, i) => ({
        title: s.title,
        summary: i === 0 ? story.summary : '',
        text: texts[i],
      })));
    } catch (err) {
      // An API error (rate limit, overload) is retried on the next run.
      console.error('write failed', story.title, err);
      failed++;
      continue;
    }
    if (!out) { failed++; continue; }
    if (out.skip) {
      for (const s of story.sources) seen[s.url] = { id: '', at: Date.now() };
      skipped++;
      continue;
    }
    const article: NewsStory = {
      id: story.id,
      title: out.headline.trim(),
      summary: out.standfirst.trim(),
      body: out.body.trim(),
      image: '',
      at: story.at,
      sources: [],
      teams: out.teams.slice(0, 3),
      category: out.category,
    };
    written.push(article);
    for (const s of story.sources) seen[s.url] = { id: article.id, at: Date.now() };
    await env.NEWS.put(`sources:${article.id}`, JSON.stringify(story.sources), { expirationTtl: 30 * 24 * 60 * 60 });
  }

  // Forget sources old enough that they can no longer reappear in a feed.
  const now = Date.now();
  for (const [url, v] of Object.entries(seen)) if (now - v.at > SEEN_TTL_MS) delete seen[url];

  const next = [...written, ...published.filter((p) => !written.some((w) => w.id === p.id))]
    .sort((a, b) => b.at - a.at)
    .slice(0, keep);

  await Promise.all([
    env.NEWS.put('seen', JSON.stringify(seen)),
    written.length ? env.NEWS.put('stories', JSON.stringify(next)) : Promise.resolve(),
  ]);
  return { written: written.length, skipped, failed };
}

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(run(env).then((r) => console.log('run', r)));
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/stories') {
      return json((await env.NEWS.get('stories', 'json')) || []);
    }
    // A run by hand: GET /run?key=<RUN_KEY>. Useful right after deploying, so
    // the app has articles without waiting for the first scheduled run.
    if (url.pathname === '/run') {
      if (!env.RUN_KEY || url.searchParams.get('key') !== env.RUN_KEY) return new Response('Forbidden', { status: 403 });
      return json(await run(env), 0);
    }
    return new Response('Not found', { status: 404 });
  },
};
