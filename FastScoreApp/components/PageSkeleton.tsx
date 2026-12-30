// The shape of a detail page while it loads, and what it says if it does not.
//
// Every detail screen used to open on a lone spinner in the middle of a blank
// screen — the most "web page" moment in the app. This draws the page's own
// outline instead: the header in its colours with the back button live, the
// crests (two for a match, one for a competition or club), a strip where the
// tabs go and rows where the list goes. If the load fails it says so plainly,
// with a way to try again.

import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BackButton } from './detail';
import Pressable from './Pressable';
import SkeletonRows from './SkeletonRows';
import { useTheme } from '../store';
import { fonts } from '../theme';

export default function PageSkeleton({ variant = 'title', failed, failedTitle = 'Unable to load this page', empty, name, onRetry }: {
  variant?: 'match' | 'title';
  failed?: boolean;
  failedTitle?: string;
  /** Nothing to show rather than a failed fetch: no connection icon, no retry. */
  empty?: { icon: string; sub: string };
  /** What the page is about, when the link that opened it already said. */
  name?: string;
  onRetry?: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const ghost = 'rgba(255,255,255,0.14)';
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ paddingTop: insets.top + 4, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: t.header }}>
        <BackButton />
        {name ? (
          <Text style={styles.name} numberOfLines={2}>{name}</Text>
        ) : failed ? null : variant === 'match' ? (
          <View style={styles.matchRow}>
            <View style={styles.side}><View style={[styles.crest, { backgroundColor: ghost }]} /><View style={[styles.bar, { width: 80, backgroundColor: ghost }]} /></View>
            <View style={[styles.bar, { width: 70, height: 34, borderRadius: 8, backgroundColor: ghost }]} />
            <View style={styles.side}><View style={[styles.crest, { backgroundColor: ghost }]} /><View style={[styles.bar, { width: 80, backgroundColor: ghost }]} /></View>
          </View>
        ) : (
          <View style={styles.titleRow}>
            <View style={[styles.crest, { width: 54, height: 54, borderRadius: 14, backgroundColor: ghost }]} />
            <View style={{ gap: 8 }}>
              <View style={[styles.bar, { width: 160, height: 16, backgroundColor: ghost }]} />
              <View style={[styles.bar, { width: 90, height: 11, backgroundColor: ghost }]} />
            </View>
          </View>
        )}
      </View>
      {/* Grey blocks promise that something is on its way, so a page that has
          given up does not draw them. */}
      {failed ? null : <View style={[styles.tabs, { backgroundColor: t.card, borderBottomColor: t.cardBorder }]}>
        {[64, 58, 72, 52].map((w, i) => <View key={i} style={[styles.bar, { width: w, height: 11, backgroundColor: t.surface }]} />)}
      </View>}
      {failed ? (
        <View style={styles.state}>
          <MaterialCommunityIcons name={(empty?.icon || 'cloud-off-outline') as any} size={36} color={t.mute} />
          <Text style={[styles.title, { color: t.text }]}>{failedTitle}</Text>
          <Text style={[styles.sub, { color: t.mute }]}>{empty ? empty.sub : 'The data source isn\'t answering right now.'}</Text>
          {onRetry && !empty ? (
            <Pressable onPress={onRetry} style={[styles.retry, { backgroundColor: t.accent }]}>
              <Text style={[styles.retryTxt, { color: t.onAccent }]}>Try again</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <View style={{ padding: 14 }}><SkeletonRows count={7} /></View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  name: { color: '#fff', fontSize: 22, lineHeight: 27, letterSpacing: -0.3, fontFamily: fonts.bold, marginTop: 12 },
  matchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 18, paddingHorizontal: 6 },
  side: { alignItems: 'center', gap: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 16 },
  crest: { width: 58, height: 58, borderRadius: 29 },
  bar: { height: 12, borderRadius: 6 },
  tabs: { flexDirection: 'row', gap: 22, paddingHorizontal: 16, paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  state: { alignItems: 'center', paddingVertical: 56, paddingHorizontal: 32, gap: 6 },
  title: { fontSize: 16, fontFamily: fonts.semibold, marginTop: 8 },
  sub: { fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
  retry: { marginTop: 14, paddingHorizontal: 22, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  retryTxt: { fontSize: 14, fontFamily: fonts.semibold },
});
