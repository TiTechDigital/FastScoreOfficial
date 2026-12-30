// The ground on a match page: a photo, its name and city, capacity and the year
// it opened, and a way into the stadium page. Looked up in the background once
// the match has drawn (data/venue.ts); a ground nothing is known about beyond
// its name gets no card and no link — a page that would only repeat the name
// is not worth opening.

import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import { Card, SectionLabel, go } from './ui';
import { loadVenue, cachedVenue, venueHasInfo, type VenueView } from '../data/venue';
import { teamIdForName, grouped } from '../data/team';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

/** The ground of this match, once something real is known about it. */
export function useVenue(name: string, homeTeam: string, homeTeamId = ''): { venue: VenueView | null; teamId: string } {
  const [state, setState] = useState<{ venue: VenueView | null; teamId: string }>(() => {
    const v = name ? cachedVenue(name, homeTeamId) || null : null;
    return { venue: venueHasInfo(v) ? v : null, teamId: homeTeamId };
  });
  useEffect(() => {
    if (!name) return;
    let on = true;
    void (async () => {
      const tid = /^\d+$/.test(homeTeamId) ? homeTeamId : homeTeam ? await teamIdForName(homeTeam).catch(() => '') : '';
      const v = await loadVenue(name, tid).catch(() => null);
      if (on) setState({ venue: venueHasInfo(v) ? v : null, teamId: tid });
    })();
    return () => { on = false; };
  }, [name, homeTeam, homeTeamId]);
  return state;
}

export const venueNav = (name: string, teamId: string) => ({ type: 'venue' as const, name, teamId });

/**
 * The Match info rows that are still news once the Stadium card is drawn under
 * them: the ground's name and capacity move onto the card rather than being
 * said twice on one page. A fact the card does not hold keeps its row.
 */
export const withoutGround = <R extends { label: string }>(rows: R[], venue: VenueView | null): R[] =>
  venue ? rows.filter((r) => r.label !== 'Stadium' && !(r.label === 'Capacity' && venue.capacity)) : rows;

export default function VenueCard({ venue, teamId, name }: { venue: VenueView; teamId: string; name: string }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const facts = [
    venue.capacity ? `Capacity ${grouped(venue.capacity)}` : '',
    venue.opened ? `Opened ${venue.opened}` : '',
  ].filter(Boolean).join('  ·  ');
  return (
    <Card style={styles.card}>
      <Pressable onPress={() => go(venueNav(name, teamId))} accessibilityRole="button" accessibilityLabel={`Open ${venue.name}`}>
        <SectionLabel style={{ marginBottom: 10, marginHorizontal: 16 }}>Stadium</SectionLabel>
        {venue.photo ? (
          <Image source={{ uri: venue.photo }} style={styles.photo} contentFit="cover" transition={200} cachePolicy="memory-disk" />
        ) : null}
        <View style={styles.row}>
          <View style={styles.icon}><MaterialCommunityIcons name="stadium-variant" size={24} color={t.sub} /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{venue.name}</Text>
            <Text style={styles.sub} numberOfLines={1}>{[venue.city, facts].filter(Boolean).join('  ·  ')}</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={20} color={t.mute} />
        </View>
      </Pressable>
    </Card>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  card: { paddingTop: 14, paddingBottom: 4, overflow: 'hidden' },
  photo: { height: 150, marginHorizontal: 16, borderRadius: 10, backgroundColor: t.surface },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  icon: { width: 24, alignItems: 'center' },
  name: { color: t.text, fontSize: 15, fontFamily: fonts.semibold },
  sub: { color: t.mute, fontSize: 12, fontFamily: fonts.regular, marginTop: 2 },
});
