// The News tab's stories — two kinds, mixed by time:
//
//   • FastScore's own articles: match reports and previews the app writes
//     itself from match data (data/matchnews.ts). Free, no API, read in full in
//     the app.
//   • Everything else — transfers, injuries, interviews — as the outlets'
//     headlines, gathered from their feeds (data/newsCore.ts), each opening the
//     outlet's article.
//
// If a news server is ever configured (data/config.ts NEWS_API_URL, see
// news-worker/), its written articles replace the outlets' headlines.

import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NEWS_API_URL } from './config';
import { gatherStories, type NewsStory } from './newsCore';
import { matchArticles } from './matchnews';

export type { NewsStory, NewsSource } from './newsCore';
export { parseFeedDate } from './newsCore';

const KEY = 'fs.news.v3';
const FRESH_MS = 10 * 60_000;

// loading

let stories: NewsStory[] = [];
let fetchedAt = 0;
let inflight: Promise<NewsStory[]> | null = null;
let hydrated = false;
const listeners = new Set<() => void>();
const emit = () => { for (const fn of listeners) fn(); };

async function fromAi(): Promise<NewsStory[]> {
  if (!NEWS_API_URL) return [];
  try {
    const res = await fetch(`${NEWS_API_URL.replace(/\/$/, '')}/stories`);
    if (!res.ok) return [];
    const d = await res.json();
    return Array.isArray(d) ? (d as NewsStory[]).filter((s) => s?.id && s?.title) : [];
  } catch {
    return [];
  }
}

async function load(): Promise<NewsStory[]> {
  const [ours, ai, outlets] = await Promise.all([
    matchArticles().catch(() => [] as NewsStory[]),
    fromAi(),
    // The outlets' headlines, when there is no server; with one, they are only
    // gathered (below) if it answers with nothing.
    NEWS_API_URL ? Promise.resolve([] as NewsStory[]) : gatherStories().catch(() => [] as NewsStory[]),
  ]);
  const others = ai.length ? ai : outlets.length ? outlets : NEWS_API_URL ? await gatherStories().catch(() => []) : [];
  const all = [...ours, ...others].sort((a, b) => b.at - a.at);
  // The lead story is one of ours when there is a recent one: a report from the
  // last twelve hours goes to the top.
  const lead = all.findIndex((x) => x.category === 'Match report' && Date.now() - x.at < 12 * 60 * 60_000);
  if (lead > 0) all.unshift(...all.splice(lead, 1));
  return all;
}

async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw || stories.length) return;
    const v = JSON.parse(raw);
    if (Array.isArray(v?.stories)) {
      stories = v.stories;
      fetchedAt = Number(v.at) || 0;
      emit();
    }
  } catch {}
}

/** Fetch again unless the last fetch is fresh. `force` ignores that. */
export function refreshNews(force = false): Promise<NewsStory[]> {
  if (!force && stories.length && Date.now() - fetchedAt < FRESH_MS) return Promise.resolve(stories);
  if (inflight) return inflight;
  inflight = load()
    .then((next) => {
      // A failed round (offline, every feed down) keeps what was there.
      if (next.length) {
        stories = next;
        fetchedAt = Date.now();
        AsyncStorage.setItem(KEY, JSON.stringify({ at: fetchedAt, stories })).catch(() => {});
        emit();
      }
      return stories;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export const storyById = (id: string): NewsStory | undefined => stories.find((s) => s.id === id);

export function useNews(): { stories: NewsStory[]; loading: boolean; refresh: () => Promise<void> } {
  const [, bump] = useState(0);
  const [loading, setLoading] = useState(!stories.length);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    listeners.add(fn);
    void hydrate().then(() => refreshNews()).finally(() => setLoading(false));
    return () => { listeners.delete(fn); };
  }, []);
  const refresh = useCallback(async () => { await refreshNews(true); }, []);
  return { stories, loading: loading && !stories.length, refresh };
}

/** "12m", "3h", "2d". */
export const ago = (at: number): string => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 60) return `${Math.max(1, m)}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
};
