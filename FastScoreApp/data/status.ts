// How a finished match is labelled on screen. The sources each have their own
// word for how it ended — "PEN", "Pen", "AP", "AET", "a.e.t." — and the rows used
// to print whichever one won the merge in the time column, so a finished list
// read FT, PEN, Pen, AET at random. Every finished match now reads "FT", the way
// Sofascore and Flashscore print it, and the way it ended goes underneath in
// small type: PEN for a shootout, AET for extra time.

export type FinalLabel = { main: string; sub: '' | 'PEN' | 'AET' };

const PEN = /^(pen|pens|penalties|ap|a\.p\.|after pen\.?|pso)$/i;
const AET = /^(aet|a\.e\.t\.?|after et|ext|et)$/i;

export function finalLabel(label: string | number | null | undefined): FinalLabel {
  const s = String(label ?? '').trim();
  if (PEN.test(s) || /^pen\b/i.test(s)) return { main: 'FT', sub: 'PEN' };
  if (AET.test(s)) return { main: 'FT', sub: 'AET' };
  return { main: s, sub: '' };
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A kick-off as the match screen's info card prints it: "Fri 18 Sep 2026 · 19:00".
 * Every source used to hand the phone's own toLocaleString() through, which on
 * Android reads "18/09/2026, 19:00:00" — seconds and all.
 */
export function kickoffText(d: Date): string {
  if (!isFinite(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} · ${hh}:${mm}`;
}

/** "Sat 10 Oct" — the same on every phone, whatever its locale. */
export function shortDate(d: Date): string {
  if (!isFinite(d.getTime())) return '';
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
}

/** "19:00" — 24-hour, as the match rows print it. */
export function clockText(d: Date): string {
  if (!isFinite(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "Oct 2024" */
export function monthYear(d: Date): string {
  if (!isFinite(d.getTime())) return '';
  return `${MON[d.getMonth()]} ${d.getFullYear()}`;
}

/** "Today", "Tomorrow", "Yesterday", else "Sat 10 Oct". */
export function dayWord(d: Date): string {
  if (!isFinite(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86_400_000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : shortDate(d);
}
