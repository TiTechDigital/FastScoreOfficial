// Resolves the curated list of world-famous clubs to data/famous.json.
//
// The follow step needs something to offer before anything is typed, and it has
// to be instant: it is the second screen of a sign-up, and the day's union it
// used to read is still being fetched at that point. So the list is resolved
// here, at build time, and ships as data — no request, no spinner, no empty
// screen on a slow connection.
//
// Two calls per club, both FotMob's, because neither answers on its own:
//
//   /search/suggest gives the id and the name, ranked by following, which is why
//   a bare "Milan" resolves to AC Milan and not to a third-division namesake.
//   It does not return a country.
//
//   /teams?id= gives the country, as a three-letter code that data/fmb.ts's
//   CCODE already maps to the spelling the feeds use. Storing the code rather
//   than the country keeps that mapping in one place.
//
// The name matters more than it looks: a follow is keyed on it, and the watcher
// pairs follows to fixtures by comparing normalised names (data/follows.ts,
// data/teamfeed.ts). FotMob's own spelling is what the rest of the directory
// path already stores, so this list agrees with a search result for the same
// club rather than creating a second way to spell it.
//
// Run: node scripts/gen-famous-teams.js
// Re-run when the curated list changes. Ids are stable; names drift rarely.

const fs = require('fs');
const path = require('path');

// Ordered by how likely someone opening a football app is to want the club, not
// by league or by current form — this is the first thing a new user sees and the
// order is the only editorial in it. Search covers everything else, which is the
// point: this list does not need to be complete, only to make search unnecessary
// for most people.
//
// Each entry is the term to search and the country to expect. Both are needed:
//
//   The term has to be one FotMob's index actually carries, which is the short
//   form. "AS Roma", "Olympique de Marseille", "Olympique Lyonnais" and "AS
//   Monaco" all return nothing at all; "Roma", "Marseille", "Lyon", "Monaco"
//   return the club.
//
//   The country decides between namesakes, and it is not hypothetical: a bare
//   "Guadalajara" resolves to a Spanish fourth-tier side and never reaches the
//   Mexican club at all — FotMob indexes that one as "Chivas".
const WANTED = [
  ['Real Madrid', 'ESP'], ['Barcelona', 'ESP'], ['Manchester United', 'ENG'], ['Liverpool', 'ENG'],
  ['Bayern Munich', 'GER'], ['Manchester City', 'ENG'], ['Paris Saint-Germain', 'FRA'], ['Arsenal', 'ENG'],
  ['Chelsea', 'ENG'], ['Juventus', 'ITA'], ['Milan', 'ITA'], ['Inter', 'ITA'],
  ['Borussia Dortmund', 'GER'], ['Atletico Madrid', 'ESP'], ['Tottenham Hotspur', 'ENG'], ['Napoli', 'ITA'],
  ['Roma', 'ITA'], ['Ajax', 'NED'], ['Benfica', 'POR'], ['Porto', 'POR'],
  ['Sporting CP', 'POR'], ['Celtic', 'SCO'], ['Rangers', 'SCO'], ['Newcastle United', 'ENG'],
  ['Marseille', 'FRA'], ['Lyon', 'FRA'], ['Galatasaray', 'TUR'], ['Fenerbahce', 'TUR'],
  ['Besiktas', 'TUR'], ['Olympiacos', 'GRE'], ['Flamengo', 'BRA'], ['Palmeiras', 'BRA'],
  ['Corinthians', 'BRA'], ['Sao Paulo', 'BRA'], ['Santos', 'BRA'], ['Boca Juniors', 'ARG'],
  ['River Plate', 'ARG'], ['Club America', 'MEX'], ['Chivas', 'MEX'], ['Inter Miami', 'USA'],
  ['LA Galaxy', 'USA'], ['Al Hilal', 'KSA'], ['Al Nassr', 'KSA'], ['Al Ahly', 'EGY'],
  ['Zamalek', 'EGY'], ['PSV', 'NED'], ['Feyenoord', 'NED'], ['Bayer Leverkusen', 'GER'],
  ['RB Leipzig', 'GER'], ['Sevilla', 'ESP'], ['Lazio', 'ITA'], ['Monaco', 'FRA'],
  ['Aston Villa', 'ENG'], ['Atalanta', 'ITA'],
];

// Squads that are not the club someone means. The suggest index lists a club's
// women's, reserve and youth sides under names close enough to win on score.
const NOT_THE_FIRST_TEAM = /\((w|u\d+)\)|\bu-?\d{2}\b|\b(ii|b|c)$|castilla|reserve|academy|youth|women/i;

const FMB = 'https://www.fotmob.com/api/data';
const UA = { 'user-agent': 'Mozilla/5.0', accept: 'application/json' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// The same normalisation the app compares names with, kept deliberately crude:
// it only has to decide which suggestion is the club that was asked for.
const norm = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\b(fc|afc|cf|sc|ac|as|ss|ssc|club|de|of)\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

async function resolve(term, ccode) {
  const groups = await get(`${FMB}/search/suggest?term=${encodeURIComponent(term)}`);
  const teams = [];
  for (const g of groups || []) {
    for (const s of g?.suggestions || []) {
      if (s?.type !== 'team' || !s.id) continue;
      const name = String(s.name || '');
      if (NOT_THE_FIRST_TEAM.test(name)) continue;
      teams.push({ id: String(s.id), name, league: String(s.leagueName || ''), score: Number(s.score) || 0 });
    }
  }
  if (!teams.length) return null;

  // An exact name match leads; otherwise the index's own ranking does, which is
  // by following.
  const want = norm(term);
  teams.sort((a, b) => (norm(b.name) === want ? 1 : 0) - (norm(a.name) === want ? 1 : 0) || b.score - a.score);

  // Walk the ranked candidates until one is actually in the country asked for.
  // The country only arrives with the club's own record, so this is the earliest
  // it can be checked.
  for (const cand of teams.slice(0, 6)) {
    const details = (await get(`${FMB}/teams?id=${cand.id}`))?.details || {};
    const got = String(details.country || '').toUpperCase();
    if (got !== ccode) { await sleep(80); continue; }
    // FotMob's own spelling of the club, not the search term: it is what the
    // rest of the directory path stores.
    return { id: cand.id, name: String(details.name || cand.name), ccode: got, league: cand.league };
  }
  return null;
}

(async () => {
  const out = [];
  const failed = [];
  for (const [term, ccode] of WANTED) {
    try {
      const hit = await resolve(term, ccode);
      if (!hit) { failed.push(term); continue; }
      out.push({ id: hit.id, name: hit.name, ccode: hit.ccode });
      console.log(`${term.padEnd(24)} -> ${hit.name.padEnd(26)} ${hit.ccode}  ${hit.league}`);
    } catch (e) {
      failed.push(`${term} (${e.message})`);
    }
    await sleep(120);
  }

  if (failed.length) console.log('\nunresolved:', failed.join(', '));

  const dst = path.join(__dirname, '..', 'data', 'famous.json');
  fs.writeFileSync(dst, JSON.stringify(out, null, 0) + '\n');
  console.log(`\nwrote data/famous.json — ${out.length} clubs, ${(fs.statSync(dst).size / 1024).toFixed(1)}kb`);
})();
