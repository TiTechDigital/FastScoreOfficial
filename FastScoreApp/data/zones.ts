// One colour scheme for every table in the app. The zone's *name* comes from
// whichever source has it — Flashscore's wording wherever Flashscore has the
// competition (data/fs.ts, withFsZones) — but its colour is chosen here, from
// what the zone means, so a Champions League place is the same blue in the
// Premier League, LaLiga and the Eredivisie, and relegation is red everywhere,
// whatever palette each feed happened to publish.

// Every zone type a clearly different hue, so two zones in one table never
// read as the same colour — the old scheme had four shades of green.
const C = {
  ucl: '#2563EB',       // Champions League, Libertadores — blue
  uclQ: '#06B6D4',      // … qualification — cyan
  uel: '#F97316',       // Europa League, Sudamericana — orange
  uelQ: '#FBBF24',      // … qualification — amber
  uecl: '#0D9488',      // Conference League — teal
  knockout: '#D946EF',  // knockout stage, title round, play-offs — magenta
  promo: '#22C55E',     // promotion, next round — green
  promoQ: '#A3E635',    // promotion play-off — lime
  releQ: '#FB7185',     // relegation play-off — rose
  rele: '#DC2626',      // relegation — red
  other: '#94A3B8',     // anything else — slate
};

const playoff = /play.?offs?\b|qualif|preliminary|\bround\b/i;

export function zoneColor(label: string | undefined, fallback: string): string {
  const l = String(label || '');
  if (!l) return fallback;
  // Flashscore names a European place as a promotion into that competition —
  // "Promotion - Champions League (League phase: )", "Promotion - Europa League
  // (Qualification: )" — so the competition is read first, wherever it sits in
  // the label. Reading "Promotion" first painted every European place green.
  if (/champions league|libertadores/i.test(l)) return playoff.test(l) ? C.uclQ : C.ucl;
  if (/europa league|europa cup|sudamericana/i.test(l)) return playoff.test(l) ? C.uelQ : C.uel;
  if (/conference league/i.test(l)) return C.uecl;
  // Through to a knockout stage rather than to another competition, as in the
  // Nations League finals ("… (League A - Play Offs: Quarter-finals)").
  if (/quarter.?final|semi.?final|knockout|final stage|championship round|title|play offs?:/i.test(l)) return C.knockout;
  // A promotion line that names a relegation play-off is the promotion play-off
  // ("Promotion - UEFA Nations League (Relegation - League A/B)").
  if (/^promot/i.test(l)) return /relegat/i.test(l) || playoff.test(l) ? C.promoQ : C.promo;
  if (/next round|advance|qualified/i.test(l)) return C.promo;
  if (/relegat/i.test(l)) return /play.?off|qualif/i.test(l) ? C.releQ : C.rele;
  if (/promot/i.test(l)) return playoff.test(l) ? C.promoQ : C.promo;
  if (/play.?off/i.test(l)) return C.knockout;
  return C.other;
}

/**
 * The colour of every zone in one table, in the order they appear: each from
 * the scheme above, except that two different zones are never given the same
 * colour — the second takes the first unused colour from the scheme. Flashscore
 * has tables with "Promotion - Liga Portugal" and "Promotion - Liga Portugal
 * (Promotion)", both promotions by name, that are different places.
 */
export function tableZoneColors(labels: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  // A clash takes the nearest colour of the same meaning first — a second
  // promotion zone goes lime, not Champions League blue.
  const near: Record<string, string[]> = {
    [C.promo]: [C.promoQ, C.uclQ], [C.promoQ]: [C.promo, C.uclQ],
    [C.rele]: [C.releQ, C.uelQ], [C.releQ]: [C.rele, C.uelQ],
    [C.ucl]: [C.uclQ], [C.uclQ]: [C.ucl], [C.uel]: [C.uelQ], [C.uelQ]: [C.uel],
    [C.uecl]: [C.knockout], [C.knockout]: [C.uecl],
  };
  const spare = [C.promoQ, C.releQ, C.uclQ, C.uelQ, C.knockout, C.uecl, C.ucl, C.uel, C.promo, C.rele];
  for (const l of labels) {
    if (!l || out.has(l)) continue;
    let c = zoneColor(l, C.other);
    if (taken.has(c)) c = (near[c] || []).find((x) => !taken.has(x)) || spare.find((x) => !taken.has(x)) || c;
    taken.add(c);
    out.set(l, c);
  }
  return out;
}

/**
 * A zone's name written the way Flashscore writes it, for the tables whose
 * legend came from another source (a league between fixtures, which Flashscore
 * cannot be asked about by date): "Conference League qualification" becomes
 * "Conference League (Qualification)", "Relegation play-off" becomes
 * "Relegation - Play Offs". A label that is already Flashscore's is untouched.
 */
function fsStyleLabel(label: string): string {
  let l = label.trim().replace(/\s+/g, ' ').replace(/^UEFA\s+(?=(Champions|Europa|Conference) League)/i, '');
  // Already in Flashscore's shape: "X (Qualification)", "X - Play Offs", "… (League A …)".
  if (/\(|\s-\s/.test(l)) return l;
  const qual = /\s+(qualification|qualifiers?|qualifying|play-?offs?|playoffs?)$/i.exec(l);
  const base = qual ? l.slice(0, qual.index) : l;
  const title = base.replace(/\b([a-z])([a-z]*)/g, (w, a, rest) => (/^(of|and|the|de|la)$/i.test(w) ? w.toLowerCase() : a.toUpperCase() + rest));
  if (!qual) return title;
  return /^(promotion|relegation)$/i.test(base) ? `${title} - Play Offs` : `${title} (Qualification)`;
}

// "Promotion - Champions League (Play Offs: 1/8-finals)" is a feed's filing
// system. What a reader calls that place is "Round of 16".
const KO: [RegExp, string][] = [
  [/1\/16-final/i, 'Knockout play-offs'], [/1\/8-final|round of 16/i, 'Round of 16'],
  [/quarter-?final/i, 'Quarter-finals'], [/semi-?final/i, 'Semi-finals'],
];
function plain(raw: string): string {
  const l = fsStyleLabel(raw);
  const m = /^(Promotion|Relegation)\s*-\s*(.+?)(?:\s*\((.*?):?\s*\))?$/i.exec(l);
  if (!m) return l.replace(/\s*\(Qualification\)$/i, ' qualifying').replace(/ - Play Offs$/i, ' play-offs');
  const [, way, comp, stage = ''] = m;
  const euro = /(champions|europa|conference) league|libertadores|sudamericana/i.test(comp);
  if (/^play.?offs?$/i.test(comp)) return `${way} play-offs`;
  const ko = KO.find(([re]) => re.test(stage))?.[1];
  if (ko) return ko;
  if (/qualif/i.test(stage) && euro) return `${comp} qualifying`;
  if (euro && (!stage || /league phase|group/i.test(stage))) return comp;
  if (/play.?off/i.test(stage) && !euro) return `${way} play-offs`;
  if (!stage && !euro) return /^promotion$/i.test(way) ? 'Promotion' : 'Relegation';
  return l;
}
/**
 * Every zone of a table by the name a reader uses for it. Where two different
 * places would come out as the same words, both keep the feed's own.
 */
export function zoneNames(labels: string[]): Map<string, string> {
  const uniq = [...new Set(labels.filter(Boolean))];
  const named = uniq.map((l) => plain(l));
  return new Map(uniq.map((l, i) => [l, named.filter((n) => n === named[i]).length > 1 ? fsStyleLabel(l) : named[i]]));
}
