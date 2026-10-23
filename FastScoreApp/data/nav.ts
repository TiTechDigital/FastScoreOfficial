import type { Href } from 'expo-router';

export type Nav =
  | { type: 'match'; id: string }
  | { type: 'team'; id: string }
  | { type: 'competition'; id: string }
  // `full` is the provider's unabbreviated name where it has one. The display
  // name is often "B. Saka", which no player directory can search on — see
  // data/player.ts.
  // `pid` is the listing provider's own player id, prefixed with which
  // provider it belongs to (`fmb:961995`, `espn:291609`). It is the difference
  // between knowing who the player is and guessing from their name.
  // `photo`, `country` and `flag` are what the lineup already knew about this
  // player. They are carried so the profile screen has real content to show even
  // when no external directory recognises the name — which is most of the
  // Flashscore-only tiers, and most of this app's fixtures.
  // `rating`, `goals` and `assists` are this player's line from the match being
  // looked at. They travel because for the lower divisions no directory has a
  // profile at all, and the match itself is then the only real thing to show.
  // `league` is what says which squad of a club this is: ESPN names the WSL side
  // "Brighton & Hove Albion", the same as the men's team, so the club name alone
  // cannot tell them apart and the competition can (rowTier in data/tier.ts).
  | { type: 'player'; name: string; teamId: string; num?: number | null; pos?: string | null; full?: string; pid?: string; photo?: string; country?: string; flag?: string; rating?: string; goals?: number; assists?: number; league?: string }
  | { type: 'referee'; name: string; matchId?: string; home?: string; away?: string; at?: number }
  | { type: 'venue'; name: string; teamId?: string }
  | { type: 'coach'; id: string; name: string }
  | { type: 'none' };

export function toHref(nav: Nav): Href {
  switch (nav.type) {
    case 'match':
      return `/match/${encodeURIComponent(nav.id)}` as Href;
    case 'team':
      return `/team/${encodeURIComponent(nav.id)}` as Href;
    case 'competition':
      return `/competition/${encodeURIComponent(nav.id)}` as Href;
    case 'player':
      return {
        pathname: '/player',
        params: {
          name: nav.name,
          teamId: nav.teamId,
          num: nav.num != null ? String(nav.num) : '',
          pos: nav.pos || '',
          full: nav.full || '',
          pid: nav.pid || '',
          photo: nav.photo || '',
          country: nav.country || '',
          flag: nav.flag || '',
          rating: nav.rating || '',
          goals: nav.goals != null ? String(nav.goals) : '',
          assists: nav.assists != null ? String(nav.assists) : '',
        },
      } as Href;
    case 'referee':
      return { pathname: '/referee', params: { name: nav.name, matchId: nav.matchId || '', home: nav.home || '', away: nav.away || '', at: nav.at ? String(nav.at) : '' } } as Href;
    case 'venue':
      return { pathname: '/venue', params: { name: nav.name, teamId: nav.teamId || '' } } as Href;
    case 'coach':
      return { pathname: '/coach', params: { id: nav.id, name: nav.name } } as Href;
    default:
      return '/home' as Href;
  }
}
