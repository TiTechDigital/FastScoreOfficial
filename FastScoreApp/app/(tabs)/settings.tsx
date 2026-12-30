import { useEffect, useMemo, useState, useRef, type ReactNode } from 'react';
import { Alert, Linking, View, Text, ScrollView, Switch, StyleSheet, AppState, useWindowDimensions } from 'react-native';
import Pressable from '../../components/Pressable';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { toggle as hapticToggle } from '../../data/haptics';
import BottomSheet from '../../components/BottomSheet';
import { router, useLocalSearchParams, useScrollToTop } from 'expo-router';
import { Card, Separator } from '../../components/ui';
import TabHeader from '../../components/TabHeader';
import { StarMenu, BellIcon, GlobeIcon, ThemeIcon, ChevronRight, AlertIcon } from '../../components/icons';
import { useStore, useTheme } from '../../store';
import { CONTACT_EMAIL, PRIVACY_URL } from '../../data/config';
import { reviewUrl } from '../../data/store';
import { startTour } from '../../data/tour';
import { ALERT_LABELS, setAlert, useAlertPrefs } from '../../data/alertprefs';
import { useFollowedTeams } from '../../data/follows';
import {
  canAskForPermission, permissionState, refreshPermission, requestPermission, subscribePermission,
  type PermissionState,
} from '../../data/notify';
import { fonts } from '../../theme';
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

type Row = {
  key: string; label: string; icon: ReactNode; detail?: string;
  onPress?: () => void;
  toggle?: { on: boolean; set: (on: boolean) => void };
};

export default function Settings() {
  const tabInset = useTabBarInset();
  // A second tap on the tab you are on goes back to the top.
  const listRef = useRef<any>(null);
  useScrollToTop(listRef);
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

  // The store page to rate the app on; '' until a store lists it (data/store.ts).
  const [review, setReview] = useState('');
  useEffect(() => { let on = true; void reviewUrl().then((u) => { if (on) setReview(u); }); return () => { on = false; }; }, []);
  const version = Constants.expoConfig?.version || '1.0.0';

  const write = () => {
    const subject = encodeURIComponent(`FastScore ${version}`);
    // A phone with no mail account cannot open the link, so the address is said.
    void Linking.openURL(`mailto:${CONTACT_EMAIL}?subject=${subject}`).catch(() => Alert.alert('Contact us', CONTACT_EMAIL));
  };
  // The tour points at Home's own controls, so Home has to be up first.
  const tour = () => { router.navigate('/home'); setTimeout(startTour, 450); };

  const menu: Row[] = [
    { key: 'fav', label: 'My favourites', detail: String(followed.length), icon: <StarMenu size={21} color={t.sub} />, onPress: () => router.push('/favorites') },
    // The count of alert types switched on — or plainly "Off" when the phone
    // itself is blocking them, since then none of the switches do anything.
    { key: 'notif', label: 'Notifications', detail: allowed ? `${alertsOn} of ${ALERT_LABELS.length}` : 'Off', icon: <BellIcon size={21} color={t.sub} strokeWidth={1.8} />, onPress: () => setAlertsOpen(true) },
    // A switch that shows its state, not a row that flips the theme blind.
    { key: 'appearance', label: 'Dark mode', detail: '', icon: <ThemeIcon size={21} color={t.sub} />, toggle: { on: themeMode === 'dark', set: (on: boolean) => setThemeMode(on ? 'dark' : 'light') } },
  ];
  const glyph = (name: any) => <MaterialCommunityIcons name={name} size={21} color={t.sub} />;
  const help: Row[] = [
    { key: 'tour', label: 'App tour', icon: glyph('compass-outline'), onPress: tour },
    { key: 'contact', label: 'Contact us', icon: glyph('email-outline'), onPress: write },
    ...(review ? [{ key: 'rate', label: 'Rate FastScore', icon: glyph('star-outline'), onPress: () => void Linking.openURL(review).catch(() => {}) }] : []),
    { key: 'privacy', label: 'Privacy policy', icon: glyph('shield-check-outline'), onPress: () => void WebBrowser.openBrowserAsync(PRIVACY_URL).catch(() => {}) },
  ];

  // An off switch's track has to show on a white card, where the inset grey it
  // used was nearly the card itself.
  const track = { true: t.accent, false: t.dark ? '#3A4556' : '#B9C3D1' };

  const group = (rows: Row[]) => (
    <Card style={{ overflow: 'hidden' }}>
      {rows.map((m, i) => (
        <Pressable key={m.key} style={styles.row} onPress={m.onPress} disabled={!m.onPress} accessibilityRole={m.onPress ? 'button' : undefined}>
          <View style={styles.icon}>{m.icon}</View>
          <Text style={styles.label}>{m.label}</Text>
          {m.detail ? <Text style={styles.detail} numberOfLines={1}>{m.detail}</Text> : null}
          {m.toggle ? (
            <Switch
              value={m.toggle.on}
              onValueChange={(on) => { hapticToggle(on); m.toggle!.set(on); }}
              trackColor={track}
              ios_backgroundColor={track.false}
              thumbColor="#fff"
              accessibilityLabel={m.label}
            />
          ) : m.onPress ? <ChevronRight size={12} color={t.mute} /> : null}
          {i < rows.length - 1 ? <Separator inset={50} /> : null}
        </Pressable>
      ))}
    </Card>
  );

  // Full time is marked in near-black, which disappears on the dark sheet.
  const tint = (c: string) => (c === '#0B1626' && t.dark ? '#EEF2F8' : c);

  return (
    <View style={styles.root}>
      <TabHeader title="Settings" />

      <ScrollView ref={listRef} scrollIndicatorInsets={{ bottom: tabInset }} contentContainerStyle={[styles.body, { paddingBottom: tabInset }]}>
        {group(menu)}
        {group(help)}

        <Text style={styles.footer}>{`FastScore · Version ${version}`}</Text>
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

            <ScrollView style={{ flexShrink: 1 }}>
              {ALERT_LABELS.map((a) => (
                <View key={a.kind} style={[styles.alertRow, { borderColor: t.divider }, !allowed && { opacity: 0.5 }]}>
                  <View style={styles.icon}>
                    <AlertIcon kind={a.kind} size={21} color={a.kind === 'red' || a.kind === 'yellow' ? tint(a.color) : t.sub} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.alertLabel}>{a.label}</Text>
                    <Text style={styles.alertHint}>{a.hint}</Text>
                  </View>
                  <Switch
                    value={!!alerts[a.kind]}
                    onValueChange={(on) => setAlert(a.kind, on)}
                    trackColor={track}
                    ios_backgroundColor={track.false}
                    thumbColor="#fff"
                    accessibilityLabel={a.label}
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
  footer: { textAlign: 'center', color: t.mute, fontSize: 12, fontFamily: fonts.medium, marginTop: 6 },
  body: { padding: 14, paddingBottom: 24, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, minHeight: 52 },
  icon: { width: 24, alignItems: 'center' },
  label: { flex: 1, fontSize: 15, fontFamily: fonts.medium, color: t.text },
  detail: { fontSize: 14, color: t.mute, marginRight: 4, fontFamily: fonts.regular, maxWidth: 140 },
  sheetTitle: { fontFamily: fonts.bold, fontSize: 18, color: t.text, letterSpacing: -0.3 },
  sheetSub: { fontSize: 13, color: t.mute, marginTop: 2, marginBottom: 10, fontFamily: fonts.regular },
  blocked: { borderRadius: 12, padding: 14, marginBottom: 6, backgroundColor: t.surface },
  blockedTitle: { fontSize: 14, fontFamily: fonts.semibold, color: t.text },
  blockedSub: { fontSize: 13, fontFamily: fonts.regular, color: t.sub, marginTop: 2 },
  allowBtn: { marginTop: 12, height: 44, borderRadius: 10, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' },
  allowTxt: { color: t.onAccent, fontSize: 14, fontFamily: fonts.semibold },
  alertRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth },
  alertLabel: { fontSize: 15, fontFamily: fonts.medium, color: t.text },
  alertHint: { fontSize: 12, fontFamily: fonts.regular, color: t.mute, marginTop: 1 },
});
