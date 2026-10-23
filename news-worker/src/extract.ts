// The reporting behind a story: the text of each source article, read from its
// page. The feeds only carry a headline and a line or two, which is not enough
// to write from; the paragraphs of the article itself are.
//
// Three places are tried, best first:
//   1. the page's structured data (JSON-LD `articleBody`), which most news sites
//      publish for search engines and which is the article and nothing else —
//      Sky Sports' article is only reliably here;
//   2. the paragraphs of the page's largest <article> — ESPN's first <article>
//      is an advert slot, so the first one is not good enough;
//   3. every paragraph on the page.

import { clean } from '../../FastScoreApp/data/newsCore';

const TIMEOUT_MS = 12_000;
const MAX_CHARS = 9_000;
const ENOUGH = 400;

// Page furniture that is written in paragraphs too.
const JUNK = /cookie|subscribe|sign up|newsletter|advertis|all rights reserved|follow us|download the app|click here|terms of use|privacy policy|read more:|related:|getty images|^image:|^photo:|got sky\?|not got sky\?/i;

function fromJsonLd(html: string): string {
  let best = '';
  const visit = (v: any) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (typeof v.articleBody === 'string' && v.articleBody.length > best.length) best = v.articleBody;
    if (v['@graph']) visit(v['@graph']);
  };
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(m[1])); } catch { /* malformed block: skip it */ }
  }
  return clean(best);
}

function paragraphs(region: string): string {
  const out: string[] = [];
  let total = 0;
  for (const m of region.matchAll(/<p[\s>][\s\S]*?<\/p>/gi)) {
    const t = clean(m[0]);
    if (t.length < 40 || JUNK.test(t)) continue;
    out.push(t);
    total += t.length;
    if (total > MAX_CHARS) break;
  }
  return out.join('\n\n');
}

export async function articleText(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; FastScoreNews/1.0)', accept: 'text/html' },
    });
    if (!res.ok) return '';
    const raw = await res.text();

    const ld = fromJsonLd(raw);
    if (ld.length >= ENOUGH) return ld.slice(0, MAX_CHARS);

    const html = raw.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ');
    const articles = [...html.matchAll(/<article[\s>][\s\S]*?<\/article>/gi)].map((m) => m[0]);
    const largest = articles.sort((a, b) => b.length - a.length)[0] || '';
    const fromArticle = largest ? paragraphs(largest) : '';
    if (fromArticle.length >= ENOUGH) return fromArticle;
    return paragraphs(html);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}
