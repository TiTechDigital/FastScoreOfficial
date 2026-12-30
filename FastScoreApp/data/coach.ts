// A coach's profile.
//
// FotMob serves coaches from the same endpoint as players — /playerData?id= —
// with `isCoach: true` and a `coachStats` block in place of the playing numbers:
// the current job and every past one with matches, wins, draws, losses and
// points per game. The career (with dates), the trophies won as a coach, the
// playing career and the next match are on the same response.

import { fmbGet } from './fmb';
import { fsPlayersByName } from './fs';
import { fixText } from './espn';
import { teamIdForName } from './team';

const IMG = 'https://images.fotmob.com/image_resources/playerimages';
const TEAM_LOGO = 'https://images.fotmob.com/image_resources/logo/teamlogo';
const FLAG = 'https://images.fotmob.com/image_resources/logo/teamlogo';

export type CoachSpell = {
  teamId: string;
  team: string;
  crest: string;
  color: string;
  from: number;
  to: number;
  current: boolean;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  ppg: number;
};

export type CoachTrophy = { team: string; teamId: string; competition: string; won: string[] };

export type CoachView = {
  id: string;
  name: string;
  photo: string;
  age: number;
  born: number;
  country: string;
  flag: string;
  team: { id: string; name: string; crest: string; color: string } | null;
  since: number;
  current: CoachSpell | null;
  spells: CoachSpell[];
  totals: { matches: number; wins: number; draws: number; losses: number; ppg: number };
  trophies: CoachTrophy[];
  playing: { team: string; teamId: string; from: number; to: number; apps: string; goals: string }[];
  next: { id: string; home: string; away: string; homeId: string; awayId: string; at: number; league: string } | null;
};

const ms = (x: any): number => Date.parse(String(x?.utcTime || x || '')) || 0;

const cache = new Map<string, CoachView>();
export const cachedCoach = (id: string) => cache.get(id);

export async function loadCoach(id: string): Promise<CoachView | null> {
  if (cache.has(id)) return cache.get(id)!;
  const d = await fmbGet<any>(`/playerData?id=${encodeURIComponent(id)}`, 6 * 60 * 60_000);
  if (!d?.name) return null;

  const info: any[] = d.playerInformation || [];
  const countryRow = info.find((r) => r?.countryCode);
  const ageRow = info.find((r) => /age/i.test(String(r?.title || '')));

  // One row per spell, not per club. The career list is the spine — it has
  // every job with its dates, a second spell at the same club included
  // (Mourinho: Real Madrid 2010–13 and again from 2026). Numbers come from
  // coachStats, matched on club *and* start date; the club alone would hand both
  // Real Madrid spells the same dates. coachStats lists the current job twice —
  // once as activeCareerEntry without dates, once among the past ones without an
  // end — and both are folded into the one current spell.
  const career: any[] = d?.careerHistory?.careerItems?.coach?.teamEntries || [];
  const cs = d.coachStats || {};
  const hist: any[] = cs.historicalCareerEntries || [];
  const DAY = 86_400_000;
  const statsFor = (tid: string, from: number, active: boolean): any => {
    const near = hist.find((h) => String(h.teamId) === tid && Math.abs(ms(h.startDate) - from) < 45 * DAY);
    if (near) return near;
    if (active && String(cs.activeCareerEntry?.teamId) === tid) return cs.activeCareerEntry;
    return null;
  };
  const make = (tid: string, name: string, color: string, from: number, to: number, current: boolean, st: any): CoachSpell => {
    const m = Number(st?.matches) || 0, w = Number(st?.wins) || 0, dr = Number(st?.draws) || 0, l = Number(st?.losses) || 0;
    return {
      teamId: tid,
      team: fixText(name),
      crest: tid ? `${TEAM_LOGO}/${tid}.png` : '',
      color,
      from,
      to: current ? 0 : to,
      current,
      matches: m, wins: w, draws: dr, losses: l,
      ppg: Number(st?.pointsPerGame) || (m ? (w * 3 + dr) / m : 0),
    };
  };
  let spells: CoachSpell[] = career.map((e) => {
    const tid = String(e.teamId || '');
    const from = ms(e.startDate);
    const st = statsFor(tid, from, !!e.active);
    return make(tid, String(e.team || st?.teamName || ''), String(st?.teamColors?.darkMode || ''), from, ms(e.endDate), !!e.active, st);
  });
  // No career list: the numbers alone, the open-ended duplicate of the current
  // job dropped.
  if (!spells.length) {
    const act = cs.activeCareerEntry;
    spells = [
      ...(act ? [make(String(act.teamId), String(act.teamName || ''), String(act.teamColors?.darkMode || ''),
        ms(hist.find((h) => String(h.teamId) === String(act.teamId) && !h.endDate)?.startDate), 0, true, act)] : []),
      ...hist.filter((h) => !(act && String(h.teamId) === String(act.teamId) && !h.endDate))
        .map((h) => make(String(h.teamId), String(h.teamName || ''), String(h.teamColors?.darkMode || ''), ms(h.startDate), ms(h.endDate), false, h)),
    ];
  }
  spells.sort((a, b) => Number(b.current) - Number(a.current) || b.from - a.from);
  const current = spells.find((s) => s.current) || null;
  const sum = spells.reduce((a, s) => ({ matches: a.matches + s.matches, wins: a.wins + s.wins, draws: a.draws + s.draws, losses: a.losses + s.losses }), { matches: 0, wins: 0, draws: 0, losses: 0 });

  const trophies: CoachTrophy[] = [];
  for (const t of d?.trophies?.coachTrophies || []) {
    for (const c of t?.tournaments || []) {
      if (c?.seasonsWon?.length) trophies.push({ team: fixText(String(t.teamName || '')), teamId: String(t.teamId || ''), competition: fixText(String(c.leagueName || '')), won: c.seasonsWon.map(String) });
    }
  }

  const playing = (d?.careerHistory?.careerItems?.senior?.teamEntries || []).map((e: any) => ({
    team: fixText(String(e.team || '')), teamId: String(e.teamId || ''), from: ms(e.startDate), to: ms(e.endDate),
    apps: String(e.appearances || '').replace('*', ''), goals: String(e.goals || '').replace('*', ''),
  }));

  const nm = d.nextMatch;
  const pt = d.primaryTeam;
  const view: CoachView = {
    id,
    name: fixText(String(d.name)),
    photo: `${IMG}/${id}.png`,
    age: Number(ageRow?.value?.numberValue) || 0,
    born: ms(d.birthDate),
    country: String(countryRow?.value?.fallback || ''),
    flag: countryRow?.countryCode ? `${FLAG}/${String(countryRow.countryCode).toLowerCase()}.png` : '',
    team: pt?.teamId ? { id: String(pt.teamId), name: fixText(String(pt.teamName || '')), crest: `${TEAM_LOGO}/${pt.teamId}.png`, color: String(pt?.teamColors?.color || '') } : null,
    since: current?.from || 0,
    current,
    spells,
    totals: { ...sum, ppg: sum.matches ? (sum.wins * 3 + sum.draws) / sum.matches : 0 },
    trophies,
    playing,
    next: nm?.matchId ? {
      id: String(nm.matchId), home: fixText(String(nm.homeName || '')), away: fixText(String(nm.awayName || '')),
      homeId: String(nm.homeId || ''), awayId: String(nm.awayId || ''), at: ms(nm.matchDate), league: fixText(String(nm.leagueName || '')),
    } : null,
  };
  cache.set(id, view);
  return view;
}

/**
 * FotMob's id for a club's current coach, from the club's own squad list —
 * for a match sheet that names the coach but carries no id (ESPN, Bzzoiro).
 */
export async function coachIdForTeam(teamName: string): Promise<string> {
  return (await coachForTeam(teamName))?.id || '';
}

/** The club's current coach as FotMob's squad list has him: id and name. */
export async function coachForTeam(teamName: string): Promise<{ id: string; name: string } | null> {
  const tid = await teamIdForName(teamName).catch(() => '');
  if (!/^\d+$/.test(tid)) return null;
  const d = await fmbGet<any>(`/teams?id=${tid}`).catch(() => null);
  let hit: { id: string; name: string } | null = null;
  const walk = (n: any): void => {
    if (hit || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (String(n?.role?.key || '') === 'coach' && n.id) { hit = { id: String(n.id), name: fixText(String(n.name || '')) }; return; }
    Object.values(n).forEach(walk);
  };
  walk(d?.squad?.squad);
  return hit;
}

const words = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[\s.-]+/).filter(Boolean);
// Name suffixes say nothing about who it is ("Dorival Júnior", "Neto").
const SUFFIX = new Set(['jr', 'junior', 'filho', 'neto', 'sobrinho']);

/**
 * Is `sheet` plausibly the same coach as FotMob's `fmb`? FotMob's surname has
 * to appear somewhere among the sheet's words. Not "last word equals last word":
 * Flashscore and Bzzoiro sometimes write the surname first ("Jorge Artur"), and
 * providers disagree on forenames and accents ("Pep" / "Josep", "García").
 */
export const sameCoach = (sheet: string, fmb: string) => {
  const mine = new Set(words(sheet));
  const theirs = words(fmb).filter((w) => !SUFFIX.has(w));
  const surname = theirs[theirs.length - 1];
  return !!surname && mine.has(surname);
};

/**
 * A face for a coach named by a sheet that carries no photo (ESPN, Flashscore,
 * Bzzoiro): the club's current coach from FotMob, but only when the names
 * agree — an older fixture from before a change of manager must not borrow the
 * new man's face.
 */
export async function coachPhotoFor(teamName: string, coachName: string): Promise<string> {
  if (!words(coachName).length) return '';
  const c = await coachForTeam(teamName).catch(() => null);
  if (c && sameCoach(coachName, c.name)) return `${IMG}/${c.id}.png`;
  // Flashscore's, when FotMob is not answering: it files a coach the way it does
  // a player, by name and by the club he is at.
  return (await fsPlayersByName([coachName], teamName).catch(() => null))?.get(coachName)?.photo || '';
}
