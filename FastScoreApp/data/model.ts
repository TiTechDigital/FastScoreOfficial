// FastScore data model — ported 1:1 from the HTML design template.

import { ENABLED_SPORTS } from './config';

export type Sport = 'football' | 'basketball' | 'tennis' | 'hockey';

export type Team = { name: string; short: string; color: string; flavor: string; coach: string };

export const TEAMS: Record<string, Team> = {
  ars: { name: 'Arsenal', short: 'ARS', color: '#C81E2B', flavor: 'ENG', coach: 'M. Arteta' },
  mci: { name: 'Manchester City', short: 'MCI', color: '#3E8EC4', flavor: 'ENG', coach: 'P. Guardiola' },
  lfc: { name: 'Liverpool', short: 'LIV', color: '#B3182F', flavor: 'ENG', coach: 'A. Slot' },
  che: { name: 'Chelsea', short: 'CHE', color: '#0B3F91', flavor: 'ENG', coach: 'E. Maresca' },
  tot: { name: 'Tottenham', short: 'TOT', color: '#16234A', flavor: 'ENG', coach: 'A. Postecoglou' },
  mun: { name: 'Man United', short: 'MUN', color: '#C0392B', flavor: 'ENG', coach: 'R. Amorim' },
  new: { name: 'Newcastle', short: 'NEW', color: '#2B2B2B', flavor: 'ENG', coach: 'E. Howe' },
  avl: { name: 'Aston Villa', short: 'AVL', color: '#6E1638', flavor: 'ENG', coach: 'U. Emery' },
  whu: { name: 'West Ham', short: 'WHU', color: '#7A263A', flavor: 'ENG', coach: 'G. Potter' },
  bha: { name: 'Brighton', short: 'BHA', color: '#1466B8', flavor: 'ENG', coach: 'F. Hürzeler' },
  rma: { name: 'Real Madrid', short: 'RMA', color: '#1D3A6E', flavor: 'ESP', coach: 'C. Ancelotti' },
  fcb: { name: 'Barcelona', short: 'BAR', color: '#8E1B45', flavor: 'ESP', coach: 'H. Flick' },
  atm: { name: 'Atlético Madrid', short: 'ATM', color: '#B0332C', flavor: 'ESP', coach: 'D. Simeone' },
  sev: { name: 'Sevilla', short: 'SEV', color: '#AF2436', flavor: 'ESP', coach: 'G. García' },
  bay: { name: 'Bayern Munich', short: 'BAY', color: '#B62233', flavor: 'GER', coach: 'V. Kompany' },
  psg: { name: 'Paris SG', short: 'PSG', color: '#123A63', flavor: 'FRA', coach: 'L. Enrique' },
  int: { name: 'Inter', short: 'INT', color: '#1B4E8C', flavor: 'ITA', coach: 'S. Inzaghi' },
  dor: { name: 'Dortmund', short: 'BVB', color: '#C9A227', flavor: 'GER', coach: 'N. Sahin' },
  lal: { name: 'LA Lakers', short: 'LAL', color: '#54318C', flavor: 'ENG', coach: 'JJ Redick' },
  bos: { name: 'Boston Celtics', short: 'BOS', color: '#1E7A46', flavor: 'ENG', coach: 'J. Mazzulla' },
  gsw: { name: 'Golden State', short: 'GSW', color: '#1D428A', flavor: 'ENG', coach: 'S. Kerr' },
  mia: { name: 'Miami Heat', short: 'MIA', color: '#8E1F3C', flavor: 'ENG', coach: 'E. Spoelstra' },
  tor: { name: 'Maple Leafs', short: 'TML', color: '#0F2E63', flavor: 'ENG', coach: 'C. Berube' },
  mtl: { name: 'Canadiens', short: 'MTL', color: '#A32330', flavor: 'FRA', coach: 'M. St-Louis' },
  djk: { name: 'N. Djokovic', short: 'ND', color: '#1450C4', flavor: 'ENG', coach: '' },
  alc: { name: 'C. Alcaraz', short: 'CA', color: '#C86A2B', flavor: 'ESP', coach: '' },
};

export const TEAM_SPORT: Record<string, Sport> = {
  lal: 'basketball', bos: 'basketball', gsw: 'basketball', mia: 'basketball',
  tor: 'hockey', mtl: 'hockey', djk: 'tennis', alc: 'tennis',
};

export const HOME_VENUE: Record<string, string> = {
  che: 'Stamford Bridge', ars: 'Emirates Stadium', lfc: 'Anfield', tot: 'Tottenham Hotspur Stadium',
  whu: 'London Stadium', avl: 'Villa Park', mci: 'Etihad Stadium', mun: 'Old Trafford',
  new: "St James' Park", bha: 'Amex Stadium', rma: 'Santiago Bernabéu', fcb: 'Estadi Olímpic',
  atm: 'Metropolitano', sev: 'Ramón Sánchez-Pizjuán', bay: 'Allianz Arena', psg: 'Parc des Princes',
  int: 'San Siro', dor: 'Signal Iduna Park', lal: 'Crypto.com Arena', bos: 'TD Garden',
  gsw: 'Chase Center', mia: 'Kaseya Center', tor: 'Scotiabank Arena', mtl: 'Bell Centre',
};

export type Comp = {
  name: string; mono: string; badge: string; country: string; sport: Sport; round: string; shade: [string, string, string];
};

// shade tuples decoded from the design's 3-stop CSS gradients (150deg).
export const COMPS: Record<string, Comp> = {
  pl: { name: 'Premier League', mono: 'PL', badge: '#123B73', country: 'England', sport: 'football', round: 'Matchweek 15', shade: ['#0B2A55', '#154089', '#1B4EA5'] },
  ucl: { name: 'Champions League', mono: 'UCL', badge: '#20399C', country: 'Europe', sport: 'football', round: 'League phase · MD6', shade: ['#101F52', '#20399C', '#2A50C6'] },
  laliga: { name: 'LaLiga', mono: 'LL', badge: '#1C7ED6', country: 'Spain', sport: 'football', round: 'Matchday 16', shade: ['#123F73', '#1667B0', '#1C7ED6'] },
  nba: { name: 'NBA', mono: 'NBA', badge: '#0E7C86', country: 'USA', sport: 'basketball', round: 'Regular season', shade: ['#0B4657', '#0C6C79', '#0E7C86'] },
  wimbledon: { name: 'Wimbledon', mono: 'WIM', badge: '#2A50C6', country: 'England', sport: 'tennis', round: 'Round of 16', shade: ['#101F52', '#20399C', '#2A50C6'] },
  nhl: { name: 'NHL', mono: 'NHL', badge: '#1667B0', country: 'USA', sport: 'hockey', round: 'Regular season', shade: ['#123F73', '#1667B0', '#1C7ED6'] },
};

export const SQUAD_POOLS: Record<string, string[]> = {
  ENG: ['Henderson', 'Walker', 'Stones', 'Colwill', 'Robertson', 'Rice', 'Gallagher', 'Foden', 'Saka', 'Watkins', 'Ødegaard', 'Havertz', 'Maddison', 'Toney', 'Gordon', 'Branthwaite',
    'Pickford', 'Trippier', 'Guéhi', 'Konsa', 'Lewis', 'Wharton', 'Palmer', 'Bellingham', 'Bowen', 'Solanke', 'Eze', 'Turner', 'Livramento', 'Mings', 'Anderson', 'Archer'],
  ESP: ['Simón', 'Carvajal', 'Laporte', 'Torres', 'Balde', 'Rodri', 'Pedri', 'Gavi', 'Yamal', 'Morata', 'Williams', 'Raya', 'Zubimendi', 'Olmo', 'Merino', 'Cubarsí'],
  FRA: ['Maignan', 'Koundé', 'Saliba', 'Upamecano', 'Hernández', 'Camavinga', 'Tchouaméni', 'Griezmann', 'Dembélé', 'Kolo Muani', 'Coman', 'Areola', 'Fofana', 'Thuram', 'Barcola', 'Zaïre-Emery'],
  ITA: ['Donnarumma', 'Di Lorenzo', 'Bastoni', 'Calafiori', 'Dimarco', 'Barella', 'Jorginho', 'Frattesi', 'Chiesa', 'Retegui', 'Zaccagni', 'Vicario', 'Locatelli', 'Raspadori', 'Scamacca', 'Cambiaso'],
  GER: ['Neuer', 'Kimmich', 'Tah', 'Rüdiger', 'Raum', 'Andrich', 'Musiala', 'Wirtz', 'Sané', 'Havertz', 'Gnabry', 'Baumann', 'Groß', 'Führich', 'Undav', 'Anton'],
};

export const SHIRT_NUMS = [1, 2, 5, 6, 3, 4, 8, 10, 7, 9, 11];
export const BENCH_NUMS = [13, 15, 17, 20, 22];
export const FORMATION_ROWS: Record<string, number[]> = {
  '4-3-3': [4, 3, 3], '4-2-3-1': [4, 2, 3, 1], '4-4-2': [4, 4, 2], '3-5-2': [3, 5, 2], '4-1-4-1': [4, 1, 4, 1],
};

export type MatchEvent = { min: number; type: string; side?: string; player?: string; detail?: string; label?: string };
export type Match = {
  id: string; compId: string; sport: Sport; status: string; minute?: number | null; period?: string;
  date?: string; time?: string; home: string; away: string; hs: number | null; as: number | null;
  venue: string; ref: string; formationHome?: string; formationAway?: string;
  stats?: Record<string, any>; events?: MatchEvent[];
  quarters?: { home: any[]; away: any[] }; periods?: { home: number[]; away: number[] };
  leaders?: { label: string; homeName: string; homeVal: number; awayName: string; awayVal: number }[];
  goals?: { period: string; time: string; side: string; scorer: string; assists: string; score: string }[];
  sets?: number[][]; tiebreaks?: Record<number, string[]>; serving?: string; duration?: string;
  playedOn?: string;
};

export const MATCHES: Match[] = [
  { id: 'm1', compId: 'pl', sport: 'football', status: 'LIVE', minute: 63, date: 'today', home: 'che', away: 'ars', hs: 0, as: 1, venue: 'Stamford Bridge', ref: 'M. Oliver', formationHome: '4-2-3-1', formationAway: '4-3-3',
    stats: { possession: [47, 53], shots: [11, 15], bigChances: [2, 4], xg: ['1.14', '1.86'], shotsOn: [3, 6], shotsOff: [7, 9], blocked: [1, 0], corners: [4, 7], fouls: [11, 8], yellow: [2, 1], offsides: [1, 2], passAcc: [82, 87] },
    events: [{ min: 12, type: 'yellow', side: 'home', player: 'Colwill', detail: 'Foul' }, { min: 34, type: 'goal', side: 'away', player: 'Saka', detail: 'Assist · Ødegaard' }, { min: 45, type: 'ht', label: 'Half time · 0-1' }, { min: 52, type: 'sub', side: 'home', player: 'Gallagher', detail: 'for Foden' }, { min: 58, type: 'yellow', side: 'away', player: 'Rice', detail: 'Tactical foul' }, { min: 61, type: 'sub', side: 'away', player: 'Havertz', detail: 'for Watkins' }] },
  { id: 'm2', compId: 'pl', sport: 'football', status: 'FT', date: 'today', home: 'tot', away: 'whu', hs: 2, as: 2, venue: 'Tottenham Hotspur Stadium', ref: 'A. Taylor', formationHome: '4-3-3', formationAway: '4-4-2' },
  { id: 'm3', compId: 'pl', sport: 'football', status: 'SCHED', time: '17:30', date: 'today', home: 'lfc', away: 'avl', hs: null, as: null, venue: 'Anfield', ref: 'S. Attwell', formationHome: '4-3-3', formationAway: '3-5-2' },
  { id: 'm4', compId: 'ucl', sport: 'football', status: 'FT', date: 'today', home: 'rma', away: 'bay', hs: 3, as: 1, venue: 'Santiago Bernabéu', ref: 'S. Marciniak', formationHome: '4-3-3', formationAway: '4-2-3-1' },
  { id: 'm5', compId: 'ucl', sport: 'football', status: 'LIVE', minute: 29, date: 'today', home: 'psg', away: 'int', hs: 1, as: 1, venue: 'Parc des Princes', ref: 'D. Orsato', formationHome: '4-3-3', formationAway: '3-5-2' },
  { id: 'm6', compId: 'laliga', sport: 'football', status: 'FT', date: 'today', home: 'fcb', away: 'atm', hs: 2, as: 0, venue: 'Estadi Olímpic', ref: 'J. Sánchez', formationHome: '4-3-3', formationAway: '4-4-2' },
  { id: 'm7', compId: 'laliga', sport: 'football', status: 'SCHED', time: '20:00', date: 'today', home: 'sev', away: 'rma', hs: null, as: null, venue: 'Ramón Sánchez-Pizjuán', ref: 'C. Soto', formationHome: '4-4-2', formationAway: '4-3-3' },
  { id: 'm8', compId: 'nba', sport: 'basketball', status: 'LIVE', minute: null, period: 'Q3 04:12', date: 'today', home: 'lal', away: 'bos', hs: 72, as: 72, venue: 'Crypto.com Arena', ref: '',
    quarters: { home: [24, 22, 26, '–'], away: [28, 20, 24, '–'] },
    leaders: [{ label: 'Points', homeName: 'L. James', homeVal: 21, awayName: 'J. Tatum', awayVal: 24 }, { label: 'Rebounds', homeName: 'A. Davis', homeVal: 9, awayName: 'A. Horford', awayVal: 7 }, { label: 'Assists', homeName: 'A. Reaves', homeVal: 6, awayName: 'D. White', awayVal: 5 }],
    stats: { Points: [72, 72], Rebounds: [28, 25], Assists: [15, 17], 'FG%': [46, 49], '3PT%': [38, 41], Turnovers: [7, 9] } },
  { id: 'm9', compId: 'nba', sport: 'basketball', status: 'FT', date: 'today', home: 'gsw', away: 'mia', hs: 104, as: 99, venue: 'Chase Center', ref: '',
    quarters: { home: [26, 28, 24, 26], away: [24, 25, 27, 23] },
    leaders: [{ label: 'Points', homeName: 'S. Curry', homeVal: 34, awayName: 'T. Herro', awayVal: 27 }, { label: 'Rebounds', homeName: 'D. Green', homeVal: 11, awayName: 'B. Adebayo', awayVal: 13 }, { label: 'Assists', homeName: 'S. Curry', homeVal: 9, awayName: 'T. Herro', awayVal: 6 }],
    stats: { Points: [104, 99], Rebounds: [42, 45], Assists: [27, 21], 'FG%': [48, 45], '3PT%': [41, 36], Turnovers: [11, 14] } },
  { id: 'm10', compId: 'nhl', sport: 'hockey', status: 'FT', date: 'today', home: 'tor', away: 'mtl', hs: 4, as: 2, venue: 'Scotiabank Arena', ref: '',
    periods: { home: [1, 2, 1], away: [0, 1, 1] },
    goals: [{ period: 'P1', time: '08:24', side: 'home', scorer: 'A. Matthews', assists: 'Marner, Rielly', score: '1-0' }, { period: 'P2', time: '03:11', side: 'away', scorer: 'N. Suzuki', assists: 'Caufield', score: '1-1' }, { period: 'P2', time: '11:47', side: 'home', scorer: 'W. Nylander', assists: 'Matthews', score: '2-1' }, { period: 'P2', time: '18:02', side: 'home', scorer: 'M. Marner', assists: 'Tavares, Nylander', score: '3-1' }, { period: 'P3', time: '06:35', side: 'away', scorer: 'C. Caufield', assists: 'Suzuki', score: '3-2' }, { period: 'P3', time: '19:12', side: 'home', scorer: 'J. Tavares', assists: 'empty net', score: '4-2' }],
    stats: { 'Shots on goal': [34, 28], Saves: [26, 30], 'Power plays': [2, 1], 'Penalty minutes': [8, 12], 'Faceoffs won': [31, 27] } },
  { id: 'm11', compId: 'wimbledon', sport: 'tennis', status: 'LIVE', minute: null, period: 'Set 4', date: 'today', home: 'djk', away: 'alc', hs: 2, as: 1, venue: 'Centre Court', ref: '',
    sets: [[6, 4], [3, 6], [7, 6], [2, 3]], tiebreaks: { 2: ['7', '5'] }, serving: 'home', duration: '3h 12m',
    stats: { Aces: [9, 14], 'Double faults': [2, 3], '1st serve %': [64, 71], Winners: [28, 35], 'Break points won': [3, 2] } },
];

export type TableRow = { teamId: string; p: number; w: number; d: number; l: number; gd: number; pts: number; form: string[] };
export const TABLES: Record<string, TableRow[]> = {
  pl: [{ teamId: 'ars', p: 14, w: 11, d: 4, l: 1, gd: 22, pts: 37, form: ['W', 'W', 'D', 'W', 'W'] }, { teamId: 'mci', p: 14, w: 10, d: 2, l: 2, gd: 26, pts: 32, form: ['W', 'L', 'W', 'W', 'D'] }, { teamId: 'new', p: 15, w: 9, d: 3, l: 3, gd: 18, pts: 30, form: ['W', 'W', 'L', 'W', 'D'] }, { teamId: 'tot', p: 15, w: 9, d: 2, l: 4, gd: 10, pts: 29, form: ['D', 'W', 'W', 'L', 'W'] }, { teamId: 'mun', p: 14, w: 8, d: 2, l: 4, gd: 0, pts: 26, form: ['L', 'W', 'W', 'D', 'L'] }, { teamId: 'lfc', p: 14, w: 6, d: 4, l: 4, gd: 11, pts: 22, form: ['D', 'W', 'L', 'D', 'W'] }, { teamId: 'bha', p: 14, w: 6, d: 3, l: 5, gd: 4, pts: 21, form: ['W', 'L', 'D', 'L', 'W'] }, { teamId: 'che', p: 14, w: 6, d: 3, l: 5, gd: 0, pts: 21, form: ['L', 'D', 'W', 'W', 'L'] }, { teamId: 'avl', p: 14, w: 5, d: 4, l: 5, gd: -3, pts: 19, form: ['D', 'L', 'W', 'D', 'L'] }, { teamId: 'whu', p: 14, w: 3, d: 4, l: 7, gd: -12, pts: 13, form: ['L', 'D', 'L', 'L', 'D'] }],
  ucl: [{ teamId: 'rma', p: 6, w: 5, d: 1, l: 0, gd: 11, pts: 16, form: ['W', 'W', 'D', 'W', 'W'] }, { teamId: 'bay', p: 6, w: 4, d: 2, l: 0, gd: 9, pts: 14, form: ['W', 'D', 'W', 'W', 'D'] }, { teamId: 'psg', p: 6, w: 4, d: 1, l: 1, gd: 6, pts: 13, form: ['W', 'W', 'L', 'W', 'D'] }, { teamId: 'int', p: 6, w: 3, d: 2, l: 1, gd: 4, pts: 11, form: ['D', 'W', 'W', 'D', 'L'] }, { teamId: 'dor', p: 6, w: 3, d: 0, l: 3, gd: 1, pts: 9, form: ['L', 'W', 'W', 'L', 'L'] }, { teamId: 'fcb', p: 6, w: 2, d: 2, l: 2, gd: 0, pts: 8, form: ['D', 'L', 'W', 'D', 'W'] }],
  laliga: [{ teamId: 'rma', p: 15, w: 12, d: 2, l: 1, gd: 20, pts: 38, form: ['W', 'W', 'W', 'D', 'W'] }, { teamId: 'fcb', p: 15, w: 11, d: 2, l: 2, gd: 19, pts: 35, form: ['W', 'L', 'W', 'W', 'W'] }, { teamId: 'atm', p: 15, w: 9, d: 4, l: 2, gd: 15, pts: 31, form: ['D', 'W', 'W', 'D', 'W'] }, { teamId: 'sev', p: 15, w: 6, d: 4, l: 5, gd: 2, pts: 22, form: ['L', 'D', 'W', 'L', 'D'] }],
};

export const SCORERS: Record<string, { teamId: string; name: string; goals: number }[]> = {
  pl: [{ teamId: 'mci', name: 'E. Haaland', goals: 18 }, { teamId: 'tot', name: 'H. Kane', goals: 14 }, { teamId: 'ars', name: 'B. Saka', goals: 11 }, { teamId: 'lfc', name: 'M. Salah', goals: 10 }, { teamId: 'new', name: 'A. Isak', goals: 9 }],
  ucl: [{ teamId: 'rma', name: 'K. Mbappé', goals: 9 }, { teamId: 'bay', name: 'H. Kane', goals: 8 }, { teamId: 'psg', name: 'O. Dembélé', goals: 6 }],
  laliga: [{ teamId: 'rma', name: 'K. Mbappé', goals: 17 }, { teamId: 'fcb', name: 'R. Lewandowski', goals: 15 }, { teamId: 'atm', name: 'A. Griezmann', goals: 9 }],
};

export const NEWS = [
  { id: 'n1', title: 'Arsenal edge Chelsea in a tense London derby', category: 'Football', meta: '241K views · 1h ago', stripeA: '#123B73', stripeB: '#1C7ED6' },
  { id: 'n2', title: 'Haaland reaches 100 Premier League goals in record time', category: 'Football', meta: '198K views · 3h ago', stripeA: '#0B2A55', stripeB: '#154C91' },
  { id: 'n3', title: 'Lakers rally late to edge Celtics in overtime classic', category: 'Basketball', meta: '87K views · 5h ago', stripeA: '#0B5566', stripeB: '#0E7C86' },
  { id: 'n4', title: 'Djokovic through to the quarter-finals after five sets', category: 'Tennis', meta: '64K views · 6h ago', stripeA: '#13317A', stripeB: '#2450C4' },
  { id: 'n5', title: 'Mbappé hat-trick sends Real Madrid clear at the top', category: 'Football', meta: '312K views · 8h ago', stripeA: '#154C91', stripeB: '#1C7ED6' },
  { id: 'n6', title: 'Maple Leafs extend winning streak to six games', category: 'Hockey', meta: '41K views · 1d ago', stripeA: '#0B2A55', stripeB: '#123B73' },
];

export const SPORTS = [{ id: 'football', label: 'Football' }, { id: 'basketball', label: 'Basketball' }, { id: 'tennis', label: 'Tennis' }, { id: 'hockey', label: 'Hockey' }] as const;

// The ones actually offered right now — see ENABLED_SPORTS in data/config.ts for
// why the others are hidden rather than removed.
export const SPORTS_SHOWN = SPORTS.filter((s) => ENABLED_SPORTS.includes(s.id));
export const NAV = [{ id: 'home', label: 'Home' }, { id: 'favorites', label: 'Favourites' }, { id: 'news', label: 'News' }, { id: 'search', label: 'Search' }, { id: 'profile', label: 'Profile' }] as const;

export const H2H_BY_SPORT: Record<string, { date: string; hs: number; as: number; comp: string }[]> = {
  football: [{ date: '12 Apr 2026', hs: 2, as: 1, comp: 'Premier League' }, { date: '03 Dec 2025', hs: 1, as: 1, comp: 'Premier League' }, { date: '19 Aug 2025', hs: 0, as: 2, comp: 'FA Cup' }, { date: '21 Mar 2025', hs: 3, as: 0, comp: 'Premier League' }],
  basketball: [{ date: '02 Mar 2026', hs: 118, as: 112, comp: 'NBA' }, { date: '14 Jan 2026', hs: 104, as: 121, comp: 'NBA' }, { date: '28 Nov 2025', hs: 99, as: 96, comp: 'NBA' }, { date: '19 Apr 2025', hs: 108, as: 115, comp: 'NBA Playoffs' }],
  tennis: [{ date: '09 Jun 2026', hs: 3, as: 1, comp: 'Roland Garros · SF' }, { date: '17 Nov 2025', hs: 1, as: 2, comp: 'ATP Finals' }, { date: '14 Jul 2025', hs: 3, as: 2, comp: 'Wimbledon · Final' }, { date: '26 Jan 2025', hs: 0, as: 3, comp: 'Australian Open · QF' }],
  hockey: [{ date: '21 Feb 2026', hs: 4, as: 2, comp: 'NHL' }, { date: '06 Dec 2025', hs: 2, as: 5, comp: 'NHL' }, { date: '18 Oct 2025', hs: 4, as: 3, comp: 'NHL · OT' }, { date: '02 Apr 2025', hs: 6, as: 1, comp: 'NHL' }],
};

export const POSITIONS = ['Goalkeeper', 'Centre-Back', 'Left-Back', 'Right-Back', 'Defensive Midfield', 'Central Midfield', 'Attacking Midfield', 'Left Winger', 'Right Winger', 'Centre-Forward'];
export const NATIONS = ['England', 'Spain', 'France', 'Brazil', 'Portugal', 'Argentina', 'Netherlands', 'Germany', 'Italy', 'Belgium'];

export const PLAYER_OVERRIDES: Record<string, any> = {
  Saka: { pos: 'Right Winger', num: 7, age: 24, nat: 'England', height: '1.78 m', foot: 'Left', value: '€145m', rating: '7.9', goals: 11, assists: 9 },
  Rice: { pos: 'Defensive Midfield', num: 41, age: 27, nat: 'England', height: '1.85 m', foot: 'Right', value: '€110m', rating: '7.4', goals: 3, assists: 6 },
  Colwill: { pos: 'Centre-Back', num: 6, age: 23, nat: 'England', height: '1.87 m', foot: 'Left', value: '€55m', rating: '6.9', goals: 1, assists: 1 },
  'L. James': { pos: 'Small Forward', num: 23, age: 41, nat: 'USA', height: '2.06 m', rating: '8.1' },
  'J. Tatum': { pos: 'Small Forward', num: 0, age: 28, nat: 'USA', height: '2.03 m', rating: '8.4' },
};

export const REFEREES: Record<string, any> = {
  'M. Oliver': { country: 'England', age: 41, since: 2010, level: 'FIFA International', matches: 19, yellow: 71, red: 3, pens: 6, avg: '3.7', assistants: ['S. Burt', 'S. Bennett'], fourth: 'T. Robinson', varRef: 'S. Attwell', avar: 'D. Cook' },
  'A. Taylor': { country: 'England', age: 47, since: 2010, level: 'FIFA International', matches: 21, yellow: 83, red: 5, pens: 8, avg: '3.9', assistants: ['G. Beswick', 'A. Nunn'], fourth: 'J. Brooks', varRef: 'C. Kavanagh', avar: 'N. Hopton' },
  'S. Marciniak': { country: 'Poland', age: 45, since: 2011, level: 'FIFA Elite', matches: 16, yellow: 58, red: 2, pens: 5, avg: '3.6', assistants: ['P. Sokolnicki', 'T. Listkiewicz'], fourth: 'D. Massa', varRef: 'T. Musiał', avar: 'B. Frankowski' },
};

export const VENUES: Record<string, any> = {
  'Stamford Bridge': { city: 'London, England', capacity: '40,343', opened: 1877, surface: 'Hybrid grass', pitch: '103 × 67 m', roof: 'Open', record: '82,905 (1935)', tenants: 'Chelsea FC', avg: '39,812', transport: 'Fulham Broadway · District line · 6 min walk', address: 'Fulham Road, London SW6 1HS' },
  Anfield: { city: 'Liverpool, England', capacity: '61,276', opened: 1884, surface: 'Hybrid grass', pitch: '101 × 68 m', roof: 'Open', record: '61,905 (1952)', tenants: 'Liverpool FC', avg: '60,140', transport: 'Sandhills rail + shuttle · 12 min', address: 'Anfield Road, Liverpool L4 0TH' },
  'Santiago Bernabéu': { city: 'Madrid, Spain', capacity: '83,186', opened: 1947, surface: 'Retractable hybrid', pitch: '105 × 68 m', roof: 'Retractable', record: '129,690 (1956)', tenants: 'Real Madrid', avg: '75,430', transport: 'Santiago Bernabéu · Metro L10', address: 'Av. de Concha Espina 1, Madrid' },
  'Tottenham Hotspur Stadium': { city: 'London, England', capacity: '62,850', opened: 2019, surface: 'Retractable hybrid', pitch: '105 × 68 m', roof: 'Partial', record: '62,850 (2023)', tenants: 'Tottenham Hotspur, NFL London', avg: '61,480', transport: 'White Hart Lane · 5 min walk', address: '782 High Road, London N17' },
  'Emirates Stadium': { city: 'London, England', capacity: '60,704', opened: 2006, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Open', record: '60,383 (2007)', tenants: 'Arsenal FC', avg: '60,201', transport: 'Arsenal · Piccadilly line · 4 min walk', address: 'Hornsey Road, London N7 7AJ' },
  'Etihad Stadium': { city: 'Manchester, England', capacity: '53,400', opened: 2003, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Open', record: '54,693 (2022)', tenants: 'Manchester City', avg: '52,910', transport: 'Etihad Campus · Metrolink · 5 min walk', address: 'Ashton New Road, Manchester M11' },
  'Old Trafford': { city: 'Manchester, England', capacity: '74,310', opened: 1910, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Open', record: '76,962 (1939)', tenants: 'Manchester United', avg: '73,180', transport: 'Old Trafford · Metrolink · 8 min walk', address: 'Sir Matt Busby Way, Manchester M16' },
  'Villa Park': { city: 'Birmingham, England', capacity: '42,657', opened: 1897, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Open', record: '76,588 (1946)', tenants: 'Aston Villa', avg: '41,904', transport: 'Witton rail · 6 min walk', address: 'Trinity Road, Birmingham B6' },
  'London Stadium': { city: 'London, England', capacity: '62,500', opened: 2016, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Partial', record: '62,500 (2023)', tenants: 'West Ham United', avg: '59,870', transport: 'Stratford · Central line · 12 min walk', address: 'Queen Elizabeth Olympic Park, London' },
  'Parc des Princes': { city: 'Paris, France', capacity: '47,929', opened: 1972, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Partial', record: '49,575 (1983)', tenants: 'Paris Saint-Germain', avg: '46,880', transport: 'Porte de Saint-Cloud · Metro 9', address: '24 Rue du Commandant Guilbaud, Paris' },
  'Estadi Olímpic': { city: 'Barcelona, Spain', capacity: '54,367', opened: 1927, surface: 'Grass', pitch: '105 × 68 m', roof: 'Partial', record: '65,000 (1992)', tenants: 'FC Barcelona', avg: '48,120', transport: 'Espanya · Metro L1/L3 + funicular', address: 'Passeig Olímpic 17-19, Barcelona' },
  'San Siro': { city: 'Milan, Italy', capacity: '75,923', opened: 1926, surface: 'Hybrid grass', pitch: '105 × 68 m', roof: 'Partial', record: '79,881 (1997)', tenants: 'Inter, AC Milan', avg: '72,340', transport: 'San Siro Stadio · Metro M5', address: 'Piazzale Angelo Moratti, Milan' },
  'Crypto.com Arena': { city: 'Los Angeles, USA', capacity: '19,068', opened: 1999, surface: 'Hardwood', pitch: '28 × 15 m', roof: 'Indoor', record: '20,845 (2002)', tenants: 'Lakers, Clippers, Kings', avg: '18,997', transport: 'Pico Station · Metro A/E line', address: '1111 S Figueroa St, Los Angeles' },
  'Scotiabank Arena': { city: 'Toronto, Canada', capacity: '18,800', opened: 1999, surface: 'Ice', pitch: '61 × 26 m', roof: 'Indoor', record: '19,800 (2016)', tenants: 'Maple Leafs, Raptors', avg: '18,752', transport: 'Union Station · 4 min walk', address: '40 Bay St, Toronto' },
  'Centre Court': { city: 'London, England', capacity: '14,979', opened: 1922, surface: 'Grass', pitch: '23.8 × 8.2 m', roof: 'Retractable', record: '15,000 (2019)', tenants: 'The Championships, Wimbledon', avg: '14,880', transport: 'Southfields · District line · 15 min', address: 'Church Road, London SW19' },
};

export const SYNTH: Record<string, Match> = {};

export function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) >>> 0; }
  return h;
}
export function pctPair(a: number, b: number): [number, number] {
  const t = +a + +b;
  if (!t) return [50, 50];
  return [Math.round((a / t) * 100), Math.round((b / t) * 100)];
}
