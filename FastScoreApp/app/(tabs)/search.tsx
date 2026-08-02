import { useState, useMemo } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, SectionLabel, CompMono, go } from '../../components/ui';
import { SearchIcon, ChevronRight } from '../../components/icons';
import { comp, searchAll } from '../../data/logic';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';

const POPULAR = ['pl', 'ucl', 'laliga', 'nba'];

export default function Search() {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const results = useMemo(() => (q ? searchAll().filter((x) => x.name.toLowerCase().includes(q)) : []), [q]);

  return (
    <View style={styles.root}>
      <LinearGradient colors={[t.headerA, t.headerB]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 14 }}>
        <View style={styles.searchBox}>
          <SearchIcon size={15} color="rgba(255,255,255,0.7)" strokeWidth={2} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search teams, leagues, players"
            placeholderTextColor="rgba(255,255,255,0.6)"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
        </View>
      </LinearGradient>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        {q === '' ? (
          <>
            <SectionLabel style={{ marginBottom: 8 }}>Popular searches</SectionLabel>
            <Card style={{ overflow: 'hidden' }}>
              {POPULAR.map((id, i) => {
                const c = comp(id);
                return (
                  <Pressable key={id} style={[styles.row, i === POPULAR.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go({ type: 'competition', id })}>
                    <CompMono size={28} radius={8} color={c.badge} label={c.mono} fontSize={9} />
                    <Text style={styles.name}>{c.name}</Text>
                    <ChevronRight size={12} color={t.mute} />
                  </Pressable>
                );
              })}
            </Card>
          </>
        ) : results.length > 0 ? (
          <>
            <SectionLabel style={{ marginBottom: 8 }}>Results</SectionLabel>
            <Card style={{ overflow: 'hidden' }}>
              {results.map((r, i) => (
                <Pressable key={r.type + r.id} style={[styles.row, i === results.length - 1 && { borderBottomWidth: 0 }]} onPress={() => go(r.nav)}>
                  <CompMono size={28} radius={8} color={r.color} label={r.mono} fontSize={9} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{r.name}</Text>
                    <Text style={styles.sub}>{r.sub}</Text>
                  </View>
                </Pressable>
              ))}
            </Card>
          </>
        ) : (
          <Text style={styles.empty}>No results for "{query}"</Text>
        )}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  searchBox: { backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 44 },
  input: { flex: 1, color: '#fff', fontSize: 14, fontFamily: fonts.regular, padding: 0 },
  body: { padding: 14, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: t.surface },
  name: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  sub: { fontSize: 11, color: t.mute, fontFamily: fonts.regular },
  empty: { textAlign: 'center', color: t.mute, fontSize: 13, paddingVertical: 40, fontFamily: fonts.regular },
});
