// FastScore's own match reports and previews, written by the app itself.
//
// No AI and no API: every article is built from the match's own data — FotMob's
// /matchDetails, the same response the match screen reads — by hand-written
// sentence patterns. What it says is therefore only ever what the data says: the
// score as it moved, who scored and when, cards, the stats, the player of the
// match, the table. It cannot invent a quote or a rumour, because it has none.
//
//   • a report for every finished match in the competitions people follow most
//     (BIG below) and for every match of a followed team, today and yesterday;
//   • a preview for each of those still to be played in the next 24 hours.
//
// Each sentence has several phrasings and the match id picks between them, so
// two reports of similar games do not read the same, and one report reads the
// same every time it is opened.
//
// Finished matches do not change, so a report is written once and kept
// (AsyncStorage); a preview is rewritten every few hours until kick-off.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { fmbGet, fmbTeamLogo, tableByLeagueId } from './fmb';
import { followedTeams } from './follows';
import { normTeam } from './bzz';
import type { NewsStory } from './newsCore';

// FotMob competition ids (primaryId) covered for everyone.
const BIG = new Set<number>([
  47, 87, 55, 54, 53, 61, 57, 40, 64, 71, 48, 130, 268, 112, 536, // leagues
  42, 73, 10216, 10611, // UEFA club competitions
  77, 50, 44, 289, 9806, 9807, 10195, 10197, 10199, 10304, // national teams
  9227, 9676, 9907, 9375, 292, 9134, // women
]);

const KEY = 'fs.matchnews.v1';
const PREVIEW_FRESH_MS = 3 * 60 * 60_000;
const KEEP_MS = 3 * 24 * 60 * 60_000;
const MAX_REPORTS = 20;
const MAX_PREVIEWS = 10;
const CONCURRENCY = 4;

// language

const hashOf = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};

/** A phrasing chooser fixed by the match: the same match always reads the same. */
const chooser = (seed: string) => {
  let n = hashOf(seed);
  return <T,>(options: T[]): T => {
    n = Math.imul(n ^ (n >>> 15), 2246822507) >>> 0;
    return options[n % options.length];
  };
};

const ORD = ['th', 'st', 'nd', 'rd'];
const ord = (n: number) => {
  const v = n % 100;
  return n + (ORD[(v - 20) % 10] || ORD[v] || ORD[0]);
};

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number) => WORDS[n] ?? String(n);

const list = (xs: string[]) =>
  xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const minuteText = (min: number, extra: number) => {
  if (extra > 0 && min >= 90) return 'deep into stoppage time';
  if (extra > 0 && min === 45) return 'in first-half stoppage time';
  if (extra > 0 && min >= 120) return 'at the very end of extra time';
  return `in the ${ord(min)} minute`;
};
const mark = (min: number, extra: number) => (extra > 0 ? `${min}+${extra}'` : `${min}'`);

// FotMob's group-stage names: "UEFA Nations League A Grp. 3" → "…A, Group 3".
const compName = (name: string) => String(name || '').replace(/\s+Grp\.\s*(\S+)/, ', Group $1').trim();

const roundText = (round: string) => {
  const r = String(round || '').trim();
  if (!r) return '';
  return /^\d+$/.test(r) ? `matchday ${r}` : r.toLowerCase();
};

// reading /matchDetails

type Goal = {
  side: 'home' | 'away';
  player: string;
  assist: string;
  min: number;
  extra: number;
  pen: boolean;
  own: boolean;
  /** The score after this goal. */
  h: number;
  a: number;
};

type Info = {
  id: string;
  leagueId: number;
  tableLeagueId: string;
  league: string;
  round: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  hs: number;
  as: number;
  kickoff: number;
  finished: boolean;
  started: boolean;
  pens: boolean;
  goals: Goal[];
  reds: { side: 'home' | 'away'; player: string; min: number }[];
  stadium: string;
  city: string;
  attendance: number;
  referee: string;
  potm: { name: string; team: string; rating: string } | null;
  stat: (key: string) => [string, string] | null;
  form: [string[], string[]];
  h2h: [number, number, number] | null;
  lastMeeting: { home: string; away: string; score: string; at: number } | null;
  insights: { teamId: string; text: string }[];
};

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));

function read(d: any, leagueId: number): Info | null {
  const g = d?.general;
  if (!g?.homeTeam || !g?.awayTeam) return null;
  const mf = d?.content?.matchFacts || {};
  const teams = d?.header?.teams || [];
  const home = s(g.homeTeam.name), away = s(g.awayTeam.name);

  const goals: Goal[] = [];
  let ph = 0, pa = 0;
  for (const e of mf?.events?.events || []) {
    if (e?.type !== 'Goal' || !Array.isArray(e.newScore)) continue;
    if (e.isPenaltyShootoutEvent || e.shootoutResult) continue;
    const [h, a] = e.newScore.map((x: any) => Number(x) || 0);
    // Which side the goal counted for is read off the score itself, which is
    // right for own goals too (whatever the player's own team).
    const side = h > ph ? 'home' : a > pa ? 'away' : null;
    if (!side) continue;
    ph = h; pa = a;
    goals.push({
      side,
      player: s(e.player?.name || e.nameStr || e.fullName),
      assist: s(e.assistInput || e.assistStr).replace(/^assist by\s+/i, ''),
      min: Number(e.time) || 0,
      extra: Number(e.overloadTime) || 0,
      pen: /pen/i.test(s(e.goalDescription)) || /pen/i.test(s(e.goalDescriptionKey)),
      own: !!e.ownGoal,
      h, a,
    });
  }

  const reds = (mf?.events?.events || [])
    .filter((e: any) => e?.type === 'Card' && /red/i.test(s(e.card)))
    .map((e: any) => ({ side: e.isHome ? 'home' : 'away', player: s(e.player?.name || e.nameStr), min: Number(e.time) || 0 }));

  const allStats: any[] = (d?.content?.stats?.Periods?.All?.stats || []).flatMap((x: any) => x?.stats || []);
  const stat = (key: string): [string, string] | null => {
    const hit = allStats.find((x) => x?.key === key && Array.isArray(x.stats) && x.stats[0] != null);
    return hit ? [s(hit.stats[0]), s(hit.stats[1])] : null;
  };

  const ib = mf?.infoBox || {};
  const potm = mf?.playerOfTheMatch;
  const formOf = (i: number) => (Array.isArray(mf?.teamForm?.[i]) ? mf.teamForm[i] : []).map((f: any) => s(f?.resultString)).filter(Boolean);
  const h2hSum = d?.content?.h2h?.summary;
  const last = (d?.content?.h2h?.matches || [])
    .filter((m: any) => m?.status?.finished && !m?.status?.cancelled && s(m?.status?.scoreStr))
    .map((m: any) => ({ home: s(m.home?.name), away: s(m.away?.name), score: s(m.status.scoreStr).replace(/\s/g, ''), at: Date.parse(s(m.status.utcTime)) || 0 }))
    .sort((x: any, y: any) => y.at - x.at)[0] || null;

  return {
    id: s(g.matchId || d?.content?.matchFacts?.matchId),
    leagueId,
    tableLeagueId: s(d?.content?.table?.leagueId || d?.content?.table?.parentLeagueId),
    league: compName(s(g.leagueName)),
    round: s(g.leagueRoundName),
    home, away,
    homeId: s(g.homeTeam.id), awayId: s(g.awayTeam.id),
    hs: Number(teams[0]?.score) || 0,
    as: Number(teams[1]?.score) || 0,
    kickoff: Date.parse(s(g.matchTimeUTCDate || d?.header?.status?.utcTime)) || 0,
    finished: !!g.finished,
    started: !!g.started,
    pens: /pen/i.test(s(d?.header?.status?.reason?.short)),
    goals,
    reds,
    stadium: s(ib?.Stadium?.name),
    city: s(ib?.Stadium?.city),
    attendance: Number(ib?.Attendance) || 0,
    referee: s(ib?.Referee?.text),
    potm: potm?.name?.fullName ? { name: s(potm.name.fullName), team: s(potm.teamName), rating: s(potm.rating?.num) } : null,
    stat,
    form: [formOf(0), formOf(1)],
    h2h: Array.isArray(h2hSum) && h2hSum.length === 3 ? [Number(h2hSum[0]) || 0, Number(h2hSum[1]) || 0, Number(h2hSum[2]) || 0] : null,
    lastMeeting: last,
    insights: (mf?.insights || [])
      .map((x: any) => ({ teamId: s(x?.teamId), text: s(x?.text) }))
      .filter((x: any) => x.text),
  };
}

// An insight is written for a team page — "Have scored 8 goals in their last 5
// matches" — so it needs the team's name in front when it starts with the verb.
function insightLine(m: Info, x: { teamId: string; text: string }): string {
  const team = x.teamId === m.homeId ? m.home : x.teamId === m.awayId ? m.away : '';
  let t = x.text.replace(/\s+/g, ' ').trim();
  if (!/[.!]$/.test(t)) t += '.';
  if (/^(have|haven't|has|hasn't|are|aren't|is|isn't|won|lost|scored|kept|conceded|remain|remained)\b/i.test(t)) {
    if (!team) return '';
    return `${team} ${t[0].toLowerCase()}${t.slice(1)}`;
  }
  return t;
}

async function positions(m: Info): Promise<Map<string, { pos: number; pts: number; size: number }>> {
  const out = new Map<string, { pos: number; pts: number; size: number }>();
  if (!m.tableLeagueId) return out;
  try {
    const rows = await tableByLeagueId(m.tableLeagueId, [m.homeId, m.awayId]);
    for (const r of rows) {
      const id = /^fmb:(\d+)/.exec(String((r.nav as any)?.id || ''))?.[1];
      if (id === m.homeId || id === m.awayId) out.set(id, { pos: r.pos, pts: r.pts, size: rows.length });
    }
  } catch {}
  return out;
}

// the report

function report(m: Info, table: Map<string, { pos: number; pts: number; size: number }>): NewsStory {
  const pick = chooser(`r${m.id}`);
  const draw = m.hs === m.as;
  const homeWon = m.hs > m.as;
  const W = homeWon ? m.home : m.away, L = homeWon ? m.away : m.home;
  const wSide: 'home' | 'away' = homeWon ? 'home' : 'away';
  const big = Math.max(m.hs, m.as), small = Math.min(m.hs, m.as);
  const score = `${big}-${small}`;
  const margin = big - small;
  const comp = m.league;
  const round = roundText(m.round);
  const where = m.stadium ? ` at ${m.stadium}` : '';

  // How the match went, from the score after each goal.
  const deficit = (side: 'home' | 'away') =>
    Math.max(0, ...m.goals.map((g) => (side === 'home' ? g.a - g.h : g.h - g.a)));
  const winnerTrailed = draw ? 0 : deficit(wSide);
  const decisive = draw ? null : [...m.goals].reverse().find((g) => {
    // The goal that put the winner ahead for good.
    const lead = (x: Goal) => (wSide === 'home' ? x.h - x.a : x.a - x.h);
    const i = m.goals.indexOf(g);
    return g.side === wSide && lead(g) === 1 && m.goals.slice(i + 1).every((x) => lead(x) >= 1);
  }) || null;
  const lateWinner = !!decisive && decisive.min >= 85;
  const lastGoal = m.goals[m.goals.length - 1];
  const lateLeveller = draw && !!lastGoal && lastGoal.min >= 85 && lastGoal.h === lastGoal.a;
  const tally = new Map<string, { n: number; side: 'home' | 'away' }>();
  for (const g of m.goals) if (!g.own && g.player) tally.set(g.player, { n: (tally.get(g.player)?.n || 0) + 1, side: g.side });
  const [topName, top] = [...tally.entries()].sort((a, b) => b[1].n - a[1].n)[0] || ['', { n: 0, side: 'home' as const }];
  const teamOf = (side: 'home' | 'away') => (side === 'home' ? m.home : m.away);

  // Headline.
  let title: string;
  if (draw && m.hs === 0) title = pick([`${m.home} and ${m.away} share goalless draw`, `${m.home} and ${m.away} play out 0-0 draw`, `No way through as ${m.home} and ${m.away} draw 0-0`]);
  else if (lateLeveller && lastGoal) title = pick([`${lastGoal.player} rescues late point for ${teamOf(lastGoal.side)}`, `Late ${lastGoal.player} goal earns ${teamOf(lastGoal.side)} a ${m.hs}-${m.as} draw`]);
  else if (draw) title = pick([`${m.home} and ${m.away} draw ${m.hs}-${m.as}`, `Honours even as ${m.home} and ${m.away} draw ${m.hs}-${m.as}`, `${m.home} held ${m.hs}-${m.as} by ${m.away}`]);
  else if (winnerTrailed >= 2) title = pick([`${W} come from ${word(winnerTrailed)} down to beat ${L} ${score}`, `${W} fight back from ${word(winnerTrailed)} goals down to win ${score}`]);
  else if (lateWinner && decisive) title = pick([`${decisive.player} strikes late as ${W} beat ${L}`, `Late ${decisive.player} winner gives ${W} victory over ${L}`, `${W} snatch ${score} win over ${L} at the death`]);
  else if (top.n >= 3 && top.side === wSide) title = pick([`${topName} hat-trick fires ${W} past ${L}`, `${topName} scores three as ${W} beat ${L} ${score}`]);
  else if (margin >= 3) title = pick([`${W} thrash ${L} ${score}`, `${W} hit ${big} past ${L}`, `Dominant ${W} cruise past ${L} ${score}`]);
  else if (winnerTrailed >= 1) title = pick([`${W} come from behind to beat ${L} ${score}`, `${W} recover to win ${score} against ${L}`]);
  else if (top.n === 2 && top.side === wSide) title = pick([`${topName} double sends ${W} past ${L}`, `${topName} scores twice in ${W}'s win over ${L}`]);
  else if (margin === 1) title = pick([`${W} edge ${L} ${score}`, `${W} beat ${L} ${score}`, `${W} hold on for ${score} win over ${L}`]);
  else title = pick([`${W} beat ${L} ${score}`, `${W} see off ${L} ${score}`, `${W} win ${score} against ${L}`]);
  if (m.pens) title = draw ? `${m.home} and ${m.away} go to penalties after ${m.hs}-${m.as} draw` : title;

  // Standfirst: who scored — the opening paragraph below already says the result.
  const inComp = `${comp}${round ? ` ${round}` : ''}`;
  const scorersOf = (side: 'home' | 'away') => {
    const names: string[] = [];
    for (const g of m.goals) {
      if (g.side !== side) continue;
      const n = g.own ? 'an own goal' : g.player;
      if (n && !names.includes(n)) names.push(n);
    }
    return names.map((n) => {
      const c = tally.get(n)?.n || 0;
      return c >= 3 ? `${n} (hat-trick)` : c === 2 ? `${n} (2)` : n;
    });
  };
  let summary: string;
  if (draw && m.hs === 0) {
    const red = m.reds[0];
    summary = red
      ? `${red.player} was sent off in the ${ord(red.min)} minute of a goalless ${comp} meeting${where}.`
      : pick([`Neither side could find a way through in ${inComp}${where}.`, `${m.home} and ${m.away} cancelled each other out in ${inComp}${where}.`]);
  } else if (draw) {
    summary = `${list(scorersOf('home'))} scored for ${m.home}, ${list(scorersOf('away'))} for ${m.away}${lateLeveller && lastGoal ? `, the equaliser coming ${minuteText(lastGoal.min, lastGoal.extra)}` : ''}.`;
  } else {
    const wGoals = scorersOf(wSide), lGoals = scorersOf(wSide === 'home' ? 'away' : 'home');
    const how = winnerTrailed >= 2 ? ` after trailing ${word(winnerTrailed)}-nil` : winnerTrailed === 1 ? ' after falling behind' : '';
    const late = lateWinner && decisive ? `, ${decisive.player} scoring the winner ${minuteText(decisive.min, decisive.extra)}` : '';
    summary = `${list(wGoals)} scored for ${W}${how}${late}${lGoals.length ? `; ${list(lGoals)} replied for ${L}` : ''}.`;
  }

  // Body.
  const paras: string[] = [];

  // 1. The result, in its setting.
  {
    const crowd = m.attendance >= 1000 ? ` in front of ${m.attendance.toLocaleString('en-GB')} spectators` : '';
    const at = m.stadium ? `${m.stadium}${m.city ? ` in ${m.city}` : ''}` : '';
    if (draw) {
      paras.push(m.hs === 0
        ? `${m.home} and ${m.away} played out a goalless draw${at ? ` at ${at}` : ''}${crowd} in ${inComp}.`
        : `${m.home} and ${m.away} shared the points after a ${m.hs}-${m.as} draw${at ? ` at ${at}` : ''}${crowd} in ${inComp}.`);
    } else {
      const opener = pick([
        `${W} beat ${L} ${score}${at ? ` at ${at}` : ''}${crowd} in ${inComp}.`,
        `${W} came away with a ${score} win over ${L}${at ? ` at ${at}` : ''}${crowd} in ${inComp}.`,
        `A ${score} win${at ? ` at ${at}` : ''}${crowd} took ${W} past ${L} in ${inComp}.`,
      ]);
      paras.push(winnerTrailed >= 2 ? `${opener} They did it the hard way, having been ${word(winnerTrailed)} goals down.` : opener);
    }
  }

  // 2. The goals, in order, told by what each one did to the score.
  if (m.goals.length) {
    const lines: string[] = [];
    m.goals.forEach((g, i) => {
      const team = teamOf(g.side);
      const prev = i ? m.goals[i - 1] : { h: 0, a: 0 };
      const usPrev = g.side === 'home' ? prev.h : prev.a, themPrev = g.side === 'home' ? prev.a : prev.h;
      const when = minuteText(g.min, g.extra);
      const by = g.own ? `an own goal from ${g.player || 'a defender'}` : g.pen ? `a penalty from ${g.player}` : g.player;
      const assist = !g.own && !g.pen && g.assist ? `, set up by ${g.assist}` : '';
      const isLast = i === m.goals.length - 1;
      let line: string;
      if (usPrev === themPrev && i === 0) line = pick([`${cap(by)} opened the scoring for ${team} ${when}${assist}.`, `${team} went ahead ${when} through ${by}${assist}.`]);
      else if (usPrev === themPrev) line = isLast && !draw ? `${cap(by)} then won it for ${team} ${when}${assist}.` : `${cap(by)} put ${team} back in front ${when}${assist}.`;
      else if (usPrev + 1 === themPrev) line = pick([`${cap(by)} equalised for ${team} ${when}${assist}.`, `${team} drew level ${when} through ${by}${assist}.`]);
      else if (usPrev < themPrev) line = `${cap(by)} pulled one back for ${team} ${when}${assist}.`;
      // The score from the scoring side's point of view: "made it 2-0", never "0-2".
      else if (usPrev === themPrev + 1) line = pick([`${cap(by)} doubled the lead ${when}${assist}.`, `${cap(by)} made it ${usPrev + 1}-${themPrev} ${when}${assist}.`]);
      else line = `${cap(by)} added another ${when}${assist}, making it ${usPrev + 1}-${themPrev}.`;
      lines.push(line);
    });
    // Two paragraphs when there are many goals, split at half-time.
    const firstHalf = m.goals.filter((g) => g.min <= 45).length;
    if (m.goals.length >= 5 && firstHalf > 0 && firstHalf < m.goals.length) {
      paras.push(lines.slice(0, firstHalf).join(' '));
      paras.push(`After the break, ${lines.slice(firstHalf).join(' ').replace(/^[A-Z]/, (c) => c.toLowerCase())}`);
    } else {
      paras.push(lines.join(' '));
    }
  }

  // 3. Red cards.
  // (A goalless draw's standfirst already leads with its first red card.)
  const reds = draw && m.hs === 0 ? m.reds.slice(1) : m.reds;
  if (reds.length) {
    paras.push(reds.map((r) => `${r.player || 'A player'} was sent off for ${teamOf(r.side)} in the ${ord(r.min)} minute.`).join(' '));
  }

  // 4. The numbers, said only when they say something.
  {
    const poss = m.stat('BallPossesion');
    const xg = m.stat('expected_goals');
    const shots = m.stat('total_shots');
    const onT = m.stat('ShotsOnTarget');
    const sentences: string[] = [];
    if (poss) {
      const hp = parseInt(poss[0], 10), ap = parseInt(poss[1], 10);
      if (isFinite(hp) && isFinite(ap) && Math.abs(hp - ap) >= 10) {
        const more = hp > ap ? m.home : m.away, pct = Math.max(hp, ap);
        sentences.push(!draw && more === L
          ? `${L} had ${pct}% of the ball but could not turn it into a result.`
          : pick([`${more} dominated possession with ${pct}%.`, `${more} had ${pct}% of the ball.`]));
      }
    }
    if (shots) {
      const hs = parseInt(shots[0], 10), as = parseInt(shots[1], 10);
      if (isFinite(hs) && isFinite(as)) {
        const lead = hs >= as ? m.home : m.away;
        const target = onT ? `, with ${hs >= as ? onT[0] : onT[1]} on target to ${hs >= as ? onT[1] : onT[0]}` : '';
        sentences.push(hs === as
          ? `Both sides had ${hs} shots${onT ? ` (${onT[0]} and ${onT[1]} on target)` : ''}.`
          : `The shot count was ${Math.max(hs, as)}-${Math.min(hs, as)} in ${lead}'s favour${target}.`);
      }
    }
    if (xg) {
      const hx = parseFloat(xg[0]), ax = parseFloat(xg[1]);
      if (isFinite(hx) && isFinite(ax)) {
        const better = hx > ax ? m.home : m.away;
        const lucky = !draw && better === L && Math.abs(hx - ax) >= 0.5;
        sentences.push(lucky
          ? `On expected goals ${L} edged it, ${Math.max(hx, ax).toFixed(2)} to ${Math.min(hx, ax).toFixed(2)}.`
          : `Expected goals finished ${m.home} ${hx.toFixed(2)}, ${m.away} ${ax.toFixed(2)}.`);
      }
    }
    if (sentences.length) paras.push(sentences.join(' '));
  }

  // 5. Player of the match.
  if (m.potm) {
    const goalsBy = tally.get(m.potm.name)?.n || 0;
    const did = goalsBy >= 3 ? 'scoring a hat-trick' : goalsBy === 2 ? 'scoring twice' : goalsBy === 1 ? 'scoring once' : '';
    paras.push(pick([
      `${m.potm.name} was named player of the match${did ? ` after ${did}` : ''}${m.potm.rating ? `, with a rating of ${m.potm.rating}` : ''}.`,
      `${m.potm.name} of ${m.potm.team} was the standout performer${did ? `, ${did}` : ''}${m.potm.rating ? ` and earning a ${m.potm.rating} rating` : ''}.`,
    ]));
  }

  // 6. Where it leaves them.
  {
    const h = table.get(m.homeId), a = table.get(m.awayId);
    if (h && a) {
      const line = (team: string, t: { pos: number; pts: number }) => `${team} are ${ord(t.pos)} on ${t.pts} point${t.pts === 1 ? '' : 's'}`;
      const first = draw ? [m.home, h] as const : wSide === 'home' ? [m.home, h] as const : [m.away, a] as const;
      const second = draw ? [m.away, a] as const : wSide === 'home' ? [m.away, a] as const : [m.home, h] as const;
      paras.push(`${pick(['In the table, ', 'The result means ', 'Afterwards, '])}${line(first[0], first[1])}, while ${line(second[0], second[1])}.`.replace('The result means In', 'In'));
    }
  }

  const at = m.kickoff ? m.kickoff + 115 * 60_000 : Date.now();
  return {
    id: `mr-${m.id}`,
    title,
    summary,
    body: paras.join('\n\n'),
    image: '',
    at: Math.min(at, Date.now()),
    sources: [],
    teams: [m.home, m.away],
    teamLogos: [fmbTeamLogo(m.homeId), fmbTeamLogo(m.awayId)],
    category: 'Match report',
    matchId: `fmb:${m.id}`,
  };
}

// the preview

function preview(m: Info, table: Map<string, { pos: number; pts: number; size: number }>): NewsStory {
  const pick = chooser(`p${m.id}`);
  const comp = m.league;
  const round = roundText(m.round);
  const ko = new Date(m.kickoff);
  const time = ko.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = ko.toLocaleDateString('en-GB', { weekday: 'long' });
  const isToday = new Date().toDateString() === ko.toDateString();
  const when = isToday ? `today at ${time}` : `on ${day} at ${time}`;

  const formWord = (f: string[]) => {
    const r = f.slice(-5);
    const w = r.filter((x) => x === 'W').length, l = r.filter((x) => x === 'L').length;
    if (r.length < 3) return '';
    if (w === r.length) return `have won all of their last ${word(r.length)}`;
    if (l === 0) return `are unbeaten in ${word(r.length)}`;
    if (w === 0) return `are without a win in ${word(r.length)}`;
    return `have won ${word(w)} of their last ${word(r.length)}`;
  };

  const title = pick([
    `${m.home} v ${m.away}: ${comp} preview`,
    `Preview: ${m.home} host ${m.away}`,
    `${m.home} take on ${m.away} in ${comp}`,
  ]);
  // The standfirst sets up the contest; the first paragraph gives the where and when.
  const th = table.get(m.homeId), ta = table.get(m.awayId);
  const fhw = m.form[0].slice(-5).filter((x) => x === 'W').length, faw = m.form[1].slice(-5).filter((x) => x === 'W').length;
  const summary = th && ta
    ? `${ord(ta.pos)}-placed ${m.away} visit ${m.home}, who sit ${ord(th.pos)}, in ${comp}.`
    : m.form[0].length >= 3 && m.form[1].length >= 3
      ? `${m.home} (${fhw} win${fhw === 1 ? '' : 's'} in five) meet ${m.away} (${faw} in five) in ${comp}.`
      : `${m.home} and ${m.away} meet in ${comp} ${when}.`;

  const paras: string[] = [];
  paras.push(`${m.home} welcome ${m.away}${m.stadium ? ` to ${m.stadium}${m.city ? ` in ${m.city}` : ''}` : ''} ${when}${round ? ` in ${comp} ${round}` : ` in ${comp}`}.`);

  const fh = formWord(m.form[0]), fa = formWord(m.form[1]);
  if (fh || fa) {
    const parts: string[] = [];
    if (fh) parts.push(`${m.home} ${fh} (${m.form[0].slice(-5).join(' ')})`);
    if (fa) parts.push(`${m.away} ${fa} (${m.form[1].slice(-5).join(' ')})`);
    paras.push(`On form, ${parts.join(', while ')}.`);
  }

  const h = table.get(m.homeId), a = table.get(m.awayId);
  if (h && a) {
    const gap = Math.abs(h.pts - a.pts);
    paras.push(`${m.home} go into the game ${ord(h.pos)} on ${h.pts} points and ${m.away} ${ord(a.pos)} on ${a.pts}${gap === 0 ? ', level on points' : `, ${gap} point${gap === 1 ? '' : 's'} apart`}.`);
  }

  if (m.h2h) {
    const [hw, d, aw] = m.h2h;
    const n = hw + d + aw;
    if (n) {
      const lead = hw > aw ? `${m.home} have the better record with ${hw} win${hw === 1 ? '' : 's'} to ${aw}` : aw > hw ? `${m.away} have the better record with ${aw} win${aw === 1 ? '' : 's'} to ${hw}` : `the record is level at ${hw} win${hw === 1 ? '' : 's'} each`;
      const lastLine = m.lastMeeting ? ` The last meeting ended ${m.lastMeeting.home} ${m.lastMeeting.score} ${m.lastMeeting.away}.` : '';
      paras.push(`In ${word(n)} previous meeting${n === 1 ? '' : 's'}, ${lead}${d ? ` and ${d} draw${d === 1 ? '' : 's'}` : ''}.${lastLine}`);
    }
  }

  // Two facts at most, preferring one about each side; a second about the same
  // team starts "They" rather than repeating the name.
  const ins = m.insights.filter((x) => insightLine(m, x));
  const chosen = [ins.find((x) => x.teamId === m.homeId), ins.find((x) => x.teamId === m.awayId)].filter(Boolean) as typeof ins;
  for (const x of ins) if (chosen.length < 2 && !chosen.includes(x)) chosen.push(x);
  const facts = chosen.slice(0, 2).map((x, i) => {
    const line = insightLine(m, x);
    const team = x.teamId === m.homeId ? m.home : x.teamId === m.awayId ? m.away : '';
    return i > 0 && team && chosen[0].teamId === x.teamId && line.startsWith(team) ? `They${line.slice(team.length)}` : line;
  });
  if (facts.length) paras.push(facts.join(' '));

  if (m.referee) paras.push(`${m.referee} is the referee.`);

  return {
    id: `pv-${m.id}`,
    title,
    summary,
    body: paras.join('\n\n'),
    image: '',
    // Ranked with the day's news rather than stuck above it until kick-off.
    at: Math.min(Date.now(), Math.max(m.kickoff - 12 * 60 * 60_000, Date.now() - 6 * 60 * 60_000)),
    sources: [],
    teams: [m.home, m.away],
    teamLogos: [fmbTeamLogo(m.homeId), fmbTeamLogo(m.awayId)],
    category: 'Preview',
    matchId: `fmb:${m.id}`,
  };
}

// choosing the matches, and the cache

const ymd = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

type Cached = { story: NewsStory; kind: 'report' | 'preview'; at: number };
let cache: Record<string, Cached> | null = null;

async function loadCache(): Promise<Record<string, Cached>> {
  if (cache) return cache;
  try { cache = JSON.parse((await AsyncStorage.getItem(KEY)) || '{}') || {}; } catch { cache = {}; }
  return cache!;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

/** Today's and yesterday's reports, and the next day's previews. */
export async function matchArticles(): Promise<NewsStory[]> {
  const store = await loadCache();
  const now = Date.now();
  const followed = new Set(followedTeams().map((t) => normTeam(t.name)).filter(Boolean));

  const days = [new Date(now - 24 * 60 * 60_000), new Date(now), new Date(now + 24 * 60 * 60_000)];
  const feeds = await Promise.all(days.map((d) => fmbGet<any>(`/matches?date=${ymd(d)}`, 10 * 60_000).catch(() => null)));

  type Want = { id: string; leagueId: number; kind: 'report' | 'preview'; weight: number };
  const want: Want[] = [];
  const seen = new Set<string>();
  for (const feed of feeds) {
    for (const l of feed?.leagues || []) {
      const leagueId = Number(l?.primaryId ?? l?.id) || 0;
      for (const mt of l?.matches || []) {
        const id = String(mt?.id || '');
        if (!id || seen.has(id)) continue;
        const st = mt?.status || {};
        if (st.cancelled) continue;
        const ours = followed.has(normTeam(s(mt?.home?.name))) || followed.has(normTeam(s(mt?.away?.name)));
        if (!ours && !BIG.has(leagueId)) continue;
        const ko = Date.parse(s(st.utcTime)) || 0;
        let kind: Want['kind'] | null = null;
        if (st.finished && now - ko < 36 * 60 * 60_000) kind = 'report';
        else if (!st.started && ko > now && ko - now < 24 * 60 * 60_000) kind = 'preview';
        if (!kind) continue;
        seen.add(id);
        want.push({ id, leagueId, kind, weight: (ours ? 2 : 0) + (BIG.has(leagueId) ? 1 : 0) });
      }
    }
  }
  const reports = want.filter((w) => w.kind === 'report').sort((a, b) => b.weight - a.weight).slice(0, MAX_REPORTS);
  const previews = want.filter((w) => w.kind === 'preview').sort((a, b) => b.weight - a.weight).slice(0, MAX_PREVIEWS);

  // A report already written stays; a preview is rewritten when stale.
  const todo = [...reports, ...previews].filter((w) => {
    const c = store[`${w.kind}:${w.id}`];
    return !c || (w.kind === 'preview' && now - c.at > PREVIEW_FRESH_MS);
  });

  await pool(todo, CONCURRENCY, async (w) => {
    try {
      const d = await fmbGet<any>(`/matchDetails?matchId=${w.id}`, 5 * 60_000);
      const m = read(d, w.leagueId);
      if (!m || (w.kind === 'report' && !m.finished)) return;
      m.id = m.id || w.id;
      const table = await positions(m);
      store[`${w.kind}:${w.id}`] = { story: w.kind === 'report' ? report(m, table) : preview(m, table), kind: w.kind, at: now };
    } catch { /* this one is tried again on the next refresh */ }
  });

  // Drop what is old, and previews of matches that have kicked off since.
  const live = new Set([...reports, ...previews].map((w) => `${w.kind}:${w.id}`));
  for (const [k, v] of Object.entries(store)) {
    if (now - v.at > KEEP_MS || (v.kind === 'preview' && !live.has(k))) delete store[k];
  }
  AsyncStorage.setItem(KEY, JSON.stringify(store)).catch(() => {});

  return [...reports, ...previews]
    .map((w) => store[`${w.kind}:${w.id}`]?.story)
    .filter((x): x is NewsStory => !!x);
}
