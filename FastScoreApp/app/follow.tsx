import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Button from '../components/Button';
import { Avatar } from '../components/ui';
import { Star } from '../components/icons';
import { useStore } from '../store';
import { team } from '../data/logic';
import { colors, fonts } from '../theme';

const FOLLOW_IDS = ['ars', 'mci', 'lfc', 'che', 'tot', 'mun'];

export default function Follow() {
  const { followSel, toggleFollowSel, setThemeTeamId } = useStore();
  // First team picked at onboarding becomes the app's accent theme.
  const finish = () => {
    if (followSel.length) setThemeTeamId(followSel[0]);
    router.replace('/home');
  };
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.progress}>
        <View style={styles.progressFill} />
      </View>
      <Text style={styles.title}>Follow your teams</Text>
      <Text style={styles.subtitle}>Pick a few teams — we'll pin them to your Favourites tab.</Text>
      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
        {FOLLOW_IDS.map((id) => {
          const t = team(id);
          const active = followSel.includes(id);
          return (
            <Pressable key={id} style={styles.row} onPress={() => toggleFollowSel(id)}>
              <Avatar size={36} color={t.color} label={t.short} fontSize={11} />
              <Text style={styles.name}>{t.name}</Text>
              {active ? <Star size={22} fill={colors.amber} /> : <Star size={22} color="#C7D0DD" />}
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={styles.actions}>
        <Button label="Skip" variant="soft" style={styles.skip} onPress={() => router.replace('/home')} />
        <Button label="Continue" style={styles.cont} onPress={finish} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.white, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 20 },
  progress: { height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 22, overflow: 'hidden' },
  progressFill: { width: '70%', height: '100%', backgroundColor: colors.blue },
  title: { fontFamily: fonts.condBold, fontSize: 30, textTransform: 'uppercase', letterSpacing: 0.4, color: colors.ink, marginBottom: 4 },
  subtitle: { fontSize: 14, color: colors.slate, marginBottom: 16, fontFamily: fonts.regular },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: '#F0F3F8' },
  name: { flex: 1, fontSize: 15, fontFamily: fonts.semibold, color: colors.ink },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  skip: { flex: 1, height: 50, backgroundColor: colors.surface },
  cont: { flex: 1, height: 50 },
});
