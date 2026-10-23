// Maps SportAPI7 responses onto the shapes the screens already consume, so the
// UI barely changes. Real team colours + logo ids come through here.

import type { Nav } from './nav';

export type ApiTeam = { id: number; name: string; nameCode?: string; shortName?: string; teamColors?: { primary?: string; secondary?: string } };
export type ApiEvent = {
  id: number; customId?: string; slug?: string; startTimestamp: number;
  tournament?: { name: string; uniqueTournament?: { id: number; name: string } };
  homeTeam: ApiTeam; awayTeam: ApiTeam;
  homeScore?: { current?: number }; awayScore?: { current?: number };
  status?: { code: number; description?: string; type?: string };
};

const GENERIC = '#5B7290';
export function teamColor(t?: ApiTeam): string {
  const c = t?.teamColors?.primary;
  if (!c || !/^#([0-9a-f]{6})$/i.test(c) || c.toLowerCase() === '#ffffff' || c.toLowerCase() === '#000000') return GENERIC;
  return c;
}
export function teamShort(t?: ApiTeam): string {
  return t?.nameCode || (t?.name || '?').slice(0, 3).toUpperCase();
}

// SofaScore status.type → our status; plus a short label for the row.
export function statusOf(e: ApiEvent): { status: 'LIVE' | 'FT' | 'SCHED'; live: boolean; label: string } {
  const ty = e.status?.type;
  const desc = e.status?.description || '';
  if (ty === 'inprogress') {
    const short = /halftime/i.test(desc) ? 'HT' : /1st/i.test(desc) ? '1st' : /2nd/i.test(desc) ? '2nd' : /overtime/i.test(desc) ? 'ET' : 'LIVE';
    return { status: 'LIVE', live: true, label: short };
  }
  if (ty === 'finished') return { status: 'FT', live: false, label: 'FT' };
  const d = new Date(e.startTimestamp * 1000);
  // An unparseable date is not 00:00 and it is certainly not "NaN:NaN", which is
  // what getHours() on an Invalid Date renders into the time column. A feed that
  // filed no kick-off gets an empty label, which every status helper downstream
  // (started/finished/notStarted in data/day.ts) already reads as "unknown".
  if (!isFinite(d.getTime())) return { status: 'SCHED', live: false, label: '' };
  const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
  return { status: 'SCHED', live: false, label: `${hh}:${mm}` };
}

// One match row for MatchRow / competition lists. nav carries an `api:` id so the
// match screen knows to fetch it.
export function eventRow(e: ApiEvent) {
  const s = statusOf(e);
  return {
    nav: { type: 'match', id: `api:${e.id}` } as Nav,
    apiId: e.id,
    timeLabel: s.label, live: s.live,
    homeName: e.homeTeam.name, homeColor: teamColor(e.homeTeam), homeShort: teamShort(e.homeTeam), homeId: e.homeTeam.id,
    awayName: e.awayTeam.name, awayColor: teamColor(e.awayTeam), awayShort: teamShort(e.awayTeam), awayId: e.awayTeam.id,
    homeScore: s.status === 'SCHED' ? '–' : (e.homeScore?.current ?? '–'),
    awayScore: s.status === 'SCHED' ? '–' : (e.awayScore?.current ?? '–'),
  };
}

// Group events into Home sections by tournament (mirrors homeSectionsFor).
export function groupSections(events: ApiEvent[]) {
  const order: string[] = [];
  const byComp: Record<string, ApiEvent[]> = {};
  for (const e of events) {
    const name = e.tournament?.name || 'Other';
    if (!byComp[name]) { byComp[name] = []; order.push(name); }
    byComp[name].push(e);
  }
  return order.map((name) => {
    const first = byComp[name][0];
    const cat = (first.tournament as any)?.category?.name || '';
    const utId = first.tournament?.uniqueTournament?.id;
    const mono = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();
    return {
      name, country: cat, mono, color: GENERIC, utId,
      nav: { type: 'none' } as Nav, // competition detail via API is optional
      matches: byComp[name].map(eventRow),
    };
  });
}

// free-api-live-football-data

import { fbTeamLogo } from './api';

const FB_GENERIC = '#5B7290';
type FbMatch = {
  id: number; leagueId: number; time: string;
  home: { id: number; score: number; name: string; longName?: string };
  away: { id: number; score: number; name: string; longName?: string };
  status?: { finished?: boolean; started?: boolean; ongoing?: boolean; cancelled?: boolean; scoreStr?: string; liveTime?: { short?: string } };
};

function fbStatus(m: FbMatch): { live: boolean; sched: boolean; label: string } {
  const s = m.status || {};
  if (s.finished) return { live: false, sched: false, label: 'FT' };
  if (s.started && s.ongoing) return { live: true, sched: false, label: s.liveTime?.short || 'LIVE' };
  const hhmm = (m.time || '').split(' ')[1] || '';
  return { live: false, sched: true, label: hhmm };
}

export function fbEventRow(m: FbMatch) {
  const s = fbStatus(m);
  const short = (n: string) => (n || '?').replace(/[^A-Za-z ]/g, '').split(' ').map((w) => w[0]).join('').slice(0, 3).toUpperCase() || (n || '?').slice(0, 3).toUpperCase();
  return {
    nav: { type: 'none' } as Nav, // FB detail endpoint not wired yet
    apiId: m.id,
    timeLabel: s.label, live: s.live,
    homeName: m.home.name, homeColor: FB_GENERIC, homeShort: short(m.home.name), homeId: m.home.id, homeLogo: fbTeamLogo(m.home.id),
    awayName: m.away.name, awayColor: FB_GENERIC, awayShort: short(m.away.name), awayId: m.away.id, awayLogo: fbTeamLogo(m.away.id),
    homeScore: s.sched ? '–' : (m.home.score ?? '–'),
    awayScore: s.sched ? '–' : (m.away.score ?? '–'),
  };
}

// Build Home sections from FB matches. No league names in the feed → group into
// Live / Finished / Upcoming buckets instead.
export function fbSections(matches: FbMatch[], liveOnly: boolean) {
  const rows = matches.map((m) => ({ m, s: fbStatus(m), row: fbEventRow(m) }));
  if (liveOnly) {
    return rows.length ? [{ name: 'Live now', country: `${rows.length} matches`, mono: 'LIVE', color: '#E63946', nav: { type: 'none' } as Nav, matches: rows.map((r) => r.row) }] : [];
  }
  const live = rows.filter((r) => r.s.live).map((r) => r.row);
  const fin = rows.filter((r) => !r.s.live && !r.s.sched).map((r) => r.row);
  const up = rows.filter((r) => r.s.sched).map((r) => r.row);
  const secs: any[] = [];
  if (live.length) secs.push({ name: 'Live', country: `${live.length} matches`, mono: 'LIVE', color: '#E63946', nav: { type: 'none' }, matches: live });
  if (up.length) secs.push({ name: 'Upcoming', country: `${up.length} matches`, mono: 'SCH', color: FB_GENERIC, nav: { type: 'none' }, matches: up });
  if (fin.length) secs.push({ name: 'Finished', country: `${fin.length} matches`, mono: 'FT', color: '#1F9D55', nav: { type: 'none' }, matches: fin });
  return secs;
}

// sportdb.dev /live (real scores + logos + league names)

type SdbLive = {
  eventId: string; tournamentName: string; eventStage: string; gameTime?: string;
  startTime?: string;
  homeName: string; home3CharName?: string; homeScore?: string; homeLogo?: string;
  awayName: string; away3CharName?: string; awayScore?: string; awayLogo?: string;
};

const SDB_GENERIC = '#5B7290';
function sdbLabel(m: SdbLive): { live: boolean; label: string } {
  const gt = (m.gameTime || '').trim();
  const stage = (m.eventStage || '').toUpperCase();
  if (gt) return { live: true, label: gt.replace(/'?$/, "'").replace("''", "'") };
  if (stage === 'HALF TIME' || stage === 'HALFTIME') return { live: true, label: 'HT' };
  if (stage === 'FINISHED') return { live: false, label: 'FT' };
  if (stage === 'LIVE') return { live: true, label: 'LIVE' };
  const t = (m.startTime || '').match(/(\d{1,2}:\d{2})/);
  return { live: false, label: t ? t[1] : stage || 'LIVE' };
}

// Cache each live event so the detail screen can render it without another call.
export type SdbMatchData = {
  eventId: string; league: string; label: string; live: boolean;
  homeName: string; homeShort: string; homeLogo?: string; homeScore: string;
  awayName: string; awayShort: string; awayLogo?: string; awayScore: string;
};
export const sdbCache = new Map<string, SdbMatchData>();
export const getSdbMatch = (eventId: string) => sdbCache.get(eventId);

function sdbRow(m: SdbLive) {
  const s = sdbLabel(m);
  const homeShort = m.home3CharName || m.homeName.slice(0, 3).toUpperCase();
  const awayShort = m.away3CharName || m.awayName.slice(0, 3).toUpperCase();
  const homeScore = m.homeScore != null && m.homeScore !== '' ? m.homeScore : '–';
  const awayScore = m.awayScore != null && m.awayScore !== '' ? m.awayScore : '–';
  sdbCache.set(m.eventId, {
    eventId: m.eventId, league: m.tournamentName || 'Football', label: s.label, live: s.live,
    homeName: m.homeName, homeShort, homeLogo: m.homeLogo, homeScore,
    awayName: m.awayName, awayShort, awayLogo: m.awayLogo, awayScore,
  });
  return {
    nav: { type: 'match', id: `sdb:${m.eventId}` } as Nav,
    timeLabel: s.label, live: s.live,
    homeName: m.homeName, homeColor: SDB_GENERIC, homeShort,
    homeLogo: m.homeLogo ? { uri: m.homeLogo } : undefined,
    awayName: m.awayName, awayColor: SDB_GENERIC, awayShort,
    awayLogo: m.awayLogo ? { uri: m.awayLogo } : undefined,
    homeScore, awayScore,
  };
}

// Group /live matches by tournament, top-league names first.
export function sdbLiveSections(matches: SdbLive[]) {
  const order: string[] = [];
  const byT: Record<string, SdbLive[]> = {};
  for (const m of matches) {
    const name = m.tournamentName || 'Football';
    if (!byT[name]) { byT[name] = []; order.push(name); }
    byT[name].push(m);
  }
  const mono = (s: string) => s.replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || s.slice(0, 3).toUpperCase();
  const secs = order.map((name) => ({
    name, country: `${byT[name].length} live`, mono: mono(name), color: '#E63946', nav: { type: 'none' } as Nav,
    matches: byT[name].map(sdbRow),
  }));
  return sortSections(secs);
}

// Apify scraped fixtures (real league names + odds, no live score)

type ApifyItem = {
  home_team: string; away_team: string; start_time: string; league: string;
  odds?: { home?: number; draw?: number; away?: number };
};

const APIFY_COLORS = ['#123B73', '#0E7C86', '#8E1B45', '#1D3A6E', '#6E1638', '#1F8C4D', '#B0332C', '#54318C'];
const colorFor = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return APIFY_COLORS[h % APIFY_COLORS.length]; };
const short = (n: string) => (n || '?').replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || (n || '?').slice(0, 3).toUpperCase();

// "ENGLAND: Premier League" → { country:'England', name:'Premier League' }
function splitLeague(league: string): { country: string; name: string } {
  const idx = (league || '').indexOf(':');
  if (idx > 0) {
    const country = league.slice(0, idx).trim();
    return { country: country.charAt(0) + country.slice(1).toLowerCase(), name: league.slice(idx + 1).trim() };
  }
  return { country: '', name: league || 'Football' };
}

export function apifySections(items: ApifyItem[]) {
  const order: string[] = [];
  const byLeague: Record<string, ApifyItem[]> = {};
  for (const it of items) {
    const lg = it.league || 'Football';
    if (!byLeague[lg]) { byLeague[lg] = []; order.push(lg); }
    byLeague[lg].push(it);
  }
  return order.map((lg) => {
    const meta = splitLeague(lg);
    return {
      name: meta.name, country: meta.country, mono: short(meta.name), color: colorFor(lg), nav: { type: 'none' } as Nav,
      matches: byLeague[lg].map((it) => ({
        nav: { type: 'none' } as Nav,
        timeLabel: (it.start_time || '').split(' ')[1] || '',
        live: false,
        homeName: it.home_team, homeColor: colorFor(it.home_team), homeShort: short(it.home_team),
        awayName: it.away_team, awayColor: colorFor(it.away_team), awayShort: short(it.away_team),
        homeScore: '–', awayScore: '–',
        odds: it.odds,
      })),
    };
  });
}

// Match detail (real)

import type { TimelineRow } from './logic';

// SofaScore incidents → our TimelineRow[]. Handles goals, cards, subs, period.
export function timelineFromIncidents(incidents: any[], homeColor: string, awayColor: string): TimelineRow[] {
  const rows: TimelineRow[] = [];
  // API returns most-recent first; show chronological.
  const ord = [...incidents].reverse();
  for (const inc of ord) {
    const ty = inc.incidentType;
    if (ty === 'period') {
      const txt = inc.text || (inc.isLive ? 'Live' : 'Half time');
      rows.push({ kind: 'divider', label: txt });
      continue;
    }
    if (ty === 'injuryTime') continue;
    const isHome = !!inc.isHome;
    const accent = isHome ? homeColor : awayColor;
    const player = (inc.player || {}).name || (inc.playerName) || '';
    if (!player && ty !== 'goal') continue;
    let eventType = 'sub';
    if (ty === 'goal') eventType = 'goal';
    else if (ty === 'card') eventType = inc.incidentClass === 'yellow' ? 'yellow' : inc.incidentClass === 'red' || inc.incidentClass === 'yellowRed' ? 'red' : 'yellow';
    else if (ty === 'substitution') eventType = 'sub';
    else continue;
    const isGoal = eventType === 'goal';
    const assist = (inc.assist1 || {}).name || null;
    const inName = (inc.playerIn || {}).name;
    const outName = (inc.playerOut || {}).name;
    const detail = isGoal && assist ? 'Assist · ' + assist
      : eventType === 'sub' && inName ? 'for ' + (outName || '')
      : inc.incidentClass ? inc.incidentClass.replace(/([A-Z])/g, ' $1') : undefined;
    const minute = (inc.time != null ? inc.time : 0) + (inc.addedTime ? '+' + inc.addedTime : '') + "'";
    rows.push({
      kind: 'event', isHome, minute, player: eventType === 'sub' ? (inName || player) : player,
      detail, hasDetail: !!detail, isGoal, eventType,
      scoreAfter: isGoal ? `${inc.homeScore ?? ''}-${inc.awayScore ?? ''}` : '',
      assist: isGoal ? assist : null, accent, side: isHome ? 'home' : 'away',
    });
  }
  return rows;
}

// SofaScore statistics (period ALL) → our statGroups shape for StatBars.
export function statGroupsFromApi(statsJson: any): { title: string; rows: { label: string; homeVal: any; awayVal: any; homePct: number; awayPct: number }[] }[] {
  const all = (statsJson?.statistics || []).find((p: any) => p.period === 'ALL');
  if (!all) return [];
  return (all.groups || []).map((g: any) => ({
    title: g.groupName,
    rows: (g.statisticsItems || []).map((it: any) => {
      const hv = typeof it.homeValue === 'number' ? it.homeValue : parseFloat(it.home) || 0;
      const av = typeof it.awayValue === 'number' ? it.awayValue : parseFloat(it.away) || 0;
      const tot = hv + av;
      const hp = tot ? Math.round((hv / tot) * 100) : 50;
      return { label: it.name, homeVal: it.home, awayVal: it.away, homePct: Math.max(hp, 5), awayPct: Math.max(100 - hp, 5) };
    }),
  }));
}

// Prioritise big leagues near the top of Home.
const TOP = ['Premier League', 'LaLiga', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UEFA Champions League', 'Champions League', 'NBA', 'NHL'];
export function sortSections<T extends { name: string }>(secs: T[]): T[] {
  return [...secs].sort((a, b) => {
    const ia = TOP.indexOf(a.name), ib = TOP.indexOf(b.name);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return 0;
  });
}
