# FastScore news server

Writes FastScore's own football articles. Every 30 minutes it:

1. reads the football feeds of BBC Sport, the Guardian, Sky Sports, ESPN, talkSPORT and FourFourTwo, and groups the articles that are about the same story (`../FastScoreApp/data/newsCore.ts`, shared with the app);
2. reads the full text of each source article (`src/extract.ts`);
3. has DeepSeek (`deepseek-v4-pro`) write one original article per new story — its own headline, standfirst and body, from the facts in the reporting, naming no outlet (`src/write.ts`);
4. keeps the newest 60 in Cloudflare KV and serves them at `GET /stories`.

The app reads `/stories` and shows the articles as its own. Which outlets each article came from is kept under the KV key `sources:{id}` for 30 days, so any article can be checked against its reporting.

## Cost

About $0.01–0.02 per article on `deepseek-v4-pro` (half that outside DeepSeek's peak hours), or about a fifth of that with `DEEPSEEK_MODEL = "deepseek-flash"` in `wrangler.toml`. `MAX_NEW_PER_RUN` (default 4 per 30-minute run) caps it under $4/day in the worst case; most runs find only one or two new stories. Cloudflare's free plan covers the rest.

## Try it first (no deploy)

Needs Node 22+ and a DeepSeek API key (platform.deepseek.com → API keys; top up a few dollars of balance).

```sh
cd news-worker
npm install
# PowerShell:  $env:DEEPSEEK_API_KEY = "sk-..."
npm run try          # writes the top story right now and prints it
npm run try -- 3     # the third story
```

## Deploy

```sh
npx wrangler login                          # free Cloudflare account
npx wrangler kv namespace create NEWS       # paste the printed id into wrangler.toml
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put RUN_KEY             # any password, for running it by hand
npm run deploy                              # prints https://fastscore-news.<you>.workers.dev
```

Write the first articles straight away instead of waiting for the schedule:

```
https://fastscore-news.<you>.workers.dev/run?key=<RUN_KEY>
```

Then point the app at it — in `FastScoreApp/data/config.ts`:

```ts
export const NEWS_API_URL: string = 'https://fastscore-news.<you>.workers.dev';
```
