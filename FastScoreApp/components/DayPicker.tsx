// The day sheet behind the date control on Home: a calendar, Monday first, with
// the days the feeds cover lit and the rest of their weeks dimmed. It used to be
// a scrolling list of weekday names, which is a web page's dropdown.

import { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import BottomSheet from './BottomSheet';
import Pressable from './Pressable';
import { useTheme } from '../store';
import { fonts } from '../theme';
import type { Theme } from '../theme/theme';

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const plus = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export default function DayPicker({ visible, span, selected, onPick, onClose }: {
  visible: boolean;
  /** Days reachable either side of today. */
  span: number;
  /** Days from today, or null when no day is showing. */
  selected: number | null;
  onPick: (offset: number) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const first = plus(today, -span), last = plus(today, span);
  const start = plus(first, -((first.getDay() + 6) % 7));
  // Whole weeks. Counted in cells, so a clock change cannot lose a day.
  const lead = (first.getDay() + 6) % 7;
  const weeks = Math.ceil((lead + span * 2 + 1) / 7);
  const title = first.getMonth() === last.getMonth()
    ? `${MONTH[first.getMonth()]} ${first.getFullYear()}`
    : `${MONTH[first.getMonth()]}${first.getFullYear() === last.getFullYear() ? '' : ` ${first.getFullYear()}`} – ${MONTH[last.getMonth()]} ${last.getFullYear()}`;

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        {selected !== 0 ? (
          <Pressable onPress={() => onPick(0)} hitSlop={12} accessibilityRole="button">
            <Text style={styles.today}>Today</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.week}>
        {[1, 2, 3, 4, 5, 6, 0].map((d) => <Text key={d} style={styles.dow}>{DAY[d].slice(0, 3)}</Text>)}
      </View>
      {Array.from({ length: weeks }, (_, w) => (
        <View key={w} style={styles.week}>
          {Array.from({ length: 7 }, (_, i) => {
            const cell = w * 7 + i;
            const off = cell - lead - span;
            const d = plus(start, cell);
            const open = Math.abs(off) <= span;
            const on = off === selected;
            return (
              <Pressable
                key={i}
                style={styles.cell}
                disabled={!open}
                onPress={() => onPick(off)}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: !open }}
                accessibilityLabel={`${DAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`}
              >
                <View style={[styles.disc, on && { backgroundColor: t.accent }]}>
                  <Text style={[styles.num, !open && { color: t.mute, opacity: 0.45 }, off === 0 && styles.now, on && { color: t.onAccent, fontFamily: fonts.bold }]}>{d.getDate()}</Text>
                </View>
                {/* Which month a "1" belongs to, where the sheet runs over two. */}
                <Text style={styles.mon}>{d.getDate() === 1 ? MONTH[d.getMonth()].slice(0, 3) : off === 0 ? 'Today' : ' '}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </BottomSheet>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { fontFamily: fonts.bold, fontSize: 18, letterSpacing: -0.3, color: t.text },
  today: { fontFamily: fonts.semibold, fontSize: 14, color: t.accent },
  week: { flexDirection: 'row' },
  dow: { flex: 1, textAlign: 'center', fontSize: 12, fontFamily: fonts.medium, color: t.mute, marginBottom: 6 },
  cell: { flex: 1, alignItems: 'center', paddingTop: 3, minHeight: 60 },
  disc: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  num: { fontSize: 17, fontFamily: fonts.rowMedium, color: t.text, fontVariant: ['tabular-nums'], includeFontPadding: false },
  now: { color: t.accent, fontFamily: fonts.rowBold },
  mon: { fontSize: 11, lineHeight: 14, fontFamily: fonts.medium, color: t.mute },
});
