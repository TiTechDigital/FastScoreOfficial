// Followed teams.
//
// The other half of the star on a match row (data/starred.ts). Starring a match
// says "tell me about this one"; following a team says "tell me about every one
// they play", which is what the Favourites page is for — a team is followed once
// and its fixtures are picked up on their own from then on (data/followwatch.ts).
//
// Teams are keyed by their normalised name rather than by any provider's id: the
// Home list is four feeds unioned and none of their id spaces line up, but the
// club name is the one thing all four publish and data/day.ts already has the
// normaliser the merge itself pairs fixtures with.
//
// Kept outside React for the same reason the stars are: the watcher runs off a
// timer with no component around it, and a follow has to survive the screen
// being closed.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { normTeam } from './bzz';
import { countryKey } from './geo';
import { CCODE } from './fmb';
import type { Tier } from './tier';

const KEY = 'fs.follows';

export type FollowedTeam = {
  /** The club name as the feed spells it — what gets shown. */
  name: string;
  /** Crest URL, when the feed row that added it carried one. */
  crest?: string;
  /**
   * The country of the competition the club was followed from. This is what
   * keeps two clubs apart when the normaliser cannot: "FC Barcelona" and
   * "Barcelona SC" both normalise to "barcelona", and following the Spanish
   * club was putting the Ecuadorian one's league fixtures on the Favourites
   * page. Empty for a follow made before this existed, which matches any
   * country exactly as it used to.
   */
  country?: string;
  /**
   * Which squad of the club this is (data/tier.ts). The men's and the women's
   * Barcelona are two clubs sharing a name and a country, and several feeds
   * spell both of them "Barcelona" — the competition is what tells them apart —
   * so without this, following one followed the other's fixtures too.
   *
   * Absent on a follow made before this existed, which can only have been a
   * men's first team, and is read back as one.
   */
  tier?: Tier;
  at: number;
};

// normalised name → entry.
const teams = new Map<string, FollowedTeam>();
const listeners = new Set<() => void>();
let loaded = false;

const emit = () => { for (const fn of listeners) fn(); };

let saveTimer: any = null;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify([...teams])).catch(() => {});
  }, 400);
};

/**
 * A legacy, unqualified follow ("Barcelona", matches any country) that sits
 * beside a qualified one for the same name and squad ("Barcelona", Spain) is
 * not a second club — it is the same follow twice, and the unqualified half
 * keeps matching a same-named club from anywhere else (Barcelona SC of
 * Ecuador) even though the real one has already been followed properly.
 * toggleFollow retires the legacy half the moment a qualified follow is
 * added, but that only covers new follows — one already sitting in storage
 * from before that existed needs sweeping too, and re-checking it only at
 * hydrate is not enough on its own: a Fast Refresh during development can
 * leave an older copy of this module's state in memory with the sweep never
 * having run against what is now on screen. So this runs it fresh every time
 * the followed list is actually read, not only once at cold start — cheap,
 * since the list is a handful of clubs, and it converges immediately (the
 * second call finds nothing left to prune).
 *
 * `notify` is off by default: followedTeams() below calls this during a
 * component's render (React's useState lazy initializer runs there), and
 * emit() synchronously drives other components' setState — safe from an
 * effect or an event handler, not safe from inside another component's
 * render. The caller of followedTeams() always gets the corrected list
 * straight back regardless, so skipping the notification there only means an
 * already-open second screen catches up on its own next re-render rather
 * than this instant, which is not worth the risk. hydrateFollows runs from an
 * effect, where notifying is safe and actually needed.
 */
function pruneRedundant(notify = false): void {
  let pruned = false;
  for (const v of [...teams.values()]) {
    if (v.country) continue;
    const unqKey = followKey(v.name, undefined, v.tier);
    const hasQualifiedSibling = [...teams.values()].some(
      (o) => !!o.country && followKey(o.name, undefined, o.tier) === unqKey,
    );
    if (hasQualifiedSibling && teams.delete(unqKey)) pruned = true;
  }
  if (pruned) {
    save();
    if (notify) emit();
  }
}

/** Read the stored follows back. Called once, from data/warm.ts. */
export async function hydrateFollows(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return;
    const rows: [string, FollowedTeam][] = JSON.parse(raw);
    // Unlike a starred match, a follow never expires — a club is still the same
    // club next season.
    //
    // Follows stored before the country qualifier existed are keyed on the name
    // alone. They are re-keyed on read rather than dropped: an unqualified
    // follow keeps its old behaviour (it matches the club in any country), and
    // re-following it from the Favourites page qualifies it.
    // Rewritten on the way in, not merely re-keyed: a follow saved with a country
    // code keeps that code in the value, and the watcher pairs fixtures using the
    // value rather than the key.
    for (const [k, v] of rows) {
      if (!k || !v?.name) continue;
      const fixed = { ...v, country: followCountry(v.country) || undefined };
      teams.set(followKey(fixed.name, fixed.country, fixed.tier), fixed);
    }
    pruneRedundant(true);
    emit();
  } catch {}
}

/**
 * A club, as this app identifies one: the normalised name and the country it was
 * followed from. The name alone is not unique — see FollowedTeam.country.
 */
/**
 * The country a follow is filed under, spelled the way the feeds spell it.
 *
 * A club page reads its country straight from FotMob, which writes a three-letter
 * code — so following Barcelona from its own page stored "ESP", and data/geo.ts
 * has never heard of "ESP". Its rule is to be permissive about a country it does
 * not recognise rather than hide a followed club's fixtures, so "ESP" matched
 * every country there is, and the Ecuadorian Barcelona's fixtures came with it.
 */
export const followCountry = (country?: string): string => {
  const raw = String(country ?? '').trim();
  return raw.length === 3 ? (CCODE[raw.toUpperCase()] || raw) : raw;
};

export const followKey = (name: string, country?: string, tier?: Tier) => {
  const n = normTeam(String(name ?? ''));
  return n ? `${n}|${countryKey(followCountry(country))}|${tier || 'senior'}` : '';
};

export const isFollowed = (name: string, country?: string, tier?: Tier): boolean => {
  const k = followKey(name, country, tier);
  return !!k && teams.has(k);
};

export const followedTeams = (): FollowedTeam[] => {
  // Read by every render of the Favourites list and every 10s tick of the
  // watcher (data/followwatch.ts) — pruning here, not only at hydrate, is
  // what stops a leftover unqualified follow from being drawn as a row or
  // matched against the feed no matter how it got left behind.
  pruneRedundant();
  return [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
};

export const followKeys = (): Set<string> => new Set(teams.keys());
export const followCount = () => teams.size;

/** Follow or unfollow. Returns the state it ended up in. */
export function toggleFollow(name: string, crest?: string, country?: string, tier?: Tier): boolean {
  const k = followKey(name, country, tier);
  if (!k) return false;
  if (teams.delete(k)) { save(); emit(); return false; }
  teams.set(k, { name: String(name), crest, country: followCountry(country) || undefined, tier: tier || 'senior', at: Date.now() });
  // Following a club with its country known makes any legacy, unqualified
  // follow of the same name and squad redundant — and worse than redundant,
  // since the unqualified one matches any country and would keep pulling in a
  // same-named club from elsewhere (see hydrateFollows for the fuller story).
  // Dropped here so re-following the real club from search, not just from its
  // own page, is enough to retire the old ambiguous entry.
  const fc = followCountry(country);
  if (fc) {
    const legacyKey = followKey(name, undefined, tier);
    if (legacyKey && legacyKey !== k) teams.delete(legacyKey);
  }
  save();
  emit();
  return true;
}

/**
 * Promote a legacy, unqualified follow — one saved before the country and
 * squad qualifiers existed, which matches any club sharing its name — to a
 * qualified one, now that a real page has told us both. A no-op unless
 * exactly that situation exists: no qualified follow yet, but an unqualified
 * one for the same name and squad. Called from a club's own page, so opening
 * FC Barcelona is what turns an old, ambiguous "barcelona" follow into one
 * that can no longer pick up Barcelona SC's fixtures too — no unfollow/refollow
 * dance required.
 */
export function upgradeFollow(name: string, crest: string | undefined, country: string | undefined, tier?: Tier): void {
  const t = tier || 'senior';
  const qualifiedKey = followKey(name, country, t);
  if (!qualifiedKey || teams.has(qualifiedKey)) return;
  const legacyKey = followKey(name, undefined, t);
  if (!legacyKey || legacyKey === qualifiedKey) return;
  const legacy = teams.get(legacyKey);
  if (!legacy) return;
  teams.delete(legacyKey);
  teams.set(qualifiedKey, { ...legacy, crest: crest || legacy.crest, country: followCountry(country) || undefined, tier: t });
  save();
  emit();
}

export function subscribeFollows(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Re-renders when this team's follow state changes. */
export function useFollow(name: string | undefined, country?: string, tier?: Tier): boolean {
  const [on, setOn] = useState(() => (name ? isFollowed(name, country, tier) : false));
  useEffect(() => {
    if (!name) return;
    setOn(isFollowed(name, country, tier));
    return subscribeFollows(() => setOn(isFollowed(name, country, tier)));
  }, [name, country, tier]);
  return on;
}

/** Re-renders when anything is followed or unfollowed. */
export function useFollowedTeams(): FollowedTeam[] {
  const [list, setList] = useState<FollowedTeam[]>(followedTeams);
  useEffect(() => subscribeFollows(() => setList(followedTeams())), []);
  return list;
}
