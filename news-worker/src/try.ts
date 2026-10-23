// Write one article locally and print it — to see what the server will publish
// before deploying anything. Needs DEEPSEEK_API_KEY in the environment.
//
//   npm run try            the top story right now
//   npm run try -- 3       the third

import { gatherStories } from '../../FastScoreApp/data/newsCore';
import { articleText } from './extract';
import { writeArticle } from './write';

const pick = Math.max(1, parseInt(process.argv[2] || '1', 10) || 1);
const stories = (await gatherStories()).filter((s) => !s.live);
const story = stories[pick - 1];
if (!story) throw new Error('No stories found');

console.log(`Story: ${story.title}\nSources: ${story.sources.map((s) => s.name).join(', ')}\n`);
const sources = story.sources.slice(0, 3);
const texts = await Promise.all(sources.map((s) => articleText(s.url)));
console.log(`Read ${texts.map((t) => t.length).join(' / ')} characters of reporting. Writing…\n`);

const key = process.env.DEEPSEEK_API_KEY;
if (!key) throw new Error('Set DEEPSEEK_API_KEY first');
const out = await writeArticle(key, process.env.DEEPSEEK_MODEL || 'deepseek-v4-pro', sources.map((s, i) => ({
  title: s.title,
  summary: i === 0 ? story.summary : '',
  text: texts[i],
})));

if (!out) console.log('No article (empty, cut off, or unreadable output).');
else if (out.skip) console.log('The model skipped this story as not writable (live blog, round-up, too thin).');
else console.log(`[${out.category}] ${out.teams.join(', ')}\n\n${out.headline}\n\n${out.standfirst}\n\n${out.body}`);
