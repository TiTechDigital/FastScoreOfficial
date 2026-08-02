import type { Href } from 'expo-router';

export type Nav =
  | { type: 'match'; id: string }
  | { type: 'team'; id: string }
  | { type: 'competition'; id: string }
  | { type: 'player'; name: string; teamId: string; num?: number | null; pos?: string | null }
  | { type: 'referee'; name: string }
  | { type: 'venue'; name: string }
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
        },
      } as Href;
    case 'referee':
      return { pathname: '/referee', params: { name: nav.name } } as Href;
    case 'venue':
      return { pathname: '/venue', params: { name: nav.name } } as Href;
    default:
      return '/home' as Href;
  }
}
