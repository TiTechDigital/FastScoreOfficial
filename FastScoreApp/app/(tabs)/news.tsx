import { useMemo, useState, useRef } from 'react';
import { View, Text, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../../components/Pressable';
import { router, useScrollToTop } from 'expo-router';
import TabHeader from '../../components/TabHeader';
import { Card, Separator } from '../../components/ui';
import NewsArt from '../../components/NewsArt';
import { useNews, ago, type NewsStory } from '../../data/news';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';
import { useTabBarInset } from './_layout';

const open = (s: NewsStory) => router.push({ pathname: '/news/[id]', params: { id: s.id } });

// One of our own articles says what kind of story it is: "Transfers · 3h".
// Without the news server the stories are the outlets' own, so they say whose:
// "BBC Sport +2 · 3h".
const ours = (s: NewsStory) => !!s.body;
const metaOf = (s: NewsStory) => ours(s)
  ? `${s.category || 'News'} · ${ago(s.at)} ago`
  : `${s.sources[0]?.name || ''}${s.sources.length > 1 ? ` +${s.sources.length - 1}` : ''} · ${ago(s.at)} ago`;

function Picture({ uri, style, t }: { uri: string; style: any; t: Theme }) {
  const [dead, setDead] = useState(false);
  // Half the outlets' feeds carry no picture. Those stories are a headline and
  // nothing else: a column of grey boxes with an icon in them is a template.
  if (!uri || dead) return null;
  return <Image source={{ uri }} style={[style, { backgroundColor: t.surface }]} contentFit="cover" onError={() => setDead(true)} />;
}

function LiveTag({ styles }: { styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.live}>
      <View style={styles.liveDot} />
      <Text style={styles.liveTxt}>Live</Text>
    </View>
  );
}

export default function News() {
  const tabInset = useTabBarInset();
  // A second tap on the tab you are on goes back to the top.
  const listRef = useRef<any>(null);
  useScrollToTop(listRef);
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const { stories, loading, refresh } = useNews();
  const [pulling, setPulling] = useState(false);

  const onPull = async () => {
    setPulling(true);
    try { await refresh(); } finally { setPulling(false); }
  };

  // The big card is for a picture, so it goes to the first story near the top
  // that has one; everything else keeps its order.
  const withArt = stories.slice(0, 8).findIndex((s) => !!s.image || ours(s));
  const lead = stories[Math.max(0, withArt)];
  const rest = stories.filter((s) => s !== lead);

  return (
    <View style={styles.root}>
      <TabHeader title="News" />
      <ScrollView
        ref={listRef}
        scrollIndicatorInsets={{ bottom: tabInset }}
        contentContainerStyle={[styles.body, { paddingBottom: tabInset }]}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={t.mute} />}
      >
        {loading ? (
          // The shape of the page while the feeds come in.
          <>
            <Card style={{ overflow: 'hidden' }}>
              <View style={[styles.heroImg, { backgroundColor: t.surface }]} />
              <View style={{ padding: 14, gap: 8 }}>
                <View style={[styles.skelBar, { width: '90%', height: 16 }]} />
                <View style={[styles.skelBar, { width: '60%', height: 16 }]} />
                <View style={[styles.skelBar, { width: 90, height: 10, marginTop: 4 }]} />
              </View>
            </Card>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={styles.row}>
                <View style={{ flex: 1, gap: 8 }}>
                  <View style={[styles.skelBar, { width: '95%', height: 13 }]} />
                  <View style={[styles.skelBar, { width: '70%', height: 13 }]} />
                  <View style={[styles.skelBar, { width: 70, height: 9, marginTop: 2 }]} />
                </View>
                <View style={[styles.thumb, { backgroundColor: t.surface }]} />
              </View>
            ))}
          </>
        ) : !lead ? (
          <View style={styles.state}>
            <MaterialCommunityIcons name="newspaper-variant-outline" size={36} color={t.mute} />
            <Text style={styles.stateTitle}>No news right now</Text>
            <Text style={styles.stateSub}>Pull down to refresh.</Text>
          </View>
        ) : (
          <>
            <Pressable onPress={() => open(lead)}>
              <Card style={{ overflow: 'hidden' }}>
                {ours(lead) && !lead.image
                  ? <NewsArt teams={lead.teams} logos={lead.teamLogos} category={lead.category} height={200} />
                  : <Picture uri={lead.image} style={styles.heroImg} t={t} />}
                <View style={{ padding: 14, gap: 6 }}>
                  {lead.live ? <LiveTag styles={styles} /> : null}
                  <Text style={styles.heroTitle}>{lead.title}</Text>
                  {lead.summary ? <Text style={styles.heroSummary} numberOfLines={3}>{lead.summary}</Text> : null}
                  <Text style={styles.meta}>{metaOf(lead)}</Text>
                </View>
              </Card>
            </Pressable>

            {rest.map((s) => (
              <Pressable key={s.id} onPress={() => open(s)} style={styles.row}>
                  <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                    {s.live ? <LiveTag styles={styles} /> : null}
                    <Text style={styles.rowTitle} numberOfLines={3}>{s.title}</Text>
                    <Text style={styles.meta}>{metaOf(s)}</Text>
                  </View>
                  {ours(s) && !s.image ? (
                    <View style={styles.thumb}><NewsArt teams={s.teams} logos={s.teamLogos} category={s.category} height={72} compact /></View>
                  ) : (
                    <Picture uri={s.image} style={styles.thumb} t={t} />
                  )}
                <Separator />
              </Pressable>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  body: { padding: 14, paddingBottom: 24, gap: 4 },
  heroImg: { width: '100%', aspectRatio: 16 / 9 },
  heroTitle: { fontSize: 19, lineHeight: 24, fontFamily: fonts.bold, color: t.text },
  heroSummary: { fontSize: 14, lineHeight: 19, fontFamily: fonts.regular, color: t.sub },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 2 },
  rowTitle: { fontSize: 15, lineHeight: 19, fontFamily: fonts.semibold, color: t.text },
  thumb: { width: 96, height: 72, borderRadius: 10, overflow: 'hidden' },
  meta: { fontSize: 12, color: t.mute, fontFamily: fonts.regular },
  live: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.live },
  liveTxt: { fontSize: 11, color: t.live, fontFamily: fonts.bold },
  skelBar: { borderRadius: 4, backgroundColor: t.surface },
  state: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 32, gap: 6 },
  stateTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  stateSub: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
});
