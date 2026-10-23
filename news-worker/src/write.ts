// Writing FastScore's own article for one story, with DeepSeek.
//
// The model gets the reporting of every outlet that covered the story and
// writes a new article from the facts in it — its own words, its own structure.
// It names no outlet: the facts are reported as facts, and quotes are
// attributed to the person who said them. It can also decline (`skip`), for a
// source that is a round-up, a live blog or too thin to write a real article from.
//
// DeepSeek's chat API (https://api-docs.deepseek.com), called with fetch: it is
// one POST, so no SDK is needed. JSON output mode returns the article as an
// object; thinking mode is switched off — writing up facts that are handed to it
// needs none, and it keeps each article to about a cent.

export type Written = {
  skip: boolean;
  headline: string;
  standfirst: string;
  body: string;
  category: string;
  teams: string[];
};

export type Reporting = { title: string; summary: string; text: string };

const API = 'https://api.deepseek.com/chat/completions';
const TIMEOUT_MS = 90_000;

const CATEGORIES = ['Match report', 'Transfers', 'Injuries', 'Managers', 'Interview', 'Analysis', 'Club news', 'International', 'Women', 'Discipline', 'Business'];

// JSON mode needs the word "json" in the prompt and an example of the object.
const SYSTEM = `You are a football reporter writing for FastScore, a football scores and news app.

You will get the reporting of one or more outlets on the same story. Write FastScore's own article about it.

How to write it:
- Use only facts that are in the reporting. Never add a score, date, fee, injury, quote or claim that is not there. Where the outlets disagree, go with what most of them say, or say that it is unclear.
- Write it in your own words and structure. Do not reuse the outlets' sentences or headline.
- Do not name or mention any outlet, newspaper, website, broadcaster or journalist, and do not write "according to reports" about them. Report facts as facts. Rumours stay framed as rumours ("X are interested in…", "a move is being discussed").
- Direct quotes are allowed only when they appear word for word in the reporting, attributed to the person who said them (a player, manager, official) — never to an outlet.
- Plain, clear British English, the register of a good sports desk. No hype, no clickbait, no emoji.
- The headline is short (at most 80 characters) and says what happened. The standfirst is one or two sentences that add to the headline. The body is 3 to 6 short paragraphs separated by a blank line ("\\n\\n"), 180 to 400 words in all.

Set "skip" to true, and leave the other fields empty, when the reporting is not a single news story you can write a real article from: a live blog, a round-up of several unrelated items, a gossip column, a quiz, a "how to watch" guide, betting content, or reporting too thin to fill even a short article.

"category" is exactly one of: ${CATEGORIES.join(', ')}.
"teams" lists the clubs or national teams the story is mainly about, at most three, named as they are commonly known in English.

Reply with a single json object and nothing else, in this shape:
{"skip": false, "headline": "Modric left 'ashamed' after Croatia's record defeat", "standfirst": "The captain said the 7-0 loss to England was the worst night of his international career.", "body": "First paragraph.\\n\\nSecond paragraph.\\n\\nThird paragraph.", "category": "International", "teams": ["Croatia", "England"]}`;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function validate(raw: unknown): Written | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const out: Written = {
    skip: o.skip === true,
    headline: str(o.headline),
    standfirst: str(o.standfirst),
    body: str(o.body),
    category: CATEGORIES.includes(str(o.category)) ? str(o.category) : 'Club news',
    teams: Array.isArray(o.teams) ? o.teams.map(str).filter(Boolean).slice(0, 3) : [],
  };
  // A "written" article with nothing in it is a skip, not an article.
  if (!out.skip && (!out.headline || out.body.length < 200)) out.skip = true;
  return out;
}

async function ask(apiKey: string, model: string, user: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(API, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        temperature: 0.4,
        max_tokens: 4000,
      }),
    });
    if (!res.ok) throw new Error(`DeepSeek ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const d: any = await res.json();
    const choice = d?.choices?.[0];
    // Cut off mid-object: not usable.
    if (choice?.finish_reason === 'length') return '';
    return String(choice?.message?.content || '');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The article, or a skip, or null when nothing usable came back. Throws on an
 * API error (rate limit, outage, bad key) so the caller can retry next run.
 */
export async function writeArticle(apiKey: string, model: string, reports: Reporting[]): Promise<Written | null> {
  const material = reports
    .map((r, i) => `<report index="${i + 1}">\nHeadline: ${r.title}\nSummary: ${r.summary}\n\n${r.text || '(full text unavailable)'}\n</report>`)
    .join('\n\n');
  const user = `Here is the reporting on the story. Write the article as a json object.\n\n${material}`;

  // JSON mode occasionally returns empty content (a known DeepSeek issue), so
  // one empty or unparseable answer gets a second try.
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await ask(apiKey, model, user);
    if (!text.trim()) continue;
    try {
      const out = validate(JSON.parse(text));
      if (out) return out;
    } catch { /* malformed json: try again */ }
  }
  return null;
}
