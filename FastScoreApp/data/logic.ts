// FastScore view-model logic — ported 1:1 from the design's Component methods.
// Pure functions returning semantic data (colors/flags/values). Screens attach navigation + styling.

import {
  TEAMS, TEAM_SPORT, HOME_VENUE, COMPS, SQUAD_POOLS, SHIRT_NUMS, BENCH_NUMS, FORMATION_ROWS,
  MATCHES, TABLES, SCORERS, H2H_BY_SPORT, POSITIONS, NATIONS, PLAYER_OVERRIDES, REFEREES, VENUES,
  SYNTH, hashStr, pctPair, Match, Team,
} from './model';
import type { Nav } from './nav';

export const C = {
  green: '#1F9D55', greyBadge: '#9AA6B5', red: '#E0483E', live: '#E63946',
  ink: '#0B1626', blue: '#1450C4', grey: '#8C99AC',
};

export function resultColor(res: string): string {
  return res === 'W' ? C.green : res === 'D' ? C.greyBadge : res === 'LIVE' ? C.live : C.red;
}
export function ratingChipBg(v: string | number): string {
  const n = parseFloat(String(v));
  return n >= 8.0 ? '#0E7C5A' : n >= 7.0 ? '#1450C4' : n >= 6.5 ? '#5B7FBF' : '#8C99AC';
}
export function recentRatingBg(rv: number): string {
  return rv >= 7.5 ? '#1F9D55' : rv >= 6.8 ? '#1450C4' : '#8C99AC';
}

export function team(id: string): Team {
  return TEAMS[id] || { name: id, short: '?', color: '#8C99AC', flavor: 'ENG', coach: '' };
}
export function comp(id: string) {
  return COMPS[id] || ({} as any);
}
export function matchById(id: string): Match {
  return MATCHES.find((m) => m.id === id) || SYNTH[id];
}

export function squad(teamId: string): string[] {
  const t = team(teamId);
  const pool = SQUAD_POOLS[t.flavor] || SQUAD_POOLS.ENG;
  const blocks = Math.max(1, Math.floor(pool.length / 16));
  const off = (Math.max(0, Object.keys(TEAMS).indexOf(teamId)) % blocks) * 16;
  return pool.slice(off).concat(pool.slice(0, off));
}

export type LineupPlayer = { x: number; y: number; num: number; name: string; pos: string };
export function lineup(formation: string, isHome: boolean, teamId: string): LineupPlayer[] {
  const rows = FORMATION_ROWS[formation] || FORMATION_ROWS['4-3-3'];
  const names = squad(teamId);
  // Home occupies the top half of the pitch, away the bottom — same as espn.ts.
  const out: LineupPlayer[] = [{ x: 50, y: isHome ? 8 : 92, num: 1, name: names[0], pos: 'Goalkeeper' }];
  const roleFor = (ri: number, count: number) =>
    ri === 0 ? 'Centre-Back' : ri === rows.length - 1 ? (count >= 3 ? 'Winger' : 'Centre-Forward') : ri === 1 ? 'Central Midfield' : 'Attacking Midfield';
  let idx = 1;
  rows.forEach((count, ri) => {
    const t = rows.length > 1 ? ri / (rows.length - 1) : 0;
    const yBottom = 82 - t * 24;
    const y = isHome ? 100 - yBottom : yBottom;
    for (let j = 0; j < count; j++) {
      const span = count >= 5 ? 76 : count === 4 ? 72 : count === 3 ? 60 : count === 2 ? 34 : 0;
      const x = count > 1 ? 50 - span / 2 + (span * j) / (count - 1) : 50;
      out.push({ x: Math.round(x), y: Math.round(y), num: SHIRT_NUMS[idx] || idx + 1, name: names[idx] || 'Player', pos: roleFor(ri, count) });
      idx++;
    }
  });
  return out;
}
export function bench(teamId: string): { num: number; name: string }[] {
  const names = squad(teamId).slice(11, 16);
  return names.map((n, i) => ({ num: BENCH_NUMS[i], name: n }));
}
export function matchRating(name: string, matchId: string): string {
  const h = hashStr(name + '|' + matchId);
  return (5.9 + ((h >>> 3) % 32) / 10).toFixed(1);
}

export type StatRow = { label: string; homeVal: any; awayVal: any; homePct: number; awayPct: number };
export function statGroupsFor(m: Match): { title: string; rows: StatRow[] }[] {
  const s = m.stats;
  const mk = (label: string, pair: any[]): StatRow => {
    const [a, b] = pair;
    const [pa, pb] = pctPair(parseFloat(a), parseFloat(b));
    return { label, homeVal: a, awayVal: b, homePct: Math.max(pa, 5), awayPct: Math.max(pb, 5) };
  };
  if (m.sport === 'football') {
    const d = s || { possession: [52, 48], shots: [10, 9], bigChances: [2, 2], xg: ['1.20', '1.05'], shotsOn: [4, 3], shotsOff: [5, 5], blocked: [1, 1], corners: [5, 4], fouls: [10, 11], yellow: [1, 2], offsides: [2, 1], passAcc: [84, 82] };
    return [
      { title: 'Match overview', rows: [mk('Total shots', d.shots), mk('Big chances', d.bigChances), mk('Expected goals (xG)', d.xg), mk('Accurate passes %', d.passAcc)] },
      { title: 'Shots', rows: [mk('Shots on target', d.shotsOn), mk('Shots off target', d.shotsOff), mk('Blocked shots', d.blocked), mk('Corner kicks', d.corners)] },
      { title: 'Discipline', rows: [mk('Fouls', d.fouls), mk('Yellow cards', d.yellow), mk('Offsides', d.offsides)] },
    ];
  }
  const d = s || {};
  const keys = Object.keys(d).filter((k) => k !== 'Points');
  return [{ title: 'Team stats', rows: keys.map((k) => mk(k, (d as any)[k])) }];
}

export type TimelineRow =
  | { kind: 'divider'; label: string }
  | {
      kind: 'event'; isHome: boolean; minute: string; player: string; detail?: string; hasDetail: boolean;
      isGoal: boolean; eventType: string; scoreAfter: string; assist: string | null; accent: string; side: string;
    };

export function formatMinuteLabel(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const s = String(raw).trim().replace(/[′’]/g, "'").replace(/\s+/g, '');
  if (!s) return '';
  if (/^(ht|half[- ]?time|halftime)$/i.test(s)) return 'HT';
  if (/^(ft|full[- ]?time)$/i.test(s)) return 'FT';
  const cleaned = s.replace(/['′]/g, '');
  if (/^\d+(?:\+\d+)?$/.test(cleaned)) {
    const [base, extra] = cleaned.split('+');
    return extra ? `${base}+${extra}` : `${cleaned}'`;
  }
  const colon = cleaned.match(/^(\d+):(\d{2})$/);
  if (colon) return `${colon[1]}'`;
  const num = parseInt(cleaned, 10);
  return Number.isNaN(num) ? s : `${num}'`;
}

export function autoEvents(m: Match) {
  const evs: any[] = [];
  const hn = squad(m.home), an = squad(m.away);
  const hs = m.hs || 0, as = m.as || 0;
  for (let i = 0; i < hs; i++) evs.push({ min: 14 + i * 21, type: 'goal', side: 'home', player: hn[9 - (i % 3)], detail: 'Goal' });
  for (let i = 0; i < as; i++) evs.push({ min: 23 + i * 19, type: 'goal', side: 'away', player: an[8 - (i % 3)], detail: 'Goal' });
  evs.push({ min: 37, type: 'yellow', side: 'home', player: hn[5], detail: 'Foul' });
  evs.push({ min: 64, type: 'sub', side: 'away', player: an[11] || an[3], detail: 'for ' + an[9] });
  evs.sort((a, b) => a.min - b.min);
  const out: any[] = [];
  let inserted = false;
  evs.forEach((e) => {
    if (!inserted && e.min > 45) { out.push({ type: 'ht', label: 'Half time' }); inserted = true; }
    out.push(e);
  });
  if (!inserted) out.push({ type: 'ht', label: 'Half time' });
  return out;
}
export function timelineFor(m: Match, homeColor: string, awayColor: string): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const evs = m.events || autoEvents(m);
  let hg = 0, ag = 0;
  evs.forEach((e) => {
    if (e.type === 'ht') { rows.push({ kind: 'divider', label: e.label! }); return; }
    const isHome = e.side === 'home';
    const accent = isHome ? homeColor : awayColor;
    const isGoal = e.type === 'goal';
    if (isGoal) { if (isHome) hg++; else ag++; }
    const assist = (e.detail || '').indexOf('Assist · ') === 0 ? e.detail!.slice(9) : null;
    rows.push({
      kind: 'event', isHome, minute: formatMinuteLabel(e.min), player: e.player!, detail: e.detail, hasDetail: !!e.detail,
      isGoal, eventType: e.type, scoreAfter: hg + '-' + ag, assist, accent, side: isHome ? m.home : m.away,
    });
  });
  if (m.status === 'SCHED') return [{ kind: 'divider', label: 'Kick-off ' + m.time }];
  return rows;
}

export type TableRowVM = {
  pos: number; name: string; color: string; played: number; w: number; l: number; gd: string; pts: number;
  zone: string; form: { letter: string; color: string }[]; highlight: boolean; nav: Nav;
  // Real sources carry both: the club crest, and the name of the qualification
  // zone the colour stands for ("Champions League", "Relegation"), which is what
  // the table's legend is built from. The synthetic tables leave them unset.
  logo?: string; zoneLabel?: string;
  /** The feed's own short form ("Man City"), for a column the full name will not fit. */
  short?: string;
};
export function tableRows(compId: string, highlightIds?: string[]): TableRowVM[] {
  const rows = TABLES[compId] || [];
  return rows.map((r, i) => {
    const t = team(r.teamId);
    const hi = !!(highlightIds && highlightIds.includes(r.teamId));
    const zone = i < 4 ? '#1450C4' : compId === 'pl' && i >= rows.length - 2 ? '#E63946' : 'transparent';
    return {
      pos: i + 1, name: t.name, color: t.color, played: r.p, w: r.w, l: r.l, gd: (r.gd > 0 ? '+' : '') + r.gd, pts: r.pts, zone,
      highlight: hi, nav: { type: 'team', id: r.teamId },
      form: (r.form || []).map((f) => ({ letter: f, color: resultColor(f) })),
    };
  });
}

const countryOf: Record<string, string> = { ENG: 'England', ESP: 'Spain', GER: 'Germany', FRA: 'France', ITA: 'Italy' };

export function teamSynth(teamId: string, oppId: string, kind: string, idx: number, dateLabel: string, timeLabel?: string): Match {
  const id = 'club-' + kind + '-' + teamId + '-' + oppId;
  const h = hashStr(id);
  const compId = (TEAM_SPORT[teamId] || 'football') === 'football'
    ? (TABLES.pl.some((r) => r.teamId === teamId) ? 'pl' : TABLES.laliga.some((r) => r.teamId === teamId) ? 'laliga' : 'ucl')
    : TEAM_SPORT[teamId] === 'basketball' ? 'nba' : TEAM_SPORT[teamId] === 'hockey' ? 'nhl' : 'wimbledon';
  const atHome = idx % 2 === 0;
  if (!SYNTH[id]) SYNTH[id] = {
    id, compId, sport: TEAM_SPORT[teamId] || 'football',
    status: kind === 'past' ? 'FT' : 'SCHED', date: dateLabel, time: timeLabel || undefined,
    home: atHome ? teamId : oppId, away: atHome ? oppId : teamId,
    hs: kind === 'past' ? h % 4 : null, as: kind === 'past' ? (h >>> 3) % 3 : null,
    venue: HOME_VENUE[atHome ? teamId : oppId] || '—', ref: 'A. Taylor',
    formationHome: '4-3-3', formationAway: '4-3-3',
  };
  return SYNTH[id];
}

export function teamProfile(teamId: string, favTeamIds: string[]) {
  const t = team(teamId), h = hashStr('team' + teamId);
  const sport = TEAM_SPORT[teamId] || 'football';
  let compId: string | null = null, row: any = null, pos: number | null = null;
  Object.keys(TABLES).forEach((cid) => {
    (TABLES[cid] || []).forEach((r, i) => { if (r.teamId === teamId && !row) { compId = cid; row = r; pos = i + 1; } });
  });
  const cmp = compId ? comp(compId) : null;
  const sportPool = Object.keys(TEAMS).filter(
    (id) => id !== teamId && (TEAM_SPORT[id] || 'football') === sport && (sport !== 'football' || team(id).flavor === t.flavor),
  );
  const realFor = MATCHES.filter((m) => m.home === teamId || m.away === teamId);
  const PAST_DATES = ['14 Dec 2025', '07 Dec 2025', '30 Nov 2025', '23 Nov 2025', '09 Nov 2025', '02 Nov 2025', '26 Oct 2025', '19 Oct 2025'];
  const NEXT_DATES: [string, string][] = [['Sat 3 Jan', '15:00'], ['Wed 7 Jan', '20:45'], ['Sun 11 Jan', '17:30'], ['Sat 17 Jan', '15:00'], ['Tue 20 Jan', '20:00'], ['Sat 24 Jan', '12:30'], ['Wed 28 Jan', '19:45'], ['Sun 1 Feb', '16:30']];
  // Split a label like 'Sat 3 Jan' → { dow:'Sat', day:'3', mon:'Jan' } for the calendar chip.
  const splitDate = (label: string) => {
    const p = (label || '').split(' ');
    if (p.length >= 3) return { dow: p[0], day: p[1], mon: p[2] };
    if (p.length === 2) return { dow: '', day: p[0], mon: p[1] };
    return { dow: '', day: label, mon: '' };
  };
  const rowFor = (m: Match, opts: { past: boolean }) => {
    const isHome = m.home === teamId, opp = team(isHome ? m.away : m.home);
    const my = (isHome ? m.hs : m.as) as number, th = (isHome ? m.as : m.hs) as number;
    const live = m.status === 'LIVE';
    const res = live ? 'LIVE' : my > th ? 'W' : my === th ? 'D' : 'L';
    return {
      nav: { type: 'match', id: m.id } as Nav,
      oppName: opp.name, oppColor: opp.color, oppShort: opp.short, isHome, venueTag: isHome ? 'H' : 'A',
      comp: comp(m.compId).name, date: m.date || '', time: m.time || '', cal: splitDate(m.date || ''),
      score: m.hs === null ? '—' : m.hs + ' - ' + m.as,
      result: res, live, resultColor: resultColor(res),
      kickoff: m.time || 'TBD',
    };
  };
  const pastReal = realFor.filter((m) => m.status !== 'SCHED');
  const results = pastReal.map((m) => rowFor(m, { past: true }));
  for (let i = 0; results.length < 8 && i < sportPool.length; i++) {
    const m = teamSynth(teamId, sportPool[(h + i) % sportPool.length], 'past', i, PAST_DATES[results.length] || 'Earlier');
    results.push(rowFor(m, { past: true }));
  }
  const fixtures = realFor.filter((m) => m.status === 'SCHED').map((m) => rowFor(m, { past: false }));
  for (let i = 0; fixtures.length < 8 && i < sportPool.length; i++) {
    const nd = NEXT_DATES[fixtures.length] || ['Later', ''];
    const m = teamSynth(teamId, sportPool[(h + i + 3) % sportPool.length], 'next', i, nd[0], nd[1]);
    fixtures.push(rowFor(m, { past: false }));
  }
  const eleven = sport === 'football' ? lineup('4-3-3', true, teamId) : [];
  const names = squad(teamId);
  const squadRows = (eleven.length ? eleven.map((p) => ({ num: p.num, name: p.name, pos: p.pos })) : names.slice(0, 11).map((n, i) => ({ num: i + 1, name: n, pos: '' })))
    .concat(bench(teamId).map((b) => ({ num: b.num, name: b.name, pos: 'Substitute' })))
    .map((p) => {
      const rt = (6.4 + ((hashStr(p.name + teamId) >>> 3) % 22) / 10).toFixed(1);
      return { ...p, rating: rt, ratingBg: ratingChipBg(rt), nav: { type: 'player', name: p.name, teamId, num: p.num, pos: p.pos || null } as Nav };
    });
  const form = ((row && row.form) || ['W', 'D', 'W', 'L', 'W']).map((x: string) => ({ letter: x, color: resultColor(x) }));
  const cards = row
    ? [{ label: 'Position', value: pos }, { label: 'Points', value: row.pts, accent: true }, { label: 'Played', value: row.p }, { label: 'Goal diff', value: (row.gd > 0 ? '+' : '') + row.gd }]
    : [{ label: 'Played', value: 12 + (h % 20) }, { label: 'Won', value: 6 + (h % 9), accent: true }, { label: 'Lost', value: 2 + (h % 7) }, { label: 'Streak', value: 'W' + (1 + (h % 4)) }];

  // Synthetic transfer window: a few ins and outs drawn from the squad pool.
  const otherClubs = Object.keys(TEAMS).filter((id) => id !== teamId && (TEAM_SPORT[id] || 'football') === sport);
  const clubName = (i: number) => otherClubs.length ? team(otherClubs[(h + i * 7) % otherClubs.length]).name : 'Free agent';
  const fees = ['€42m', '€28m', '€18m', 'Loan', '€9m', 'Free', '€65m', '€12m'];
  const winFmt = (label: string, salt: number) => label + ' 20' + (24 + ((h >>> salt) % 2));
  const tName = (i: number) => names[(names.length - 1 - i + names.length) % names.length];
  const transfers = sport === 'football' ? [
    { dir: 'in' as const, name: tName(0), club: clubName(0), fee: fees[h % fees.length], window: winFmt('Summer', 2) },
    { dir: 'in' as const, name: tName(1), club: clubName(1), fee: fees[(h >>> 2) % fees.length], window: winFmt('Summer', 3) },
    { dir: 'out' as const, name: tName(2), club: clubName(2), fee: fees[(h >>> 3) % fees.length], window: winFmt('Summer', 4) },
    { dir: 'in' as const, name: tName(3), club: clubName(3), fee: fees[(h >>> 4) % fees.length], window: winFmt('Winter', 5) },
    { dir: 'out' as const, name: tName(4), club: clubName(4), fee: fees[(h >>> 5) % fees.length], window: winFmt('Winter', 6) },
  ].map((x) => ({ ...x, nav: { type: 'player', name: x.name, teamId } as Nav })) : [];

  return {
    name: t.name, short: t.short, color: t.color, coach: t.coach || '—', sport,
    country: countryOf[t.flavor] || 'International', venue: HOME_VENUE[teamId] || 'Home ground',
    founded: 1878 + (h % 40), capacity: 30 + (h % 45) + ',' + String(100 + (h % 800)).slice(0, 3),
    compName: cmp ? cmp.name : '—', compId, compNav: (compId ? { type: 'competition', id: compId } : { type: 'none' }) as Nav,
    faved: favTeamIds.includes(teamId),
    cards, form, results, fixtures, squadRows,
    standings: compId ? tableRows(compId, [teamId]) : [], hasStandings: !!compId,
    transfers, hasTransfers: transfers.length > 0,
  };
}

export function playerProfile(name: string, teamId: string, slot?: { num?: number | null; pos?: string | null } | null) {
  const t = team(teamId), h = hashStr(name + teamId), o = PLAYER_OVERRIDES[name] || {};
  const sport = TEAM_SPORT[teamId] || 'football';
  const pick = (arr: string[], salt: number) => arr[(h >>> salt) % arr.length];
  const SPEC: any = {
    football: { posList: POSITIONS.filter((p) => p !== 'Goalkeeper'), attrs: ['Attacking', 'Technical', 'Tactical', 'Defending', 'Creativity'], appsLabel: 'Apps', factA: ['Preferred foot', h % 3 === 0 ? 'Left' : 'Right'], factB: ['Market value', '€' + (5 + (h % 90)) + 'm'], comp: 'pl' },
    basketball: { posList: ['Point Guard', 'Shooting Guard', 'Small Forward', 'Power Forward', 'Center'], attrs: ['Scoring', 'Playmaking', 'Rebounding', 'Defense', 'Athleticism'], appsLabel: 'Games', factA: ['Shoots', h % 3 === 0 ? 'Left' : 'Right'], factB: ['Contract', '$' + (12 + (h % 40)) + 'm/yr'], comp: 'nba' },
    hockey: { posList: ['Centre', 'Left Wing', 'Right Wing', 'Defenceman', 'Goaltender'], attrs: ['Shooting', 'Skating', 'Passing', 'Defense', 'Physicality'], appsLabel: 'Games', factA: ['Shoots', h % 2 === 0 ? 'Left' : 'Right'], factB: ['Contract', '$' + (3 + (h % 12)) + 'm/yr'], comp: 'nhl' },
    tennis: { posList: ['Singles'], attrs: ['Serve', 'Forehand', 'Backhand', 'Movement', 'Mental'], appsLabel: 'Matches', factA: ['Plays', h % 4 === 0 ? 'Left-handed' : 'Right-handed'], factB: ['Prize money', '$' + (2 + (h % 40)) + '.4m'], comp: 'wimbledon' },
  }[sport];
  const posName = o.pos || (slot && slot.pos && sport === 'football' ? slot.pos : null) || SPEC.posList[(h >>> 2) % SPEC.posList.length];
  const isGK = posName === 'Goalkeeper' || posName === 'Goaltender';
  const isDef = posName.indexOf('Back') >= 0 || posName === 'Defenceman';
  const apps = sport === 'tennis' ? 8 + (h % 14) : 12 + (h % 12);
  const rating = o.rating || (6.6 + ((h >>> 7) % 15) / 10).toFixed(1);
  const labels = sport === 'football' && isGK ? ['Diving', 'Handling', 'Kicking', 'Reflexes', 'Positioning'] : SPEC.attrs;
  const attrs = labels.map((label: string, i: number) => ({ label, val: 62 + ((h >>> (i * 3)) % 31) }));
  let cards: any[];
  if (sport === 'football') {
    const goals = o.goals != null ? o.goals : isGK ? 0 : isDef ? (h >>> 3) % 4 : (h >>> 3) % 9;
    const assists = o.assists != null ? o.assists : isGK ? 0 : (h >>> 5) % 7;
    cards = [{ label: SPEC.appsLabel, value: apps }, { label: isGK ? 'Conceded' : 'Goals', value: isGK ? (h >>> 3) % 18 : goals, accent: true }, { label: isGK ? 'Clean sheets' : 'Assists', value: isGK ? (h >>> 8) % 9 : assists, accent: true }, { label: 'Minutes', value: apps * 74 + ((h >>> 4) % 300) }];
  } else if (sport === 'basketball') {
    cards = [{ label: 'Games', value: apps }, { label: 'PPG', value: 12 + ((h >>> 3) % 20) + '.' + ((h >>> 4) % 10), accent: true }, { label: 'RPG', value: 3 + ((h >>> 5) % 9) + '.' + ((h >>> 6) % 10), accent: true }, { label: 'APG', value: 2 + ((h >>> 7) % 8) + '.' + ((h >>> 8) % 10) }];
  } else if (sport === 'hockey') {
    cards = [{ label: 'Games', value: apps }, { label: 'Goals', value: (h >>> 3) % 22, accent: true }, { label: 'Assists', value: (h >>> 5) % 28, accent: true }, { label: 'PIM', value: (h >>> 7) % 34 }];
  } else {
    cards = [{ label: 'Matches', value: apps }, { label: 'Wins', value: Math.max(1, apps - ((h >>> 3) % 5)), accent: true }, { label: 'Titles', value: (h >>> 5) % 4, accent: true }, { label: 'Aces', value: 40 + ((h >>> 7) % 160) }];
  }
  const real = MATCHES.filter((m) => m.home === teamId || m.away === teamId);
  const usedOpps = real.map((m) => (m.home === teamId ? m.away : m.home));
  const myFlavor = t.flavor;
  const pool = sport === 'tennis' ? [] : Object.keys(TEAMS).filter((id) => id !== teamId && (TEAM_SPORT[id] || 'football') === sport && (sport !== 'football' || team(id).flavor === myFlavor) && usedOpps.indexOf(id) < 0);
  const start = pool.length ? (h >>> 2) % pool.length : 0;
  const dates = ['14 Dec 2025', '07 Dec 2025', '30 Nov 2025', '23 Nov 2025'];
  const synth: Match[] = [];
  for (let i = 0; real.length + synth.length < 4 && i < pool.length; i++) {
    const opp = pool[(start + i) % pool.length];
    usedOpps.push(opp);
    const sid = 'past-' + teamId + '-' + opp;
    const baseScore = sport === 'basketball' ? 96 + ((h >>> (i + 3)) % 28) : sport === 'hockey' ? 1 + ((h >>> (i + 3)) % 5) : (h >>> (i + 3)) % 4;
    const oppScore = sport === 'basketball' ? 94 + ((h >>> (i + 5)) % 26) : sport === 'hockey' ? (h >>> (i + 5)) % 5 : (h >>> (i + 5)) % 3;
    if (!SYNTH[sid]) SYNTH[sid] = { id: sid, compId: real[0] ? real[0].compId : SPEC.comp, sport, status: 'FT', date: dates[i] || 'Last season', home: teamId, away: opp, hs: baseScore, as: oppScore, venue: HOME_VENUE[teamId] || '—', ref: sport === 'football' ? 'A. Taylor' : '', formationHome: '4-3-3', formationAway: '4-3-3' };
    synth.push(SYNTH[sid]);
  }
  const teamMatches = real.concat(synth);
  const recent = teamMatches.slice(0, 4).map((m, i) => {
    const opp = team(m.home === teamId ? m.away : m.home), cmp = comp(m.compId);
    const mh = hashStr(name + m.id);
    const r = (6.4 + ((h >>> (i + 2)) % 20) / 10).toFixed(1);
    const rv = parseFloat(r);
    const marks: { color: string; shape: 'dot' | 'card'; label: string; kind?: string }[] = [];
    let minutes = '';
    if (sport === 'football') {
      const played = mh % 9 === 0 ? 24 + (mh % 40) : 90;
      minutes = played + "'";
      const g = isGK ? 0 : rv >= 7.8 ? 1 + (mh % 2) : mh % 4 === 0 ? 1 : 0;
      const a = isGK ? 0 : rv >= 7.2 && mh % 3 === 0 ? 1 : 0;
      if (g) marks.push({ color: '#0B1626', shape: 'dot', label: g > 1 ? g + ' goals' : 'Goal', kind: 'goal' });
      if (a) marks.push({ color: '#1450C4', shape: 'dot', label: 'Assist', kind: 'assist' });
      if (isGK && mh % 3 === 0) marks.push({ color: '#1F9D55', shape: 'dot', label: 'Clean sheet' });
      if (mh % 5 === 0) marks.push({ color: '#F2C037', shape: 'card', label: 'Yellow' });
      if (mh % 37 === 0) marks.push({ color: '#E0483E', shape: 'card', label: 'Red' });
      if (played < 90) marks.push({ color: '#C7D0DD', shape: 'dot', label: 'Off the bench' });
    } else if (sport === 'basketball') {
      minutes = 24 + (mh % 16) + ' min';
      const pts = 10 + (mh % 26), reb = 2 + ((mh >>> 3) % 12), ast = 1 + ((mh >>> 5) % 11);
      marks.push({ color: '#0B1626', shape: 'dot', label: pts + ' pts' });
      marks.push({ color: '#1450C4', shape: 'dot', label: reb + ' reb' });
      marks.push({ color: '#4F8FF0', shape: 'dot', label: ast + ' ast' });
      if ([pts, reb, ast].filter((v) => v >= 10).length >= 2) marks.push({ color: '#1F9D55', shape: 'dot', label: 'Double-double' });
    } else if (sport === 'hockey') {
      minutes = 14 + (mh % 9) + ':' + String(10 + (mh % 49)).slice(0, 2) + ' TOI';
      const g = mh % 4 === 0 ? 1 : 0, a = mh % 3 === 0 ? 1 : 0, pim = mh % 6 === 0 ? 2 : 0;
      if (g) marks.push({ color: '#0B1626', shape: 'dot', label: 'Goal' });
      if (a) marks.push({ color: '#1450C4', shape: 'dot', label: 'Assist' });
      if (pim) marks.push({ color: '#E0483E', shape: 'card', label: pim + ' PIM' });
      marks.push({ color: '#4F8FF0', shape: 'dot', label: 1 + (mh % 6) + ' shots' });
    } else {
      minutes = 1 + (mh % 3) + 'h ' + (5 + (mh % 54)) + 'm';
      marks.push({ color: '#0B1626', shape: 'dot', label: 4 + (mh % 16) + ' aces' });
      marks.push({ color: '#1450C4', shape: 'dot', label: 18 + (mh % 22) + ' winners' });
    }
    const motm = rv >= 8.0;
    return {
      nav: { type: 'match', id: m.id } as Nav,
      opp: 'vs ' + opp.name, comp: cmp.name, oppColor: opp.color, oppShort: opp.short,
      marks, hasMarks: marks.length > 0, quiet: marks.length === 0, motm, minutes,
      score: m.hs === null ? m.time || '—' : m.hs + '-' + m.as, rating: r, ratingBg: recentRatingBg(rv),
    };
  });

  // Career: season-by-season history + transfer history (synthetic, deterministic).
  const careerPool = Object.keys(TEAMS).filter((id) => id !== teamId && (TEAM_SPORT[id] || 'football') === sport && (sport !== 'football' || team(id).flavor === t.flavor));
  const clubMeta = (i: number) => {
    if (i === 0 || !careerPool.length) return { name: t.name, short: t.short, color: t.color };
    const ct = team(careerPool[(h + i * 5) % careerPool.length]);
    return { name: ct.name, short: ct.short, color: ct.color };
  };
  const clubAt = (i: number) => clubMeta(i).name;
  const YEARS = ['25/26', '24/25', '23/24', '22/23', '21/22'];
  let seasonCols: string[] = [];
  const seasons = YEARS.map((yr, i) => {
    const hh = hashStr(name + yr + teamId);
    const ap = 18 + (hh % 20);
    let cells: (string | number)[];
    if (sport === 'football') {
      seasonCols = ['Apps', 'G', 'A', 'YC', 'RC'];
      const g = isGK ? 0 : (hh >>> 2) % (isDef ? 7 : 22);
      const a = isGK ? (hh >>> 4) % 4 : (hh >>> 4) % 13;
      cells = [ap, g, a, hh % 7, (hh >>> 6) % 2];
    } else if (sport === 'basketball') {
      seasonCols = ['GP', 'PPG', 'RPG', 'APG'];
      cells = [ap + 40, 10 + (hh % 20) + '.' + (hh % 10), 2 + ((hh >>> 3) % 9) + '.' + ((hh >>> 4) % 10), 1 + ((hh >>> 5) % 8) + '.' + ((hh >>> 6) % 10)];
    } else if (sport === 'hockey') {
      seasonCols = ['GP', 'G', 'A', 'P'];
      const g = (hh >>> 2) % 30, a = (hh >>> 4) % 40; cells = [ap + 30, g, a, g + a];
    } else {
      seasonCols = ['M', 'W', 'Titles'];
      const mm = 25 + (hh % 40), w = Math.max(5, mm - (hh % 15)); cells = [mm, w, (hh >>> 3) % 5];
    }
    const cm = clubMeta(i);
    return { year: yr, club: cm.name, clubShort: cm.short, clubColor: cm.color, current: i === 0, cells };
  });
  const feeTiers = ['€65m', '€40m', '€28m', '€22m', '€12m', 'Loan', 'Free', '€8m'];
  const tYears = ['2024', '2022', '2020', '2018'];
  const transferHistory = (sport === 'football' ? tYears : tYears.slice(0, 3)).map((yr, i) => ({
    year: yr, from: clubAt(i + 1), to: i === 0 ? t.name : clubAt(i), fee: feeTiers[(h >>> (i + 1)) % feeTiers.length],
  }));

  return {
    name, teamName: t.name, teamColor: t.color, teamShort: t.short, sport,
    seasonCols, seasons, transferHistory, hasCareer: seasons.length > 0,
    pos: posName, num: slot && slot.num != null ? slot.num : o.num != null ? o.num : 1 + (h % 29), age: o.age || 20 + (h % 15),
    nat: o.nat || pick(NATIONS, 4), height: o.height || (1.7 + ((h >>> 2) % 22) / 100).toFixed(2) + ' m',
    factALabel: SPEC.factA[0], factAValue: o.foot || SPEC.factA[1], factBLabel: SPEC.factB[0], factBValue: o.value || SPEC.factB[1],
    cards, rating,
    attrs, recent, teamNav: { type: 'team', id: teamId } as Nav,
  };
}

export function refereeProfile(name: string) {
  const d = REFEREES[name] || { country: 'England', age: 42, since: 2012, level: 'National List', matches: 15, yellow: 54, red: 2, pens: 4, avg: '3.5', assistants: ['A. Holmes', 'R. West'], fourth: 'M. Salisbury', varRef: 'J. Gillett', avar: 'L. Betts' };
  const officiated = MATCHES.filter((m) => m.ref === name).slice(0, 4).map((m) => {
    const home = team(m.home), away = team(m.away);
    return { nav: { type: 'match', id: m.id } as Nav, title: home.name + ' vs ' + away.name, comp: comp(m.compId).name, score: m.hs === null ? m.time || '—' : m.hs + '-' + m.as };
  });
  return {
    name, ...d, officiated,
    crew: [{ role: 'Assistant referee 1', person: d.assistants[0] }, { role: 'Assistant referee 2', person: d.assistants[1] }, { role: 'Fourth official', person: d.fourth }, { role: 'VAR', person: d.varRef }, { role: 'Assistant VAR', person: d.avar }],
  };
}

export function venueProfile(name: string) {
  const d = VENUES[name] || { city: '—', capacity: '—', opened: '—', surface: 'Grass', pitch: '105 × 68 m', roof: 'Open', record: '—', tenants: '—', avg: '—', transport: '—', address: name };
  const num = (s: any) => parseInt(String(s).replace(/[^0-9]/g, '')) || 0;
  const fill = d.avg && d.capacity ? Math.min(100, Math.round((num(d.avg) / Math.max(1, num(d.capacity))) * 100)) : 0;
  const matches = MATCHES.filter((m) => m.venue === name).map((m) => {
    const home = team(m.home), away = team(m.away);
    return { nav: { type: 'match', id: m.id } as Nav, title: home.name + ' vs ' + away.name, comp: comp(m.compId).name, score: m.hs === null ? m.time || '—' : m.hs + '-' + m.as };
  });
  return {
    name, ...d, fill, matches,
    facts: [{ label: 'Capacity', value: d.capacity }, { label: 'Opened', value: d.opened }, { label: 'Surface', value: d.surface }, { label: 'Pitch size', value: d.pitch }, { label: 'Roof', value: d.roof }, { label: 'Record crowd', value: d.record }],
  };
}

// Register a synthetic H2H match and return its id (mirrors design's openH2HMatch).
export function registerH2H(base: Match, entry: { date: string; hs: number; as: number }, i: number): string {
  const id = 'h2h-' + base.id + '-' + i;
  if (!SYNTH[id]) SYNTH[id] = {
    id, compId: base.compId, sport: base.sport, status: 'FT', date: entry.date, home: base.home, away: base.away,
    hs: entry.hs, as: entry.as, venue: HOME_VENUE[base.home] || base.venue, ref: base.ref, formationHome: base.formationHome || '4-3-3', formationAway: base.formationAway || '4-3-3',
    quarters: base.quarters ? { home: ['—', '—', '—', '—'], away: ['—', '—', '—', '—'] } : undefined, playedOn: entry.date,
  };
  return id;
}

// Full match-detail view model.
export function matchView(m: Match, favCompIds: string[]) {
  const home = team(m.home), away = team(m.away), cmp = comp(m.compId);
  const live = m.status === 'LIVE', isFootball = m.sport === 'football', hasTable = !!TABLES[m.compId];
  const firstLabel = m.sport === 'basketball' ? 'Box Score' : m.sport === 'tennis' ? 'Sets' : m.sport === 'hockey' ? 'Periods' : 'Summary';
  const tabDefs = [{ id: 'summary', label: firstLabel }, { id: 'stats', label: 'Stats' }];
  if (isFootball) tabDefs.push({ id: 'lineups', label: 'Lineups' });
  if (hasTable) tabDefs.push({ id: 'table', label: 'Table' });
  tabDefs.push({ id: 'h2h', label: 'H2H' });

  const board = m.quarters ? { cols: ['Q1', 'Q2', 'Q3', 'Q4'], data: m.quarters, title: 'Quarter by quarter' }
    : m.periods ? { cols: ['P1', 'P2', 'P3'], data: m.periods, title: 'Period by period' } : null;
  const boardCols = board ? board.cols : [];

  const infoRows = m.sport === 'tennis'
    ? [{ label: 'Tournament', value: cmp.name + ' · ' + cmp.round, link: false, nav: { type: 'none' } as Nav },
       { label: 'Court', value: m.venue, link: true, nav: { type: 'venue', name: m.venue } as Nav },
       { label: 'Format', value: 'Best of 5 sets', link: false, nav: { type: 'none' } as Nav },
       { label: 'Duration', value: m.duration || '—', link: false, nav: { type: 'none' } as Nav }]
    : [{ label: 'Competition', value: cmp.name + ' · ' + cmp.round, link: false, nav: { type: 'competition', id: m.compId } as Nav },
       { label: m.status === 'FT' ? 'Played' : 'Kick-off', value: m.date && m.date !== 'today' ? m.date + ' · 15:00' : m.time ? 'Today ' + m.time : 'Today 15:00', link: false, nav: { type: 'none' } as Nav },
       { label: 'Stadium', value: m.venue, link: true, nav: { type: 'venue', name: m.venue } as Nav },
       { label: 'Referee', value: m.ref || '—', link: !!m.ref, nav: (m.ref ? { type: 'referee', name: m.ref } : { type: 'none' }) as Nav },
       { label: 'VAR', value: (REFEREES[m.ref] && REFEREES[m.ref].varRef) || '—', link: false, nav: (m.ref ? { type: 'referee', name: m.ref } : { type: 'none' }) as Nav }];

  const periodChips = board
    ? boardCols.map((c, i) => {
        const h = (board.data.home as any[])[i], a = (board.data.away as any[])[i];
        const played = h != null && a != null && h !== '–' && a !== '–';
        return { label: c, value: played ? h + '-' + a : '–' };
      })
    : (m.sets || []).map((st, i) => ({ label: 'S' + (i + 1), value: st[0] + '-' + st[1] }));

  const evs = (m.events || autoEvents(m)).filter((e) => e.type === 'goal');
  const scorer = (side: string) =>
    evs.filter((e) => e.side === side).map((e) => ({ label: e.player + ' ' + e.min + "'", nav: { type: 'player', name: e.player!, teamId: side === 'home' ? m.home : m.away } as Nav }));

  const h2hSet = H2H_BY_SPORT[m.sport] || H2H_BY_SPORT.football;
  const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
  const canDraw = m.sport === 'football';
  const hRes = h2hSet.map((g) => (g.hs > g.as ? 'W' : g.hs === g.as && canDraw ? 'D' : 'L'));
  const hw = hRes.filter((r) => r === 'W').length, hd = hRes.filter((r) => r === 'D').length, ha = hRes.filter((r) => r === 'L').length;

  const possPair = (m.stats && m.stats.possession) || [52, 48];

  // Substitutions: sub events carry player=came ON, detail='for X' → X went OFF.
  const allEvents = m.events || autoEvents(m);
  const subEvents = allEvents.filter((e) => e.type === 'sub');
  const subsFor = (side: string) => subEvents.filter((e) => e.side === side).map((e) => ({
    min: e.min, on: e.player!, off: (e.detail || '').replace(/^for\s+/i, '').trim(),
  }));
  const homeSubs = subsFor('home'), awaySubs = subsFor('away');
  const goalCount = (side: string) => {
    const map: Record<string, number> = {};
    allEvents.filter((e) => e.type === 'goal' && e.side === side).forEach((e) => { map[e.player!] = (map[e.player!] || 0) + 1; });
    return map;
  };
  const homeGoals = goalCount('home'), awayGoals = goalCount('away');
  const assistCount = (side: string) => {
    const map: Record<string, number> = {};
    allEvents.filter((e) => e.type === 'goal' && e.side === side && (e.detail || '').indexOf('Assist · ') === 0).forEach((e) => {
      const a = e.detail!.slice(9).trim(); map[a] = (map[a] || 0) + 1;
    });
    return map;
  };
  const homeAssists = assistCount('home'), awayAssists = assistCount('away');
  const offSet = (subs: { off: string }[]) => new Set(subs.map((s) => s.off));
  const onSet = (subs: { on: string }[]) => new Set(subs.map((s) => s.on));
  const homeOff = offSet(homeSubs), homeOn = onSet(homeSubs);
  const awayOff = offSet(awaySubs), awayOn = onSet(awaySubs);
  const subMinOff = (subs: { off: string; min: number }[], name: string) => { const s = subs.find((x) => x.off === name); return s ? s.min : null; };
  const subMinOn = (subs: { on: string; min: number }[], name: string) => { const s = subs.find((x) => x.on === name); return s ? s.min : null; };
  const substitutions = [
    ...homeSubs.map((s) => ({ ...s, side: 'home', color: home.color, onNav: { type: 'player', name: s.on, teamId: m.home } as Nav, offNav: { type: 'player', name: s.off, teamId: m.home } as Nav })),
    ...awaySubs.map((s) => ({ ...s, side: 'away', color: away.color, onNav: { type: 'player', name: s.on, teamId: m.away } as Nav, offNav: { type: 'player', name: s.off, teamId: m.away } as Nav })),
  ].sort((a, b) => a.min - b.min);

  return {
    match: m, home, away, comp: cmp, live, isFootball, hasTable, tabDefs, board, boardCols, periodChips, infoRows,
    homeColor: home.color, awayColor: away.color,
    scoreText: (m.hs === null ? '–' : m.hs) + ' : ' + (m.as === null ? '–' : m.as),
    statusLabel: live ? (m.minute ? m.minute + "'" : m.period) : m.status === 'FT' ? 'Full time' : 'Today ' + m.time,
    subScore: m.status === 'FT' ? 'Finished' : live ? 'In progress' : 'Not started',
    homeScorers: scorer('home'), awayScorers: scorer('away'),
    progress: live ? Math.min(100, Math.round(((m.minute || 45) / 90) * 100)) : m.status === 'FT' ? 100 : 0,
    refLine: m.ref ? 'Referee · ' + m.ref : '',
    homeNav: { type: 'team', id: m.home } as Nav, awayNav: { type: 'team', id: m.away } as Nav,
    compNav: { type: 'competition', id: m.compId } as Nav,
    venueNav: { type: 'venue', name: m.venue } as Nav, refNav: (m.ref ? { type: 'referee', name: m.ref } : { type: 'none' }) as Nav,
    boardTitle: board ? board.title : '',
    boardRows: board ? [
      { name: home.name, short: home.short, color: home.color, cells: board.data.home, total: m.hs },
      { name: away.name, short: away.short, color: away.color, cells: board.data.away, total: m.as },
    ] : [],
    hasLeaders: !!m.leaders,
    leaders: (m.leaders || []).map((l) => ({ ...l, homeNav: { type: 'player', name: l.homeName, teamId: m.home } as Nav, awayNav: { type: 'player', name: l.awayName, teamId: m.away } as Nav })),
    hasGoalLog: !!m.goals,
    goalLog: (m.goals || []).map((g) => ({ ...g, nav: { type: 'player', name: g.scorer, teamId: g.side === 'home' ? m.home : m.away } as Nav, color: g.side === 'home' ? home.color : away.color, short: g.side === 'home' ? home.short : away.short })),
    setCols: (m.sets || []).map((x, i) => 'S' + (i + 1)),
    setRows: m.sets ? [0, 1].map((side) => ({
      name: side === 0 ? home.name : away.name,
      serving: m.serving === (side === 0 ? 'home' : 'away'),
      games: m.sets!.map((st, i) => {
        const mine = st[side], theirs = st[1 - side], won = mine > theirs;
        const tb = m.tiebreaks && m.tiebreaks[i] ? m.tiebreaks[i][side] : '';
        return { games: mine, tb, won };
      }),
    })) : [],
    timeline: timelineFor(m, home.color, away.color),
    possHome: possPair[0], possAway: possPair[1], statGroups: statGroupsFor(m),
    homeLineup: lineup(m.formationHome || '4-3-3', true, m.home).map((p) => { const rt = matchRating(p.name, m.id); return { ...p, rating: rt, ratingBg: ratingChipBg(rt), goals: homeGoals[p.name] || 0, assists: homeAssists[p.name] || 0, subOff: homeOff.has(p.name), subMin: subMinOff(homeSubs, p.name), nav: { type: 'player', name: p.name, teamId: m.home, num: p.num, pos: p.pos } as Nav }; }),
    awayLineup: lineup(m.formationAway || '4-3-3', false, m.away).map((p) => { const rt = matchRating(p.name, m.id); return { ...p, rating: rt, ratingBg: ratingChipBg(rt), goals: awayGoals[p.name] || 0, assists: awayAssists[p.name] || 0, subOff: awayOff.has(p.name), subMin: subMinOff(awaySubs, p.name), nav: { type: 'player', name: p.name, teamId: m.away, num: p.num, pos: p.pos } as Nav }; }),
    benchHome: bench(m.home).map((b) => { const rt = matchRating(b.name, m.id); return { ...b, rating: rt, ratingBg: ratingChipBg(rt), subOn: homeOn.has(b.name), subMin: subMinOn(homeSubs, b.name), nav: { type: 'player', name: b.name, teamId: m.home, num: b.num } as Nav }; }),
    benchAway: bench(m.away).map((b) => { const rt = matchRating(b.name, m.id); return { ...b, rating: rt, ratingBg: ratingChipBg(rt), subOn: awayOn.has(b.name), subMin: subMinOn(awaySubs, b.name), nav: { type: 'player', name: b.name, teamId: m.away, num: b.num } as Nav }; }),
    hasSubs: substitutions.length > 0, substitutions,
    coachHome: home.coach, coachAway: away.coach,
    formationHome: m.formationHome, formationAway: m.formationAway,
    tableRows: hasTable ? tableRows(m.compId, [m.home, m.away]) : [],
    h2hHomeWins: hw, h2hDraws: hd, h2hAwayWins: ha, drawLabel: hd === 1 ? 'Draw' : 'Draws', showDraws: canDraw,
    // Divided by a length that is zero for a sport with no head-to-head set,
    // which reaches the bars as width: "NaN%" — a bar that silently renders at
    // full width rather than not at all.
    h2hHomePct: pct(hw, h2hSet.length), h2hDrawPct: canDraw ? pct(hd, h2hSet.length) : 0, h2hAwayPct: pct(ha, h2hSet.length),
    h2h: h2hSet.map((g, i) => ({ date: g.date, comp: g.comp, home: home.name, away: away.name, hs: g.hs, as: g.as, res: hRes[i], resColor: resultColor(hRes[i]), synthId: registerH2H(m, g, i) })),
  };
}

// Competition-detail view model.
export function compView(cid: string, favCompIds: string[]) {
  const c = comp(cid), faved = favCompIds.includes(cid);
  const compMatches = MATCHES.filter((m) => m.compId === cid);
  const next = compMatches.find((m) => m.status === 'SCHED') || compMatches[0];
  const scorers = SCORERS[cid] || [];
  const rowFor = (m: Match) => {
    const home = team(m.home), away = team(m.away), live = m.status === 'LIVE';
    return {
      nav: { type: 'match', id: m.id } as Nav,
      timeLabel: live ? (m.minute ? m.minute + "'" : String(m.period || 'LIVE').split(' ')[0]) : m.status === 'FT' ? 'FT' : m.time,
      live, homeColor: home.color, awayColor: away.color, homeName: home.name, awayName: away.name,
      homeScore: m.hs === null ? '–' : m.hs, awayScore: m.as === null ? '–' : m.as,
    };
  };
  return {
    name: c.name, country: c.country, shade: c.shade, faved,
    nextMatch: next ? { homeName: team(next.home).name, awayName: team(next.away).name, time: next.status === 'SCHED' ? next.time : next.status === 'LIVE' ? (next.minute ? next.minute + "'" : next.period) : 'FT', nav: { type: 'match', id: next.id } as Nav } : null,
    standingsTop: tableRows(cid).slice(0, 5),
    scorersTop: scorers.slice(0, 3).map((x) => ({ name: x.name, team: team(x.teamId).short, goals: x.goals })),
    fixtures: compMatches.filter((m) => m.status === 'SCHED').map(rowFor),
    results: compMatches.filter((m) => m.status !== 'SCHED').map(rowFor),
    fullTable: tableRows(cid),
    scorersFull: scorers.map((x, i) => ({ rank: i + 1, name: x.name, team: team(x.teamId).name, goals: x.goals, color: team(x.teamId).color, short: team(x.teamId).short, nav: { type: 'player', name: x.name, teamId: x.teamId } as Nav })),
  };
}

// Home-tab sections for a given sport + date filter.
// `isToday` is passed in because the caller owns the day strip's index space —
// the sample fixtures only exist for today and for LIVE.
export function homeSectionsFor(sport: string, dateIdx: number, isToday = dateIdx === 3) {
  const homeVisible = isToday || dateIdx === -1;
  let pool = MATCHES.filter((m) => m.sport === sport);
  if (dateIdx === -1) pool = pool.filter((m) => m.status === 'LIVE');
  const visible = homeVisible ? pool : [];
  const compIds = [...new Set(visible.map((m) => m.compId))];
  return compIds.map((cid) => {
    const c = comp(cid);
    return {
      name: c.name, country: c.country, mono: c.mono, color: c.badge || '#1450C4', nav: { type: 'competition', id: cid } as Nav,
      matches: visible.filter((m) => m.compId === cid).map((m) => {
        const home = team(m.home), away = team(m.away), live = m.status === 'LIVE';
        return {
          nav: { type: 'match', id: m.id } as Nav,
          timeLabel: live ? (m.minute ? m.minute + "'" : String(m.period || 'LIVE').split(' ')[0]) : m.status === 'FT' ? 'FT' : m.time,
          live, homeColor: home.color, awayColor: away.color, homeName: home.name, awayName: away.name,
          homeScore: m.hs === null ? '–' : m.hs, awayScore: m.as === null ? '–' : m.as,
        };
      }),
    };
  });
}

export function searchAll() {
  return [
    ...Object.keys(TEAMS).map((id) => ({ id, type: 'team', name: team(id).name, sub: 'Team', color: team(id).color, mono: team(id).short, nav: { type: 'team', id } as Nav })),
    ...Object.keys(COMPS).map((id) => ({ id, type: 'comp', name: comp(id).name, sub: comp(id).country, color: comp(id).badge, mono: comp(id).mono, nav: { type: 'competition', id } as Nav })),
  ];
}
