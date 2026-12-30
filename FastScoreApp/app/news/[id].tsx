// One news story.
//
// FastScore's own article (written by the news server, news-worker/) is read
// here in full: the category and the teams' crests at the top, the headline,
// the standfirst and the body. Nothing links out.
//
// Without the news server the stories are the outlets' own headlines, so the
// screen shows their summary and lists the outlets, each opening its article.

import { useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from '../../components/Pressable';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { BackButton } from '../../components/detail';
import { Card, go } from '../../components/ui';
import NewsArt from '../../components/NewsArt';
import { ChevronRight } from '../../components/icons';
import { storyById, ago } from '../../data/news';
import { fonts } from '../../theme';
import { useTheme } from '../../store';
import type { Theme } from '../../theme/theme';
import { shortDate, clockText } from '../../data/status';

const read = (url: string) => { void WebBrowser.openBrowserAsync(url).catch(() => {}); };

export default function Story() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const s = storyById(String(id));
  const [dead, setDead] = useState(false);

  if (!s) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + 6, paddingHorizontal: 14 }]}>
        <View style={styles.backPlain}><BackButton backed /></View>
        <View style={styles.missingBox}>
          <MaterialCommunityIcons name="newspaper-remove" size={36} color={t.mute} />
          <Text style={styles.missingTitle}>Story unavailable</Text>
          <Text style={styles.missing}>This story is no longer available.</Text>
        </View>
      </View>
    );
  }

  const when = new Date(s.at);
  const paragraphs = (s.body || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  return (
    <View style={styles.root}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 30 }}>
        {s.body && !s.image ? (
          <NewsArt teams={s.teams} logos={s.teamLogos} category={s.category} height={insets.top + 220} />
        ) : s.image && !dead ? (
          <Image source={{ uri: s.image }} style={styles.hero} contentFit="cover" onError={() => setDead(true)} />
        ) : (
          <View style={{ height: insets.top + 54 }} />
        )}

        <View style={styles.content}>
          <Text style={styles.meta}>
            {[s.body ? s.category : '', Date.now() - s.at < 86_400_000 ? `${ago(s.at)} ago` : `${shortDate(when)} · ${clockText(when)}`].filter(Boolean).join(' · ')}
          </Text>
          <Text style={styles.title}>{s.title}</Text>

          {s.body ? (
            <>
              {s.summary ? <Text style={styles.standfirst}>{s.summary}</Text> : null}
              {paragraphs.map((p, i) => <Text key={i} style={styles.para}>{p}</Text>)}
              {s.matchId ? (
                <Pressable style={styles.matchBtn} onPress={() => go({ type: 'match', id: s.matchId! } as any)}>
                  <Text style={styles.matchBtnTxt}>{s.category === 'Preview' ? 'Go to the match' : 'Match stats & lineups'}</Text>
                  <ChevronRight size={12} color={t.onAccent} />
                </Pressable>
              ) : null}
            </>
          ) : (
            <>
              {s.summary ? <Text style={styles.para}>{s.summary}</Text> : null}
              <Text style={styles.section}>
                {s.sources.length > 1 ? `Reported by ${s.sources.length} outlets` : 'Read the full story'}
              </Text>
              <Card style={{ overflow: 'hidden' }}>
                {s.sources.map((src, i) => (
                  <Pressable
                    key={src.url}
                    onPress={() => read(src.url)}
                    style={[styles.src, i < s.sources.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider }]}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <Text style={styles.srcName}>{src.name}</Text>
                      <Text style={styles.srcTitle} numberOfLines={2}>{src.title}</Text>
                    </View>
                    <ChevronRight size={12} color={t.mute} />
                  </Pressable>
                ))}
              </Card>
            </>
          )}
        </View>
      </ScrollView>

      <View style={[styles.backAbs, { top: insets.top + 6 }]}><BackButton backed /></View>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  hero: { width: '100%', aspectRatio: 16 / 10 },
  backAbs: { position: 'absolute', left: 14 },
  backPlain: { marginBottom: 20 },
  content: { padding: 16, gap: 12 },
  meta: { fontSize: 12, color: t.mute, fontFamily: fonts.regular },
  title: { fontSize: 24, lineHeight: 30, color: t.text, fontFamily: fonts.bold },
  matchBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 12, backgroundColor: t.accent, marginTop: 8 },
  matchBtnTxt: { color: t.onAccent, fontSize: 15, fontFamily: fonts.semibold },
  standfirst: { fontSize: 17, lineHeight: 25, color: t.text, fontFamily: fonts.semibold },
  para: { fontSize: 16, lineHeight: 24, color: t.sub, fontFamily: fonts.regular },
  section: { fontSize: 14, letterSpacing: -0.1, color: t.text, fontFamily: fonts.bold, marginTop: 10 },
  src: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  srcName: { fontSize: 14, color: t.accent, fontFamily: fonts.bold },
  srcTitle: { fontSize: 13, lineHeight: 18, color: t.text, fontFamily: fonts.regular },
  missingBox: { alignItems: 'center', paddingVertical: 56, gap: 6 },
  missingTitle: { color: t.text, fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  missing: { color: t.mute, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
});
