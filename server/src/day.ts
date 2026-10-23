// Server-side day union — the cold-start speed win.
//
// The app's Home list is built on the phone by fetching three full day feeds
// (ESPN + FotMob + Flashscore, ~180 KB gzipped together) and unioning ~1160
// matches on the device. This builds the same kind of list on the edge from
// FotMob's single matches-by-date feed and ships the phone a compact, already
// grouped-and-sorted payload — one small download, no on-device join.
//
// Deliberately self-contained (it does not import the app's data modules), so it
// can never regress the existing client union: the app reads this only behind the
// USE_SERVER_DAY flag and falls back to that union if this is off or fails.
//
// IMPORTANT: this is FotMob-only, so it carries fewer lower-league fixtures than
// the client's ESPN∪FotMob∪Flashscore union. Flashscore's long tail is a hard
// product requirement, so this stays OFF by default and must not become the
// default until ESPN + Flashscore are merged in here. It never changes or
// disables any source — it is an additive fast path with a full fallback.

const FMB = 'https://www.fotmob.com/api/data';
const LEAGUE_LOGO = 'https://images.fotmob.com/image_resources/logo/leaguelogo';
const TEAM_LOGO = 'https://images.fotmob.com/image_resources/logo/teamlogo';
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

// ccode (FIFA-style) → a readable country name for the section's second line.
// Only the common ones; anything unmapped shows the code, which is still honest.
const COUNTRY: Record<string, string> = {
  ENG: 'England', ESP: 'Spain', ITA: 'Italy', GER: 'Germany', FRA: 'France',
  POR: 'Portugal', NED: 'Netherlands', BEL: 'Belgium', SCO: 'Scotland', TUR: 'Turkey',
  USA: 'USA', MEX: 'Mexico', BRA: 'Brazil', ARG: 'Argentina', INT: 'International',
};

export type DayRow = {
  nav: { type: 'match'; id: string };
  kickoff: string;            // ISO; the client formats the local kick-off time
  status: 'pre' | 'live' | 'ft';
  timeLabel: string;          // live minute / FT / status word; '' when pre
  live: boolean;
  homeName: string; homeShort: string; homeId: string; homeLogo: string; homeColor: string; homeScore: string;
  awayName: string; awayShort: string; awayId: string; awayLogo: string; awayColor: string; awayScore: string;
};
export type DaySection = {
  name: string; country: string; mono: string; color: string; logo: string;
  rank: number; nav: { type: 'none' }; matches: DayRow[];
};
export type DayPayload = { date: string; done: boolean; source: 'server'; sections: DaySection[] };

const mono = (name: string) => name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

// A stable accent from the club name — the same idea as the app's colorFor, so a
// crestless badge still gets a consistent colour rather than grey.
function colorFor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffffff;
  const hue = h % 360;
  return `hsl(${hue}, 45%, 38%)`;
}

// FotMob's live clock arrives wrapped in bidi/zero-width marks and a typographic
// apostrophe ("21‎’"). Strip them to a plain "21'".
const cleanClock = (s: any) =>
  String(s || '').replace(/[‎‏‪-‮⁦-⁩]/g, '').replace(/[‘’]/g, "'").trim();

function rowOf(m: any): DayRow | null {
  if (!m?.id || !m.home || !m.away) return null;
  const st = m.status || {};
  const started = !!st.started, finished = !!st.finished, cancelled = !!st.cancelled;
  const status: DayRow['status'] = finished ? 'ft' : started ? 'live' : 'pre';
  const live = started && !finished && !cancelled;

  // The live minute is FotMob's own clock (status.liveTime.short — "21'",
  // "45+2'", "HT"), the exact figure the match page shows. NEVER computed from
  // kick-off: the feed's utcTime is the scheduled time, not the actual one, so a
  // delayed start made the list count minutes the match had not played (9' on a
  // match the detail page correctly showed at 2').
  const lt = st.liveTime || {};
  let timeLabel = '';
  if (finished) timeLabel = 'FT';
  else if (cancelled) timeLabel = 'Canc.';
  else if (started) {
    const mm = /^(\d+):/.exec(cleanClock(lt.long)); // "20:03" → minute 21 (ceil)
    timeLabel = cleanClock(lt.short) || (mm ? `${Number(mm[1]) + 1}'` : st.ongoing ? 'LIVE' : 'HT');
  }

  const showScore = started || finished;
  const sc = (v: any) => (showScore && v != null ? String(v) : '');

  return {
    nav: { type: 'match', id: `fmb:${m.id}` },
    kickoff: st.utcTime || '',
    status, timeLabel, live,
    homeName: m.home.name || '', homeShort: m.home.shortName || m.home.name || '', homeId: String(m.home.id ?? ''),
    homeLogo: m.home.id ? `${TEAM_LOGO}/${m.home.id}.png` : '', homeColor: colorFor(m.home.name || ''), homeScore: sc(m.home.score),
    awayName: m.away.name || '', awayShort: m.away.shortName || m.away.name || '', awayId: String(m.away.id ?? ''),
    awayLogo: m.away.id ? `${TEAM_LOGO}/${m.away.id}.png` : '', awayColor: colorFor(m.away.name || ''), awayScore: sc(m.away.score),
  };
}

export async function buildDay(dateYMD: string, liveOnly: boolean): Promise<DayPayload> {
  const res = await fetch(`${FMB}/matches?date=${dateYMD}`, { headers: UA });
  if (!res.ok) throw new Error(`fmb matches ${res.status}`);
  const data: any = await res.json();
  const leagues: any[] = data?.leagues || [];

  const sections: DaySection[] = [];
  for (const lg of leagues) {
    let matches = (lg.matches || []).map(rowOf).filter((r: DayRow | null): r is DayRow => !!r);
    if (liveOnly) matches = matches.filter((r: DayRow) => r.live);
    if (!matches.length) continue;
    sections.push({
      name: lg.name || '',
      country: COUNTRY[lg.ccode] || lg.ccode || '',
      mono: mono(lg.name || ''),
      color: '#2A3B55',
      logo: lg.id ? `${LEAGUE_LOGO}/${lg.id}.png` : '',
      rank: typeof lg.localRank === 'number' ? lg.localRank : (typeof lg.internalRank === 'number' ? lg.internalRank : 9999),
      nav: { type: 'none' },
      matches,
    });
  }
  // Competition importance, the way the app orders the Home list.
  sections.sort((a, b) => a.rank - b.rank);
  return { date: dateYMD, done: true, source: 'server', sections };
}
