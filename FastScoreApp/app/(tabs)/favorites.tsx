import { useMemo } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import TabHeader from '../../components/TabHeader';
import { Card, SectionLabel, Avatar, CompMono, go } from '../../components/ui';
import { Star, ChevronRight } from '../../components/icons';
import { useStore, useTheme } from '../../store';
import { team, comp } from '../../data/logic';
import { colors, fonts } from '../../theme';
import type { Theme } from '../../theme/theme';

export default function Favorites() {
  const { favTeamIds, favCompIds, toggleFavTeam } = useStore();
  const th = useTheme();
  const styles = useMemo(() => makeStyles(th), [th]);
  const empty = favTeamIds.length === 0 && favCompIds.length === 0;

  return (
    <View style={styles.root}>
      <TabHeader title="Favourites" />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        {empty ? <Text style={styles.empty}>Star teams and competitions to follow them here.</Text> : null}

        <View>
          <SectionLabel style={{ marginBottom: 8 }}>Teams</SectionLabel>
          <Card style={{ overflow: 'hidden' }}>
            {favTeamIds.map((id, i) => {
              const t = team(id);
              return (
                <View key={id} style={[styles.row, i === favTeamIds.length - 1 && { borderBottomWidth: 0 }]}>
                  <Avatar size={32} color={t.color} label={t.short} fontSize={10} />
                  <Text style={styles.name}>{t.name}</Text>
                  <Pressable onPress={() => toggleFavTeam(id)} hitSlop={8}>
                    <Star size={20} fill={colors.amber} />
                  </Pressable>
                </View>
              );
            })}
          </Card>
        </View>

        <View>
          <SectionLabel style={{ marginBottom: 8 }}>Competitions</SectionLabel>
          <Card style={{ overflow: 'hidden' }}>
            {favCompIds.map((id, i) => {
              const c = comp(id);
              return (
                <Pressable key={id} style={[styles.row, i === favCompIds.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'competition', id })}>
                  <CompMono size={32} radius={9} color={c.badge} label={c.mono} fontSize={10} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{c.name}</Text>
                    <Text style={styles.country}>{c.country}</Text>
                  </View>
                  <ChevronRight size={12} color={th.mute} />
                </Pressable>
              );
            })}
          </Card>
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  body: { padding: 14, paddingBottom: 24, gap: 18 },
  empty: { textAlign: 'center', color: t.mute, fontSize: 13, paddingVertical: 40, paddingHorizontal: 20, fontFamily: fonts.regular },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: t.surface },
  name: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  country: { fontSize: 10.5, color: t.mute, letterSpacing: 0.6, textTransform: 'uppercase', fontFamily: fonts.medium },
});
