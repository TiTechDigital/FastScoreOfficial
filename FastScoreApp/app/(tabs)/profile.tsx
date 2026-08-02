import { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Card, Avatar } from '../../components/ui';
import { StarMenu, BellIcon, GlobeIcon, ThemeIcon, HelpIcon, ChevronRight } from '../../components/icons';
import { useStore, useTheme } from '../../store';
import { team } from '../../data/logic';
import { fonts } from '../../theme';
import type { Theme } from '../../theme/theme';

export default function Profile() {
  const insets = useSafeAreaInsets();
  const { email, favTeamIds, favCompIds, themeMode, themeTeamId, setThemeMode, setThemeTeamId, reset } = useStore();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [pickerOpen, setPickerOpen] = useState(false);

  const emailName = email ? email.split('@')[0] : 'Guest';
  const displayName = emailName.charAt(0).toUpperCase() + emailName.slice(1);
  const initial = displayName.charAt(0).toUpperCase();
  const themeTeamName = themeTeamId ? team(themeTeamId).name : 'Default blue';

  const menu = [
    { key: 'fav', label: 'My favourites', detail: String(favTeamIds.length + favCompIds.length), icon: <StarMenu size={15} color={t.accent} />, onPress: () => router.push('/favorites') },
    { key: 'notif', label: 'Notifications', detail: 'On', icon: <BellIcon size={15} color={t.accent} />, onPress: () => {} },
    { key: 'appearance', label: 'Appearance', detail: themeMode === 'dark' ? 'Dark' : 'Light', icon: <ThemeIcon size={15} color={t.accent} />, onPress: () => setThemeMode(themeMode === 'dark' ? 'light' : 'dark') },
    { key: 'teamtheme', label: 'Team theme', detail: themeTeamName, icon: <View style={[styles.swatch, { backgroundColor: t.accent }]} />, onPress: () => setPickerOpen(true) },
    { key: 'lang', label: 'Language', detail: 'English', icon: <GlobeIcon size={15} color={t.accent} />, onPress: () => {} },
    { key: 'help', label: 'Help & support', detail: '', icon: <HelpIcon size={15} color={t.accent} />, onPress: () => {} },
  ];

  return (
    <View style={styles.root}>
      <LinearGradient colors={[t.headerA, t.headerB]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 22, alignItems: 'center', gap: 8 }}>
        <View style={styles.avatar}><Text style={styles.avatarTxt}>{initial}</Text></View>
        <Text style={styles.name}>{displayName}</Text>
        <Text style={styles.email}>{email || 'guest@fastscore.app'}</Text>
      </LinearGradient>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        <Card style={{ overflow: 'hidden' }}>
          {menu.map((m, i) => (
            <Pressable key={m.key} style={[styles.row, i === menu.length - 1 && { borderBottomWidth: 0 }]} onPress={m.onPress}>
              <View style={styles.iconBox}>{m.icon}</View>
              <Text style={styles.label}>{m.label}</Text>
              {m.detail ? <Text style={styles.detail}>{m.detail}</Text> : null}
              <ChevronRight size={12} color={t.mute} />
            </Pressable>
          ))}
        </Card>
        <Pressable style={styles.signOut} onPress={() => { reset(); router.replace('/welcome'); }}>
          <Text style={styles.signOutTxt}>Sign Out</Text>
        </Pressable>
      </ScrollView>

      <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setPickerOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Team theme</Text>
            <Text style={styles.sheetSub}>Accent colours adapt to your club.</Text>
            <Option label="Default blue" color={t.accent} swatch="#1450C4" active={!themeTeamId} onPress={() => { setThemeTeamId(null); setPickerOpen(false); }} t={t} />
            {favTeamIds.map((id) => {
              const tm = team(id);
              return <Option key={id} label={tm.name} color={t.accent} swatch={tm.color} active={themeTeamId === id} onPress={() => { setThemeTeamId(id); setPickerOpen(false); }} t={t} />;
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function Option({ label, swatch, active, onPress, t }: { label: string; color: string; swatch: string; active: boolean; onPress: () => void; t: Theme }) {
  return (
    <Pressable style={[styles0.optRow, { borderColor: t.cardBorder }]} onPress={onPress}>
      <View style={[styles0.optSwatch, { backgroundColor: swatch }]} />
      <Text style={[styles0.optLabel, { color: t.text }]}>{label}</Text>
      {active ? <View style={[styles0.optDot, { backgroundColor: t.accent }]} /> : null}
    </Pressable>
  );
}

const styles0 = StyleSheet.create({
  optRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1 },
  optSwatch: { width: 22, height: 22, borderRadius: 11 },
  optLabel: { flex: 1, fontSize: 14, fontFamily: fonts.semibold },
  optDot: { width: 10, height: 10, borderRadius: 5 },
});

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  avatar: { width: 66, height: 66, borderRadius: 33, backgroundColor: t.accent2, alignItems: 'center', justifyContent: 'center' },
  avatarTxt: { color: '#fff', fontFamily: fonts.condBold, fontSize: 26 },
  name: { color: '#fff', fontSize: 16, fontFamily: fonts.semibold },
  email: { color: 'rgba(255,255,255,0.55)', fontSize: 12, fontFamily: fonts.regular },
  body: { padding: 14, paddingBottom: 24, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderBottomWidth: 1, borderBottomColor: t.surface },
  iconBox: { width: 30, height: 30, borderRadius: 9, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 16, height: 16, borderRadius: 8 },
  label: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  detail: { fontSize: 12, color: t.mute, marginRight: 4, fontFamily: fonts.regular },
  signOut: { height: 50, borderRadius: 14, backgroundColor: t.dark ? 'rgba(224,72,62,0.15)' : '#FBEAEA', alignItems: 'center', justifyContent: 'center' },
  signOutTxt: { color: t.red, fontSize: 14, fontFamily: fonts.semibold },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: t.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 34 },
  sheetTitle: { fontFamily: fonts.condBold, fontSize: 22, color: t.text, textTransform: 'uppercase', letterSpacing: 0.4 },
  sheetSub: { fontSize: 13, color: t.mute, marginTop: 2, marginBottom: 8, fontFamily: fonts.regular },
});
