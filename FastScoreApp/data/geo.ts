// Where a club plays, as the feeds report it.
//
// This exists for one reason: a club's name is not its identity. The follow list
// is keyed on the normalised name (data/follows.ts) and the normaliser strips
// club-type words on purpose — it is what pairs "Vålerenga" with "Vålerenga IF"
// across four feeds that each spell the same club differently. The cost is that
// "FC Barcelona" and "Barcelona SC" both come out as "barcelona", so following
// the Spanish club was pulling in the Ecuadorian one's fixtures.
//
// The section a fixture sits in names its country, so that is the discriminator.
// The complication is that a continental competition names a *continent* instead
// — ESPN files the Champions League under "Europe" and the Libertadores under
// "South America" (data/espnLeagues.ts) — and those matches belong to the club
// just as much as its league ones do. So a country is compared to a continent by
// looking the country up, rather than by string equality.

/** Lowercased, accent-free, punctuation-free. Country names, not club names. */
export const countryKey = (s: string): string =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// What the feeds put in a section's country field for a competition that is not
// one nation's. "World" and "International" cover national-team football and the
// club world cup; they are deliberately permissive.
const CONTINENTS = new Set([
  'europe', 'south america', 'north america', 'africa', 'asia', 'oceania',
  'world', 'international', 'uefa', 'conmebol', 'concacaf', 'caf', 'afc', 'ofc', 'fifa',
]);

// Confederation aliases, so a section filed under the governing body rather than
// the continent still compares.
const AS_CONTINENT: Record<string, string> = {
  uefa: 'europe',
  conmebol: 'south america',
  concacaf: 'north america',
  caf: 'africa',
  afc: 'asia',
  ofc: 'oceania',
  fifa: 'world',
  international: 'world',
};

// Country → continent. Every nation whose clubs appear in a continental
// competition needs an entry, which in practice is every FIFA member; the ones
// that are missing simply fall through to "unknown", which matches permissively
// rather than hiding a fixture.
const BY_CONTINENT: Record<string, string> = {};
const put = (continent: string, names: string) => {
  for (const n of names.split(',')) BY_CONTINENT[countryKey(n)] = continent;
};

put('europe', 'albania,andorra,armenia,austria,azerbaijan,belarus,belgium,bosnia and herzegovina,bosnia herzegovina,bulgaria,croatia,cyprus,czechia,czech republic,denmark,england,estonia,faroe islands,finland,france,georgia,germany,gibraltar,greece,hungary,iceland,ireland,republic of ireland,israel,italy,kazakhstan,kosovo,latvia,liechtenstein,lithuania,luxembourg,malta,moldova,monaco,montenegro,netherlands,north macedonia,macedonia,northern ireland,norway,poland,portugal,romania,russia,san marino,scotland,serbia,slovakia,slovenia,spain,sweden,switzerland,turkey,turkiye,ukraine,wales');
put('south america', 'argentina,bolivia,brazil,chile,colombia,ecuador,paraguay,peru,uruguay,venezuela');
put('north america', 'anguilla,antigua and barbuda,aruba,bahamas,barbados,belize,bermuda,canada,cayman islands,costa rica,cuba,curacao,dominica,dominican republic,el salvador,grenada,guatemala,guyana,haiti,honduras,jamaica,mexico,montserrat,nicaragua,panama,puerto rico,saint kitts and nevis,saint lucia,suriname,trinidad and tobago,united states,usa,usa canada,virgin islands');
put('africa', 'algeria,angola,benin,botswana,burkina faso,burundi,cameroon,cape verde,central african republic,chad,comoros,congo,congo dr,dr congo,djibouti,egypt,equatorial guinea,eritrea,eswatini,ethiopia,gabon,gambia,ghana,guinea,guinea bissau,ivory coast,cote divoire,kenya,lesotho,liberia,libya,madagascar,malawi,mali,mauritania,mauritius,morocco,mozambique,namibia,niger,nigeria,rwanda,sao tome and principe,senegal,seychelles,sierra leone,somalia,south africa,south sudan,sudan,tanzania,togo,tunisia,uganda,zambia,zimbabwe');
put('asia', 'afghanistan,australia,bahrain,bangladesh,bhutan,brunei,cambodia,china,chinese taipei,taiwan,east timor,timor leste,guam,hong kong,india,indonesia,iran,iraq,japan,jordan,north korea,south korea,korea republic,kuwait,kyrgyzstan,laos,lebanon,macau,malaysia,maldives,mongolia,myanmar,nepal,oman,pakistan,palestine,philippines,qatar,saudi arabia,ksa,singapore,sri lanka,syria,tajikistan,thailand,turkmenistan,united arab emirates,uae,uzbekistan,vietnam,yemen');
put('oceania', 'american samoa,cook islands,fiji,new caledonia,new zealand,papua new guinea,samoa,solomon islands,tahiti,tonga,vanuatu');

/** Is this the country of a competition that spans more than one nation? */
export const isContinent = (key: string): boolean => CONTINENTS.has(key);

/** The continent a country plays its continental football in, if known. */
export const continentOf = (key: string): string =>
  AS_CONTINENT[key] || (isContinent(key) ? key : BY_CONTINENT[key] || '');

/**
 * Could these two competition countries belong to the same club?
 *
 * Permissive wherever it is not sure: an unknown country on either side, or a
 * country this file has never heard of, matches — a followed club losing its
 * fixtures is a worse failure than a namesake's fixture appearing. What it does
 * rule out is the case this file was written for: two nations that are plainly
 * not each other.
 */
export function sameFootballPlace(a: string, b: string): boolean {
  const x = countryKey(a), y = countryKey(b);
  if (!x || !y || x === y) return true;
  const cx = continentOf(x), cy = continentOf(y);
  // A continental competition against a nation: the nation has to be on that
  // continent. "World" and the club world cup match anyone.
  if (isContinent(x) || isContinent(y)) {
    if (cx === 'world' || cy === 'world') return true;
    return !cx || !cy || cx === cy;
  }
  // Two nations, both known and different: different clubs.
  return !cx || !cy ? true : false;
}
