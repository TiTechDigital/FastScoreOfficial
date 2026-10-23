import { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Switch, StyleSheet, AppState, useWindowDimensions } from 'react-native';
import Pressable from '../../components/Pressable';
import Constants from 'expo-constants';
import { toggle as hapticToggle } from '../../data/haptics';
import BottomSheet from '../../components/BottomSheet';
import { router, useLocalSearchParams } from 'expo-router';
import { Card } from '../../components/ui';
import TabHeader from '../../components/TabHeader';
import { StarMenu, BellIcon, GlobeIcon, ThemeIcon, ChevronRight, AlertIcon } from '../../components/icons';
import { useStore, useTheme } from '../../store';
import { ALERT_LABELS, setAlert, useAlertPrefs } from '../../data/alertprefs';
import { useFollowedTeams } from '../../data/follows';
import {
  canAskForPermission, permissionState, refreshPermission, requestPermission, subscribePermission,
  type PermissionState,
} from '../../data/notify';
import { fonts } from '../../theme';
import { rgba } from '../../theme/theme';
import type { Theme } from '../../theme/theme';
import { useTabBarInset } from './_layout';

/**
 * Whether the phone lets FastScore post alerts. Re-read whenever the app comes
 * back to the foreground — the switch lives in the phone's own settings, and
 * someone sent there to turn it on comes back expecting the screen to know.
 */
function usePermission(): PermissionState {
  const [state, setState] = useState<PermissionState>(permissionState);
  useEffect(() => {
    const off = subscribePermission(() => setState(permissionState()));
    void refreshPermission().then(setState);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void refreshPermission().then(setState); });
    return () => { off(); sub.remove(); };
  }, []);
  return state;
}

export default function Settings() {
  const tabInset = useTabBarInset();
  const { height } = useWindowDimensions();
  const { themeMode, setThemeMode } = useStore();
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  // Opened straight on the notification sheet from the bell on Home.
  const { open } = useLocalSearchParams<{ open?: string }>();
  useEffect(() => { if (open === 'notifications') { setAlertsOpen(true); router.setParams({ open: undefined }); } }, [open]);
  const alerts = useAlertPrefs();
  const alertsOn = ALERT_LABELS.filter((a) => alerts[a.kind]).length;
  const followed = useFollowedTeams();
  const permission = usePermission();
  const allowed = permission === 'granted';

  const menu = [
    { key: 'fav', label: 'My favourites', detail: String(followed.length), icon: <StarMenu size={15} color={t.accent} />, onPress: () => router.push('/favorites') },
    // The count of alert types switched on — or plainly "Off" when the phone
    // itself is blocking them, since then none of the switches do anything.
    { key: 'notif', label: 'Notifications', detail: allowed ? `${alertsOn} of ${ALERT_LABELS.length}` : 'Off', icon: <BellIcon size={15} color={t.accent} />, onPress: () => setAlertsOpen(true) },
    // A switch that shows its state, not a row that flips the theme blind.
    { key: 'appearance', label: 'Dark mode', detail: '', icon: <ThemeIcon size={15} color={t.accent} />, onPress: undefined, toggle: { on: themeMode === 'dark', set: (on: boolean) => setThemeMode(on ? 'dark' : 'light') } },
  ];

  // Full time is marked in near-black, which disappears on the dark sheet.
  const tint = (c: string) => (c === '#0B1626' && t.dark ? '#EEF2F8' : c);

  return (
    <View style={styles.root}>
      <TabHeader title="Settings" />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.body, { paddingBottom: tabInset }]}>
        <Card style={{ overflow: 'hidden' }}>
          {menu.map((m, i) => (
            <Pressable key={m.key} style={[styles.row, i === menu.length - 1 && { borderBottomWidth: 0 }]} onPress={m.onPress}>
              <View style={styles.iconBox}>{m.icon}</View>
              <Text style={styles.label}>{m.label}</Text>
              {m.detail ? <Text style={styles.detail} numberOfLines={1}>{m.detail}</Text> : null}
              {(m as any).toggle ? (
                <Switch
                  value={(m as any).toggle.on}
                  onValueChange={(on) => { hapticToggle(on); (m as any).toggle.set(on); }}
                  trackColor={{ true: t.accent, false: t.surface }}
                  thumbColor="#fff"
                />
              ) : m.onPress ? <ChevronRight size={12} color={t.mute} /> : null}
            </Pressable>
          ))}
        </Card>

        <Text style={styles.footer}>{`FastScore · Version ${Constants.expoConfig?.version || '1.0.0'}`}</Text>
      </ScrollView>

      <BottomSheet visible={alertsOpen} onClose={() => setAlertsOpen(false)}>
            <Text style={styles.sheetTitle}>Notifications</Text>
            {/* Said plainly, because it is the thing people get wrong about this
                app: nothing is sent for a match nobody asked about. */}
            <Text style={styles.sheetSub}>
              Sent only for matches you have starred, and for the teams you follow.
            </Text>

            {allowed ? null : (
              <View style={styles.blocked}>
                <Text style={styles.blockedTitle}>Notifications are off</Text>
                <Text style={styles.blockedSub}>
                  {canAskForPermission()
                    ? 'Allow notifications to get kick-off, goal and full-time alerts.'
                    : 'Turn on notifications for FastScore in your phone settings.'}
                </Text>
                <Pressable style={styles.allowBtn} onPress={() => void requestPermission()}>
                  <Text style={styles.allowTxt}>{canAskForPermission() ? 'Allow notifications' : 'Open settings'}</Text>
                </Pressable>
              </View>
            )}

            <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
              {ALERT_LABELS.map((a) => (
                <View key={a.kind} style={[styles.alertRow, { borderColor: t.cardBorder }, !allowed && { opacity: 0.5 }]}>
                  <View style={[styles.alertIcon, { backgroundColor: rgba(tint(a.color), 0.14) }]}>
                    <AlertIcon kind={a.kind} size={16} color={tint(a.color)} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.alertLabel}>{a.label}</Text>
                    <Text style={styles.alertHint}>{a.hint}</Text>
                  </View>
                  <Switch
                    value={!!alerts[a.kind]}
                    onValueChange={(on) => setAlert(a.kind, on)}
                    trackColor={{ true: t.accent, false: t.surface }}
                    thumbColor="#fff"
                  />
                </View>
              ))}
            </ScrollView>
      </BottomSheet>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: t.bg },
  footer: { textAlign: 'center', color: t.mute, fontSize: 12, fontFamily: fonts.medium, letterSpacing: 0.5, marginTop: 6 },
  body: { padding: 14, paddingBottom: 24, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.surface },
  iconBox: { width: 30, height: 30, borderRadius: 9, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  detail: { fontSize: 12, color: t.mute, marginRight: 4, fontFamily: fonts.regular, maxWidth: 140 },
  sheetTitle: { fontFamily: fonts.bold, fontSize: 18, color: t.text, letterSpacing: -0.3 },
  sheetSub: { fontSize: 13, color: t.mute, marginTop: 2, marginBottom: 10, fontFamily: fonts.regular },
  blocked: { borderRadius: 12, padding: 12, marginBottom: 6, backgroundColor: t.dark ? 'rgba(224,72,62,0.12)' : '#FBEAEA' },
  blockedTitle: { fontSize: 14, fontFamily: fonts.semibold, color: t.red },
  blockedSub: { fontSize: 13, fontFamily: fonts.regular, color: t.sub, marginTop: 2 },
  allowBtn: { marginTop: 10, height: 38, borderRadius: 10, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' },
  allowTxt: { color: t.onAccent, fontSize: 14, fontFamily: fonts.semibold },
  alertRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth },
  alertIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  alertLabel: { fontSize: 15, fontFamily: fonts.semibold, color: t.text },
  alertHint: { fontSize: 12, fontFamily: fonts.regular, color: t.mute, marginTop: 1 },
});
