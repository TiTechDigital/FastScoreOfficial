// Which squad of a club a feed row is actually about.
//
// The four feeds list a club's women's side, its reserves and its youth teams as
// separate clubs, spelled as the first team's name with a marker on the end —
// "Barcelona W", "Barcelona B", "Barcelona U19". They are separate clubs to the
// matcher too, and correctly so: data/bzz.ts's normaliser keeps the marker, so
// none of them merge into the first team and following one does not follow
// another.
//
// What they are not is separate *answers*. Typing "Barcelona" was returning six
// rows for one club, five of which nobody meant, and the first team was not
// reliably the top one. So the marker is read here and the search hides the
// squads that were not asked for — asked for being the query naming one, which
// is the only way anyone reaches a women's or a youth side on purpose.
//
// Precision over recall throughout: a real first team wrongly classed as a
// reserve side disappears from the search, which is far worse than a stray B
// team surviving in the list. Every pattern below is anchored on a marker that
// is a marker and nothing else — "juniors" and "jr" are deliberately absent,
// because Boca Juniors is a first team.

export type Tier = 'senior' | 'women' | 'youth' | 'reserve';

// The tail markers, matched on the raw name — the normaliser strips the
// punctuation and casing these depend on.
// The full words can appear anywhere in a name. The abbreviations cannot be
// allowed to: "W Connection" is a first team in Trinidad, and "Fem" opens no
// club name that is not a women's side's, but a leading bare "W" opens several.
const WOMEN_WORD = /(^|[\s(\[.\-])(women|womens|woman|femeni|femenil|femenino|femenina|feminino|feminina|feminin|feminine|feminile|femminile|femminil|frauen|damen|dames|ladies|kvinner|kvinnor|kvinde|naiset|kobiety|kobiet|zenske|zeny|noi|donne|mulheres)([\s)\]._\-'’]|$)/i;
const WOMEN_ABBR = /[\s(\[.\-](w|wom|fem|nais)([\s)\]._\-'’]|$)/i;

// "U19", "U-21", "Sub-20", and the words that mean the same thing. The number is
// bounded: a bare "U" is a word in several languages and "U23" is not.
const YOUTH = /(^|[\s(\[.\-])(u-?(1[0-9]|2[0-3])|sub-?(1[0-9]|2[0-3])|youth|academy|akademija|primavera|jugend|juveniles|juvenil|juniores|prim(?:era)?\s*nacional\s*juvenil)([\s)\]._\-]|$)/i;

// A reserve side is named by a suffix and only by a suffix, so this is anchored
// to the end of the name: "Bayern Munich II", "Barcelona B", "Jong Ajax". A "B"
// or a "II" anywhere else is part of a name ("B 93", "Inter II Milano" does not
// exist, "1. FC Köln" does).
const RESERVE_TAIL = /[\s.\-]((ii+|b|2|c)|res|res\.|reserve|reserves|reserv|amateure|amatoren|atletico\s*b)$/i;
const RESERVE_HEAD = /^jong\s/i;

/**
 * Which squad this name belongs to. Order matters: a women's youth side ("Real
 * Madrid W U19") is reported as women, because that is the side of it someone
 * searching would have named.
 */
export function teamTier(name: string): Tier {
  const s = String(name ?? '').trim();
  if (!s) return 'senior';
  if (WOMEN_WORD.test(s) || WOMEN_ABBR.test(s)) return 'women';
  if (YOUTH.test(s)) return 'youth';
  if (RESERVE_HEAD.test(s) || RESERVE_TAIL.test(s)) return 'reserve';
  return 'senior';
}

export const isSenior = (name: string): boolean => teamTier(name) === 'senior';

/**
 * The name as a women's-team row actually shows it — "Barcelona W" rather
 * than a bare "Barcelona" that only reads as the women's side because of a
 * tag sitting next to it. The tag stays (it is what a screen reader gets and
 * what still works if the row is ever shown without it), but the visible name
 * carries the marker too, because a list is skimmed by its names first.
 *
 * A name the source already marked itself — a feed that spells the club
 * "Barcelona W" or "Barcelona (W)" on its own — is left alone rather than
 * doubled into "Barcelona W W".
 */
export function displayTeamName(name: string, tier: Tier): string {
  const s = String(name ?? '').trim();
  if (!s || tier !== 'women') return s;
  return WOMEN_WORD.test(s) || WOMEN_ABBR.test(s) ? s : `${s} W`;
}

/**
 * The tag a row shows when a non-first-team is on screen, so it is not mistaken
 * for one. Takes the tier rather than deriving it, because the club's own name
 * is often not what says which squad it is — the competition is (see rowTier) —
 * and a row tagged off the name alone would leave "Barcelona" of Liga F looking
 * like the men's side. The name is still read, for the exact age group.
 */
export function tierLabel(tier: Tier, name = ''): string {
  switch (tier) {
    case 'women': return 'Women';
    case 'youth': {
      const m = String(name).match(/u-?(1[0-9]|2[0-3])|sub-?(1[0-9]|2[0-3])/i);
      return m ? m[0].toUpperCase().replace('-', '') : 'Youth';
    }
    case 'reserve': return 'Reserves';
    default: return '';
  }
}

/**
 * The squad a competition is for.
 *
 * Reserve markers are deliberately not read off a league name: "Ligue 2" and
 * "Liga 2" are senior second tiers, and a trailing number means something else
 * entirely on a competition than it does on a club.
 */
// A competition named with a bare "F" on the end is a women's one — "Liga F",
// "Serie A F". Only ever tested against a competition: a club whose name ends in
// F is just a club.
const LEAGUE_WOMEN_F = /\sf$/i;

export function leagueTier(name: string): Tier {
  const s = String(name ?? '').trim();
  if (!s) return 'senior';
  if (WOMEN_WORD.test(s) || WOMEN_ABBR.test(s) || LEAGUE_WOMEN_F.test(s)) return 'women';
  if (YOUTH.test(s)) return 'youth';
  return 'senior';
}

/**
 * The squad a fixture is actually between — the thing a follow has to be keyed
 * on, because the men's and the women's Barcelona are two clubs that share a
 * name and a city and nothing else.
 *
 * The club name decides it when the feed marks it ("Barcelona W"). When the feed
 * does not — and several list the women's side as plain "Barcelona", leaving the
 * competition to say so — the competition decides it. Without the second half,
 * following the men's Barcelona put every "Liga F" fixture on the Favourites
 * page, because on the name alone the two are the same club.
 */
export function rowTier(teamName: string, leagueName?: string): Tier {
  const own = teamTier(teamName);
  return own !== 'senior' ? own : leagueTier(leagueName ?? '');
}

/**
 * A typed query split into the club being looked for and the squad of it.
 *
 * "barcelona w" is not the name of anything: it is "barcelona", filtered to the
 * women's side. Reading the marker as part of the name is what made women's
 * teams unfindable — the feeds that spell the club plain "Barcelona" and leave
 * the competition to say "Liga F" match "barcelona" and nothing longer, so the
 * one query anyone would type found nothing at all.
 */
export function parseTeamQuery(q: string): { name: string; tier: Tier } {
  const s = String(q ?? '').trim();
  if (!s) return { name: '', tier: 'senior' };
  const strip = (re: RegExp, tier: Tier) => {
    const m = s.match(re);
    if (!m) return null;
    // The separator that opened the match is kept, so "barcelona w" loses the
    // "w" and not the space that would rejoin two words.
    const cut = (s.slice(0, m.index!) + ' ' + s.slice(m.index! + m[0].length)).replace(/\s+/g, ' ').trim();
    return { name: cut, tier };
  };
  return strip(WOMEN_WORD, 'women')
    || strip(WOMEN_ABBR, 'women')
    || strip(YOUTH, 'youth')
    || strip(RESERVE_TAIL, 'reserve')
    || { name: s, tier: 'senior' };
}
