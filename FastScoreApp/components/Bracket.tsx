// The knockout rounds, one round at a time.
//
// A drawn tree was tried twice and thrown away twice. Folded in half it fitted
// the width, and it fitted it by shrinking every club to a three-letter code in
// a 46pt box — a diagram of the draw rather than something anyone can read. On a
// phone the useful unit is the round: who is left, who they play, who went
// through. So this is a stepper — ‹ Round of 16 › across the top, that round's
// ties beneath it at full width, and a chevron on each tie that walks forward to
// the round it feeds. Which is how Flashscore does it, for the same reason.
//
// Nothing scrolls sideways and no name is abbreviated.

import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Pressable from './Pressable';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import TeamLogo from './TeamLogo';
import { go } from './ui';
import { fmbTeamLogo } from '../data/fmb';
import type { Nav } from '../data/nav';
import { teamNavForId } from '../data/team';
import type { BracketRound, BracketTie } from '../data/league';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

export default function Bracket({ rounds, focus }: { rounds: BracketRound[]; focus?: number }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);

  // Opens on the round being played — the earliest one still holding an
  // undecided tie — or on the final once the competition is over, which is what
  // someone opening a finished season came for.
  const opening = useMemo(() => {
    // `focus` is the round a caller cares about — the match screen opens the
    // bracket on the round its own fixture was played in.
    if (focus != null && focus >= 0 && focus < rounds.length) return focus;
    const live = rounds.findIndex((r) => r.ties.some((tie) => !tie.winnerId));
    return live >= 0 ? live : Math.max(0, rounds.length - 1);
  }, [rounds, focus]);
  const [at, setAt] = useState(opening);
  useEffect(() => { setAt(opening); }, [opening]);

  if (!rounds.length) return null;
  const index = Math.min(at, rounds.length - 1);
  const round = rounds[index];
  const canBack = index > 0;
  const canNext = index < rounds.length - 1;

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.stepper}>
        <Pressable onPress={() => canBack && setAt(index - 1)} disabled={!canBack} hitSlop={8} style={styles.arrow}>
          <MaterialCommunityIcons name="chevron-left" size={22} color={canBack ? t.text : t.surface} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.stage} numberOfLines={1}>{round.stage}</Text>
          <Text style={styles.count}>{`${round.ties.length} ${round.ties.length === 1 ? 'tie' : 'ties'}`}</Text>
        </View>
        <Pressable onPress={() => canNext && setAt(index + 1)} disabled={!canNext} hitSlop={8} style={styles.arrow}>
          <MaterialCommunityIcons name="chevron-right" size={22} color={canNext ? t.text : t.surface} />
        </Pressable>
      </View>

      {/* Every round as a dot: where this one sits in the run is part of reading
          it, and it is a way back to any of them in one tap. */}
      {rounds.length > 1 ? (
        <View style={styles.dots}>
          {rounds.map((r, i) => (
            <Pressable key={`${r.stage}-${i}`} onPress={() => setAt(i)} hitSlop={6}>
              <View style={[styles.dot, i === index && { backgroundColor: t.text, opacity: 1 }]} />
            </Pressable>
          ))}
        </View>
      ) : null}

      <View>
        {round.ties.map((tie, i) => (
          <Tie
            key={`${tie.home}-${tie.away}-${i}`}
            tie={tie}
            onForward={canNext ? () => setAt(index + 1) : undefined}
            final={!canNext && round.ties.length === 1}
            first={i === 0}
          />
        ))}
      </View>
    </View>
  );
}

function Tie({ tie, onForward, final, first }: { tie: BracketTie; onForward?: () => void; final: boolean; first: boolean }) {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  const decided = !!tie.winnerId;

  const side = (name: string, id: string, score: string, logo?: string, nav?: Nav) => {
    const through = decided && tie.winnerId === id;
    // A Flashscore-built bracket names its clubs by Flashscore's id, so the
    // crest and the club link ride on the tie instead.
    const fmbId = /^\d+$/.test(id) ? id : '';
    return (
      <View style={styles.side}>
        {/* The crest opens the club. Everything else on the row belongs to the
            match, which is what a tap on a fixture should give you — the first
            version opened a team page wherever you pressed. */}
        <Pressable onPress={() => (nav ? go(nav) : fmbId && go(teamNavForId(fmbId)))} disabled={!nav && !fmbId} hitSlop={6}>
          <TeamLogo
            source={fmbId ? { uri: fmbTeamLogo(fmbId) } : logo ? { uri: logo } : undefined}
            name={name}
            color={t.accent}
            label={name.slice(0, 3).toUpperCase()}
            size={22}
            fontSize={8}
          />
        </Pressable>
        <Text style={[styles.name, through && styles.through, decided && !through && styles.out]} numberOfLines={1}>
          {name}
        </Text>
        {through && final ? <MaterialCommunityIcons name="trophy" size={15} color={t.amber} /> : null}
        {through && !final ? <MaterialCommunityIcons name="menu-right" size={16} color={t.green} /> : null}
        {/* No score yet means no score: a column of dashes said nothing the date
            under the names does not. */}
        {score ? <Text style={[styles.score, decided && !through && styles.out]}>{score}</Text> : null}
      </View>
    );
  };

  return (
    <View style={[styles.tie, !first && styles.divided]}>
      <Pressable
        style={{ flex: 1, gap: 6 }}
        // The decisive leg — the second, where a tie has two.
        onPress={() => tie.legs.length && go(tie.legs[tie.legs.length - 1].nav)}
        disabled={!tie.legs.length}
      >
        {side(tie.home, tie.homeId, tie.homeScore, tie.homeLogo, tie.homeNav)}
        {side(tie.away, tie.awayId, tie.awayScore, tie.awayLogo, tie.awayNav)}
        {/* Both legs named, because an aggregate hides how it was reached. */}
        {tie.legs.length > 1 ? (
          <View style={styles.legs}>
            {tie.legs.map((leg, i) => (
              <Pressable key={leg.id} onPress={() => go(leg.nav)} hitSlop={4}>
                <Text style={styles.legTxt}>{[`Leg ${i + 1}`, leg.score.replace(/\s*-\s*/, '–'), leg.date].filter(Boolean).join(' · ')}</Text>
              </Pressable>
            ))}
            {tie.note ? <Text style={styles.legTxt}>{tie.note}</Text> : null}
          </View>
        ) : tie.legs[0]?.date ? (
          <Text style={styles.legTxt}>{[tie.legs[0].date, tie.note].filter(Boolean).join(' · ')}</Text>
        ) : null}
      </Pressable>

      {onForward ? (
        <Pressable onPress={onForward} hitSlop={8} style={styles.forward} accessibilityRole="button" accessibilityLabel="Next round">
          <MaterialCommunityIcons name="chevron-right" size={20} color={t.mute} />
        </Pressable>
      ) : null}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  arrow: { width: 30, alignItems: 'center' },
  stage: { textAlign: 'center', fontSize: 15, fontFamily: fonts.semibold, color: t.text },
  count: { textAlign: 'center', fontSize: 11, fontFamily: fonts.regular, color: t.mute, marginTop: 1 },
  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.mute, opacity: 0.4 },
  tie: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
  side: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  name: { flex: 1, fontSize: 14, fontFamily: fonts.medium, color: t.text },
  through: { fontFamily: fonts.bold },
  out: { color: t.mute },
  score: {
    fontFamily: fonts.rowBold,
    fontSize: 16,
    color: t.text,
    fontVariant: ['tabular-nums'],
    minWidth: 14,
    textAlign: 'right',
  },
  legs: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 2 },
  legTxt: { fontSize: 12, fontFamily: fonts.regular, color: t.mute },
  forward: { paddingLeft: 6 },
});
