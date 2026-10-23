// The build-up to each goal, as Sofascore animates it: who played the ball to
// whom, from where to where, and the shot that went in.
//
// Sofascore publishes it on the goal incident itself — `footballPassingNetwork-
// Action`, a short list of touches ending in the goal — and it reaches us through
// the same sportapi7 proxy the rest of data/api.ts uses. Measured 2026-10-06 on
// Kazakhstan v Faroe Islands: the 22' header carried the corner (Bjartalíð, from
// the flag) and the finish (Knudsen, 5 m out), with the keeper's position.
//
// Coordinates are Sofascore's: percent of the whole pitch, fixed for the match —
// the home side always attacks x = 100 and the away side x = 0, whichever half
// it is. (Measured on Kazakhstan v Faroe Islands: Kazakhstan's goals finish at
// x = 100, the Faroes' at x = 0, in both halves.) They are turned into metres
// on a 105 × 68 pitch drawn the same way round, home attacking right.

import { apiGet } from './api';
import { SOFA_APIFY_BASE, SOFA_APIFY_TOKEN } from './config';
import { pairScore, minutesApart } from './bzz';

export type SofaPoint = { x: number; y: number }; // metres on the drawn pitch: x along (0..105, home attacks 105), y across (0..68)

export type SofaMove = {
  kind: string;          // "pass", "cross", "goal", "dribble", …
  player: string;        // short name, "P. Knudsen"
  shirt: string;
  from: SofaPoint;
  to: SofaPoint;
  isAssist: boolean;
};

export type SofaGoal = {
  minute: number;        // including added time — 90+2 is 92
  isHome: boolean;
  scorer: string;
  assist: string | null;
  keeper: SofaPoint | null;
  moves: SofaMove[];     // in order, the goal last
  xg: number | null;
  xgot: number | null;
  bodyPart: string;
  situation: string;
};

const toMetres = (p: any): SofaPoint | null =>
  p && isFinite(Number(p.x)) && isFinite(Number(p.y))
    ? { x: Number(p.x) * 1.05, y: Number(p.y) * 0.68 }
    : null;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Two ways in, best first:
//   1. Apify's superapis/sofascore (config.ts) — Sofascore's JSON as-is, priced
//      per request: /v1/match/live, /v1/match/list?date=, /v1/match/incidents.
//   2. The sportapi7 RapidAPI proxy (data/api.ts) — same JSON, but its free plan
//      is 50 requests a month, so it is only the fallback.
// Each is cached in memory for as long as its data can be trusted to hold.
type Hit = { at: number; data: any };
const sofaCache = new Map<string, Hit>();
const sofaInflight = new Map<string, Promise<any>>();
async function viaApify(path: string, ttl: number): Promise<any> {
  const hit = sofaCache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  if (sofaInflight.has(path)) return sofaInflight.get(path)!;
  const p = (async () => {
    const res = await fetch(SOFA_APIFY_BASE + path, { headers: { Authorization: `Bearer ${SOFA_APIFY_TOKEN}` } });
    if (!res.ok) throw new Error(`APIFY ${res.status} ${path}`);
    const data = await res.json();
    sofaCache.set(path, { at: Date.now(), data });
    return data;
  })().finally(() => sofaInflight.delete(path));
  sofaInflight.set(path, p);
  return p;
}

// A list of events from either shape: Apify answers with the array itself,
// RapidAPI wraps it in { events }.
const eventsOf = (d: any): any[] => (Array.isArray(d) ? d : Array.isArray(d?.events) ? d.events : []);

async function liveEvents(): Promise<any[]> {
  try { return eventsOf(await viaApify('/v1/match/live?sport_slug=football', 20_000)); }
  catch (e) { noteApify(e); }
  return eventsOf(await apiGet<any>('/sport/football/events/live').catch((e) => { note(e); return null; }));
}
async function dayEvents(day: Date): Promise<any[]> {
  // About 2 MB for a whole day — fetched once per day per launch, not per match.
  try { return eventsOf(await viaApify(`/v1/match/list?date=${ymd(day)}&sport_slug=football`, 15 * 60_000)); }
  catch (e) { noteApify(e); return []; }
}
async function incidentsOf(id: number): Promise<any[]> {
  try {
    const d = await viaApify(`/v1/match/incidents?match_id=${id}`, 30_000);
    return Array.isArray(d) ? d : d?.incidents || [];
  } catch (e) { noteApify(e); }
  return (await apiGet<any>(`/event/${id}/incidents`).catch((e) => { note(e); return null; }))?.incidents || [];
}

// Sofascore's id for a fixture, from its live list first (small, and where a
// match being watched is) and then the kick-off day's schedule.
const ids = new Map<string, number>();
async function findEvent(home: string, away: string, kickoff: Date | null): Promise<number | null> {
  const key = `${home}|${away}|${kickoff ? ymd(kickoff) : ''}`;
  if (ids.has(key)) return ids.get(key)!;
  const pick = (events: any[]) => {
    let best = 0, id: number | null = null;
    for (const e of events || []) {
      const ts = Number(e?.startTimestamp ?? e?.timestamp);
      const at = ts ? new Date(ts * 1000) : null;
      const s = pairScore(home, away, String(e?.homeTeam?.name || ''), String(e?.awayTeam?.name || ''), minutesApart(kickoff, at));
      if (s > best) { best = s; id = Number(e.id); }
    }
    return id;
  };
  let id = pick(await liveEvents());
  if (!id && kickoff) id = pick(await dayEvents(kickoff));
  if (id) ids.set(key, id);
  return id;
}

/** Every goal's build-up for a fixture, or [] when Sofascore has none. */
// Set when the proxy says the plan's quota is spent (HTTP 429). The free BASIC
// plan allows 50 requests a month, and every retry after that is wasted and
// still counted — so the build-ups are not asked for again for six hours, and
// the goal cards draw the finish from FotMob in the meantime.
let blockedUntil = 0;
const BLOCK_MS = 6 * 60 * 60_000;
const note = (e: unknown) => { if (/API 429/.test(String(e))) blockedUntil = Date.now() + BLOCK_MS; };
// The same for the Apify account: out of credit (402/403) means no more until
// the next cycle, so it is left alone for six hours rather than asked per goal.
let apifyBlockedUntil = 0;
const noteApify = (e: unknown) => { if (/APIFY (402|403)/.test(String(e))) apifyBlockedUntil = Date.now() + BLOCK_MS; };

export async function sofaGoals(home: string, away: string, kickoff: Date | null): Promise<SofaGoal[]> {
  if (Date.now() < blockedUntil && Date.now() < apifyBlockedUntil) return [];
  try {
    const id = await findEvent(home, away, kickoff);
    if (!id) return [];
    const incidents = await incidentsOf(id);
    const out: SofaGoal[] = [];
    for (const i of incidents) {
      if (i?.incidentType !== 'goal') continue;
      const actions: any[] = i.footballPassingNetworkAction || [];
      const moves: SofaMove[] = [];
      let last: any = null;
      for (const a of actions) {
        const from = toMetres(a.playerCoordinates);
        // The finish ends where the ball crossed the line; a pass where it was
        // received.
        const to = toMetres(a.eventType === 'goal' ? a.goalShotCoordinates : a.passEndCoordinates);
        if (!from || !to) continue;
        moves.push({
          kind: String(a.eventType || ''),
          player: String(a.player?.shortName || a.player?.name || ''),
          shirt: String(a.player?.jerseyNumber || ''),
          from, to,
          isAssist: !!a.isAssist,
        });
        if (a.eventType === 'goal') last = a;
      }
      out.push({
        minute: (Number(i.time) || 0) + (Number(i.addedTime) || 0),
        isHome: !!i.isHome,
        scorer: String(i.player?.shortName || i.player?.name || ''),
        assist: i.assist1 ? String(i.assist1.shortName || i.assist1.name || '') : null,
        keeper: toMetres(last?.gkCoordinates),
        moves,
        xg: last?.xg != null ? Number(last.xg) : null,
        xgot: last?.xgot != null ? Number(last.xgot) : null,
        bodyPart: String(last?.bodyPart || ''),
        situation: String(last?.situation || ''),
      });
    }
    return out;
  } catch (e) {
    note(e);
    return [];
  }
}
