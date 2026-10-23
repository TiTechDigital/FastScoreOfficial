// The season on a player page: the full stat sheet, the way a score app draws it.
//
// One competition-season at a time, picked from a sheet listing every one FotMob
// keeps a stat page for. A headline strip (rating, matches, goals, assists — or
// clean sheets for a keeper), a shot map, then the grouped sheet: shooting,
// passing, possession, defending, discipline, physical. Every number carries a
// bar for where it ranks against players in the same position in that
// competition, and the whole sheet flips between season totals and per 90.
//
// A player FotMob has no sheet for gets the headline strip alone, built from the
// season totals the other directories gave.

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import Svg, { Rect, Line, Circle, Path, G } from 'react-native-svg';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Pressable from './Pressable';
import BottomSheet from './BottomSheet';
import { Image } from 'expo-image';
import TrophyLogo from './TrophyLogo';
import { Card, RatingChip } from './ui';
import { loadSeasonDeep, type PlayerView, type SeasonDeep, type DeepStat, type DeepShot, type DeepEntry, type FacedShot } from '../data/player';
import { fmbLeagueLogo } from '../data/fmb';
import { fonts } from '../theme';
import { useTheme } from '../store';
import type { Theme } from '../theme/theme';

type Mode = 'total' | 'p90';

// Where a percentile sits: top fifth green, above average blue, below average
// grey, bottom fifth amber — the same four bands as the traits card.
const pctColor = (p: number): string => (p >= 80 ? '#1F8C4D' : p >= 55 ? '#3E8EC4' : p >= 30 ? '#8C99AC' : '#C8901A');

// Stats that are already a rate, a count of matches or a peak: per 90 changes
// nothing for them, so they keep their season value.
const NOT_PER_90 = /^(rating|matches_uppercase|player_started_matches|minutes_played|physical_metrics_topspeed)$/;

const trim = (n: number, dp: number): string => {
  const s = n.toFixed(dp);
  return dp ? s.replace(/\.?0+$/, '') || '0' : s;
};

function shown(s: DeepStat, mode: Mode): string {
  const p90 = mode === 'p90' && !NOT_PER_90.test(s.key) && s.format !== 'percent';
  const raw = p90 ? s.per90 : Number(s.value);
  if (!isFinite(raw)) return s.value;
  switch (s.format) {
    case 'percent': return `${trim(raw, 1)}%`;
    case 'kph': return `${trim(raw, 1)} km/h`;
    case 'meter': return raw >= 1000 ? `${trim(raw / 1000, 1)} km` : `${Math.round(raw)} m`;
    case 'fraction': return raw.toFixed(2);
    default: return p90 ? raw.toFixed(2) : String(Math.round(raw)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
}

const seasonShort = (s: string) => s.replace(/^(\d{4})\/(\d{2})(\d{2})$/, '$1/$3');

export default function SeasonStats({ view: p }: { view: PlayerView }) {
  const t = useTheme();
  const st = useMemo(() => makeStyles(t), [t]);
  const entries = p.deepEntries || [];
  const [entry, setEntry] = useState<DeepEntry | undefined>(entries[0]);
  const [deep, setDeep] = useState<SeasonDeep | null | undefined>(p.deep);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>('total');
  const [picking, setPicking] = useState(false);
  const first = useRef(entries[0]?.entryId);
  const want = useRef('');

  useEffect(() => {
    setEntry(entries[0]);
    setDeep(p.deep);
    first.current = entries[0]?.entryId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id]);

  const pick = (e: DeepEntry) => {
    setPicking(false);
    if (e.entryId === entry?.entryId) return;
    setEntry(e);
    if (e.entryId === first.current) { setDeep(p.deep); return; }
    setLoading(true);
    want.current = e.entryId;
    void loadSeasonDeep(p.id, e.entryId).then((d) => {
      // A later pick wins over an earlier, slower answer.
      if (want.current !== e.entryId) return;
      setDeep(d);
      setLoading(false);
    });
  };

  const league = entry?.league || p.leagueName;
  const season = entry?.season || p.season;
  const leagueId = entry?.leagueId || '';

  // The headline: rating first, then what matters for the role.
  const find = (keys: string[]) => {
    for (const k of keys) {
      const hit = deep?.top.find((s) => s.key === k) || deep?.groups.flatMap((g) => g.items).find((s) => s.key === k);
      if (hit) return hit;
    }
    return undefined;
  };
  const rating = deep ? find(['rating'])?.value || '' : p.rating;
  const head: { label: string; value: string }[] = deep
    ? [
        { label: 'Matches', s: find(['matches_uppercase']) },
        ...(p.keeper
          ? [{ label: 'Clean sheets', s: find(['clean_sheet_title', 'clean_sheet_team_title']) }, { label: 'Conceded', s: find(['goals_conceded', 'goals_conceded_while_on_pitch']) }]
          : [{ label: 'Goals', s: find(['goals']) }, { label: 'Assists', s: find(['assists']) }]),
      ].filter((x) => x.s).map((x) => ({ label: x.label, value: shown(x.s!, 'total') }))
    : p.stats
        .filter((s) => !/minutes|yellow|red/i.test(s.label))
        .slice(0, 3)
        .map((s) => ({ label: s.label.replace(/^Goals conceded$/, 'Conceded'), value: s.value }));
  const started = deep ? find(['player_started_matches']) : undefined;
  const minutes = deep ? find(['minutes_played']) : undefined;
  const subline = [
    started ? `${started.value} started` : '',
    minutes ? `${shown(minutes, 'total')} min` : (p.stats.find((s) => /minutes/i.test(s.label))?.value ? `${p.stats.find((s) => /minutes/i.test(s.label))!.value} min` : ''),
  ].filter(Boolean).join(' · ');

  if (!deep && !head.length && !rating) return null;

  // Seasons for the picker, newest first, each with its competitions.
  const bySeason: { season: string; items: DeepEntry[] }[] = [];
  for (const e of entries) {
    const last = bySeason[bySeason.length - 1];
    if (last && last.season === e.season) last.items.push(e);
    else bySeason.push({ season: e.season, items: [e] });
  }

  const groups = (deep?.groups || []).filter((g) => !(p.keeper && g.id === 'shooting' && g.items.every((i) => Number(i.value) === 0)));
  const shots = !p.keeper ? deep?.shots || [] : [];

  return (
    <View style={{ gap: 12 }}>
      <Card style={st.headCard}>
        <Pressable onPress={() => entries.length > 1 && setPicking(true)} style={st.picker} disabled={entries.length < 2}>
          <View style={st.crest}>
            <LeagueMark id={leagueId} name={league} size={22} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={st.league} numberOfLines={1}>{league || 'This season'}</Text>
            {season ? <Text style={st.season}>{seasonShort(season)}</Text> : null}
          </View>
          {entries.length > 1 ? (
            <View style={st.pickBtn}>
              <Text style={st.pickTxt}>Change</Text>
              <MaterialCommunityIcons name="chevron-down" size={16} color={t.sub} />
            </View>
          ) : null}
        </Pressable>

        <View style={[st.strip, loading && { opacity: 0.4 }]}>
          {rating ? (
            <View style={st.cell}>
              <RatingChip value={rating} bg="#3E8EC4" fontSize={15} />
              <Text style={st.cellLabel}>Rating</Text>
            </View>
          ) : null}
          {head.map((h, i) => (
            <View key={h.label} style={[st.cell, (i > 0 || rating) && st.cellRule]}>
              <Text style={st.cellValue}>{h.value}</Text>
              <Text style={st.cellLabel} numberOfLines={1}>{h.label}</Text>
            </View>
          ))}
        </View>
        {subline ? <Text style={st.subline}>{subline}</Text> : null}
      </Card>

      {loading ? (
        <View style={st.loading}><ActivityIndicator color={t.mute} /></View>
      ) : deep ? (
        <>
          {groups.length ? (
            <View style={st.toggleRow}>
              <View style={st.segment}>
                {(['total', 'p90'] as Mode[]).map((m) => (
                  <Pressable key={m} onPress={() => setMode(m)} style={[st.segBtn, mode === m && st.segOn]}>
                    <Text style={[st.segTxt, mode === m && st.segTxtOn]}>{m === 'total' ? 'Total' : 'Per 90'}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={st.legend} numberOfLines={2}>Bars rank against players in the same position</Text>
            </View>
          ) : null}

          {shots.length >= 3 ? <ShotMap shots={shots} st={st} t={t} /> : null}
          {p.keeper && deep.faced.length ? <FacedMap faced={deep.faced} st={st} t={t} /> : null}
          {deep.heat.length >= 12 ? <HeatMap heat={deep.heat} st={st} t={t} /> : null}

          {groups.map((g) => <Group key={g.id + g.title} title={g.title} items={g.items} mode={mode} st={st} />)}
        </>
      ) : null}

      <BottomSheet visible={picking} onClose={() => setPicking(false)}>
        <Text style={st.sheetTitle}>Season statistics</Text>
        <ScrollView style={{ marginTop: 8 }} showsVerticalScrollIndicator={false}>
          {bySeason.map((s) => (
            <View key={s.season} style={{ marginBottom: 12 }}>
              <Text style={st.sheetSeason}>{seasonShort(s.season)}</Text>
              {s.items.map((e) => {
                const on = e.entryId === entry?.entryId;
                return (
                  <Pressable key={e.entryId} onPress={() => pick(e)} style={st.sheetRow}>
                    <LeagueMark id={e.leagueId} name={e.league} size={20} />
                    <Text style={[st.sheetLeague, on && { color: t.accent, fontFamily: fonts.semibold }]} numberOfLines={1}>{e.league}</Text>
                    {on ? <MaterialCommunityIcons name="check" size={18} color={t.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

// FotMob's own crest for the competition, else the name-matched one.
function LeagueMark({ id, name, size }: { id: string; name: string; size: number }) {
  const [dead, setDead] = useState(false);
  useEffect(() => setDead(false), [id]);
  if (!id || dead) return <TrophyLogo name={name} size={size} />;
  return <Image source={{ uri: fmbLeagueLogo(id) }} style={{ width: size, height: size }} contentFit="contain" onError={() => setDead(true)} />;
}

const FOLD = 6;

function Group({ title, items, mode, st }: { title: string; items: DeepStat[]; mode: Mode; st: ReturnType<typeof makeStyles> }) {
  const [open, setOpen] = useState(false);
  const rows = open ? items : items.slice(0, FOLD);
  return (
    <Card style={st.groupCard}>
      <Text style={st.groupTitle}>{title}</Text>
      {rows.map((s, i) => {
        const pct = mode === 'p90' ? s.pct90 : s.pct;
        return (
          <View key={s.key + i} style={[st.row, i === rows.length - 1 && items.length <= FOLD && { borderBottomWidth: 0 }]}>
            <Text style={st.rowLabel} numberOfLines={1}>{s.title}</Text>
            <Text style={st.rowValue}>{shown(s, mode)}</Text>
            <View style={st.track}>
              <View style={[st.fill, { width: `${Math.max(4, Math.min(100, pct))}%`, backgroundColor: pctColor(pct) }]} />
            </View>
          </View>
        );
      })}
      {items.length > FOLD ? (
        <Pressable onPress={() => setOpen((o) => !o)} style={st.more}>
          <Text style={st.moreTxt}>{open ? 'Show less' : `Show all ${items.length}`}</Text>
          <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={st.moreTxt.color as string} />
        </Pressable>
      ) : null}
    </Card>
  );
}

// The attacking half, goal at the top. FotMob's pitch is 105 × 68 with the
// player attacking x = 105; anything from his own half is pinned to the line.
// Drawn to 36 m out, where nearly every shot is; longer ones sit on the edge.
const PL = 105, PW = 68, HALF = 36;

const situationText = (s: string) => ({
  RegularPlay: 'Open play', FastBreak: 'Fast break', FromCorner: 'From corner', SetPiece: 'Set piece',
  Penalty: 'Penalty', FreeKick: 'Free kick', ThrowInSetPiece: 'Throw-in',
} as Record<string, string>)[s] || s.replace(/([a-z])([A-Z])/g, '$1 $2');
const footText = (f: string) => ({ RightFoot: 'Right foot', LeftFoot: 'Left foot', Header: 'Header', OtherBodyParts: 'Other' } as Record<string, string>)[f] || f;

function ShotMap({ shots, st, t }: { shots: DeepShot[]; st: ReturnType<typeof makeStyles>; t: Theme }) {
  const { width } = useWindowDimensions();
  const W = Math.min(width - 32 - 32, 420);
  const H = Math.round(W * (HALF / PW));
  const k = W / PW;
  const [sel, setSel] = useState<number | null>(null);
  const goals = shots.filter((s) => s.goal).length;
  const onT = shots.filter((s) => s.onTarget).length;
  const xg = shots.reduce((a, s) => a + s.xg, 0);
  const line = t.dark ? 'rgba(255,255,255,0.16)' : 'rgba(10,20,40,0.14)';
  const X = (s: DeepShot) => s.y * k;
  const Y = (s: DeepShot) => Math.min(H - 4, Math.max(4, (PL - s.x) * k));
  const box = (depth: number, wide: number) => {
    const x0 = (PW - wide) / 2 * k;
    return <Rect x={x0} y={0} width={wide * k} height={depth * k} stroke={line} strokeWidth={1} fill="none" />;
  };
  const s = sel != null ? shots[sel] : null;
  // Smallest first, so a big chance is never hidden under a speculative one.
  const order = shots.map((x, i) => i).sort((a, b) => shots[a].xg - shots[b].xg);

  return (
    <Card style={st.groupCard}>
      <Text style={st.groupTitle}>Shot map</Text>
      <View style={st.shotStats}>
        {[['Shots', String(shots.length)], ['On target', String(onT)], ['Goals', String(goals)], ['xG', xg.toFixed(2)]].map(([l, v]) => (
          <View key={l} style={{ alignItems: 'center', flex: 1 }}>
            <Text style={st.shotVal}>{v}</Text>
            <Text style={st.cellLabel}>{l}</Text>
          </View>
        ))}
      </View>
      <View style={{ alignItems: 'center' }}>
        <Svg width={W} height={H}>
          <Rect x={0.5} y={0.5} width={W - 1} height={H - 1} stroke={line} strokeWidth={1} fill={t.dark ? 'rgba(255,255,255,0.02)' : 'rgba(10,20,40,0.02)'} rx={6} />
          {box(16.5, 40.32)}
          {box(5.5, 18.32)}
          <Line x1={(PW - 7.32) / 2 * k} y1={1} x2={(PW + 7.32) / 2 * k} y2={1} stroke={t.mute} strokeWidth={3} />
          <Circle cx={W / 2} cy={11 * k} r={1.6} fill={line} />
          <Path d={`M ${W / 2 - 7.3 * k} ${16.5 * k} A ${9.15 * k} ${9.15 * k} 0 0 0 ${W / 2 + 7.3 * k} ${16.5 * k}`} stroke={line} strokeWidth={1} fill="none" />
          {order.map((i) => {
            const sh = shots[i];
            const r = 3.5 + Math.sqrt(Math.max(0, sh.xg)) * 11;
            const picked = sel === i;
            return (
              <Circle
                key={i}
                cx={X(sh)} cy={Y(sh)} r={r}
                fill={sh.goal ? '#1F8C4D' : sh.onTarget ? t.accent : 'transparent'}
                fillOpacity={sh.goal ? 1 : sh.onTarget ? 0.55 : 0}
                stroke={picked ? t.text : sh.goal ? '#fff' : sh.onTarget ? t.accent : t.mute}
                strokeWidth={picked ? 2 : 1.2}
                onPress={() => setSel(picked ? null : i)}
              />
            );
          })}
        </Svg>
      </View>
      <View style={st.keyRow}>
        <View style={st.keyItem}><View style={[st.keyDot, { backgroundColor: '#1F8C4D' }]} /><Text style={st.keyTxt}>Goal</Text></View>
        <View style={st.keyItem}><View style={[st.keyDot, { backgroundColor: t.accent, opacity: 0.7 }]} /><Text style={st.keyTxt}>On target</Text></View>
        <View style={st.keyItem}><View style={[st.keyDot, { borderWidth: 1.2, borderColor: t.mute }]} /><Text style={st.keyTxt}>Off target</Text></View>
        <Text style={[st.keyTxt, { marginLeft: 'auto' }]}>Size = xG</Text>
      </View>
      {s ? (
        <View style={st.shotNote}>
          <Text style={st.shotNoteMain} numberOfLines={1}>
            {`${s.min}'  ${s.goal ? 'Goal' : s.onTarget ? 'Saved' : s.blocked ? 'Blocked' : 'Missed'}${s.opponent ? ` vs ${s.opponent}` : ''}`}
          </Text>
          <Text style={st.shotNoteSub}>{[footText(s.foot), situationText(s.situation), `xG ${s.xg.toFixed(2)}`].filter(Boolean).join(' · ')}</Text>
        </View>
      ) : null}
    </Card>
  );
}

// Where he played: every touch of the season, smoothed into a heat map on the
// whole pitch, his team attacking to the right.
const HX = 63, HY = 41;
const heatColor = (v: number): string => {
  // green → yellow → orange → red, as the density climbs.
  const stops: [number, number[]][] = [[0, [31, 140, 77]], [0.45, [214, 196, 41]], [0.72, [232, 132, 36]], [1, [224, 57, 62]]];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i];
      const f = (v - a) / (b - a);
      const c = ca.map((x, j) => Math.round(x + (cb[j] - x) * f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return 'rgb(224,57,62)';
};

function HeatMap({ heat, st, t }: { heat: { x: number; y: number }[]; st: ReturnType<typeof makeStyles>; t: Theme }) {
  const { width } = useWindowDimensions();
  const W = Math.min(width - 64, 440);
  const H = Math.round(W * (PW / PL));
  const k = W / PL;
  const cells = useMemo(() => {
    const g = new Float32Array(HX * HY);
    const R = 5, sig2 = 2 * 2.2 * 2.2;
    for (const p of heat) {
      const cx = (p.x / PL) * HX, cy = (p.y / PW) * HY;
      const ix = Math.floor(cx), iy = Math.floor(cy);
      for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) {
        const x = ix + dx, y = iy + dy;
        if (x < 0 || y < 0 || x >= HX || y >= HY) continue;
        const d2 = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
        g[y * HX + x] += Math.exp(-d2 / sig2);
      }
    }
    let max = 0;
    for (const v of g) max = Math.max(max, v);
    const out: { x: number; y: number; v: number }[] = [];
    if (!max) return out;
    for (let y = 0; y < HY; y++) for (let x = 0; x < HX; x++) {
      const v = g[y * HX + x] / max;
      if (v > 0.06) out.push({ x, y, v });
    }
    return out;
  }, [heat]);
  const cw = W / HX, ch = H / HY;
  const line = t.dark ? 'rgba(255,255,255,0.22)' : 'rgba(10,20,40,0.18)';
  const box = (depth: number, wide: number, right: boolean) => (
    <Rect x={right ? W - depth * k : 0} y={(PW - wide) / 2 * k} width={depth * k} height={wide * k} stroke={line} strokeWidth={1} fill="none" />
  );
  return (
    <Card style={st.groupCard}>
      <Text style={st.groupTitle}>Heatmap</Text>
      <View style={{ alignItems: 'center', paddingTop: 8 }}>
        <Svg width={W} height={H}>
          <Rect x={0} y={0} width={W} height={H} rx={6} fill={t.dark ? '#16301F' : '#E4F1E7'} />
          <G>
            {cells.map((c) => (
              <Rect
                key={c.y * HX + c.x}
                x={c.x * cw} y={c.y * ch}
                width={cw + 0.6} height={ch + 0.6}
                fill={heatColor(c.v)} opacity={Math.min(0.9, 0.12 + c.v * 0.85)}
              />
            ))}
          </G>
          <Rect x={0.5} y={0.5} width={W - 1} height={H - 1} rx={6} stroke={line} strokeWidth={1} fill="none" />
          <Line x1={W / 2} y1={0} x2={W / 2} y2={H} stroke={line} strokeWidth={1} />
          <Circle cx={W / 2} cy={H / 2} r={9.15 * k} stroke={line} strokeWidth={1} fill="none" />
          {box(16.5, 40.32, false)}{box(5.5, 18.32, false)}
          {box(16.5, 40.32, true)}{box(5.5, 18.32, true)}
        </Svg>
      </View>
      <View style={[st.keyRow, { justifyContent: 'space-between' }]}>
        <Text style={st.keyTxt}>{`${heat.length} touches`}</Text>
        <View style={st.keyItem}>
          <Text style={st.keyTxt}>Attacking</Text>
          <MaterialCommunityIcons name="arrow-right" size={14} color={t.mute} />
        </View>
      </View>
    </Card>
  );
}

// A keeper's season seen from behind his net: every shot on target he faced at
// the point it crossed the line — saves green, goals red, sized by xGOT.
const POST_L = 34 - 3.66, POST_R = 34 + 3.66, BAR = 2.44;

function FacedMap({ faced, st, t }: { faced: FacedShot[]; st: ReturnType<typeof makeStyles>; t: Theme }) {
  const { width } = useWindowDimensions();
  const W = Math.min(width - 64, 420);
  const span = POST_R - POST_L + 2.4;
  const k = W / span;
  const H = Math.round((BAR + 0.9) * k);
  const gx = (y: number) => (Math.min(POST_R + 1.1, Math.max(POST_L - 1.1, y)) - (POST_L - 1.2)) * k;
  const gy = (z: number) => H - Math.min(BAR + 0.8, Math.max(0.05, z)) * k;
  const [sel, setSel] = useState<number | null>(null);
  const goals = faced.filter((f) => f.goal).length;
  const xgot = faced.reduce((a, f) => a + f.xgot, 0);
  const prevented = xgot - goals;
  const frame = t.dark ? '#E9EDF3' : '#2A3445';
  const net = t.dark ? 'rgba(255,255,255,0.07)' : 'rgba(10,20,40,0.07)';
  const x0 = gx(POST_L), x1 = gx(POST_R), yBar = gy(BAR);
  const s = sel != null ? faced[sel] : null;
  const head: [string, string][] = [
    ['On target', String(faced.length)],
    ['Saves', String(faced.length - goals)],
    ['Conceded', String(goals)],
    ['Prevented', `${prevented >= 0 ? '+' : ''}${prevented.toFixed(2)}`],
  ];
  return (
    <Card style={st.groupCard}>
      <Text style={st.groupTitle}>Shots faced</Text>
      <View style={st.shotStats}>
        {head.map(([l, v]) => (
          <View key={l} style={{ alignItems: 'center', flex: 1 }}>
            <Text style={[st.shotVal, l === 'Prevented' && { color: prevented >= 0 ? '#1F8C4D' : '#E0393E' }]}>{v}</Text>
            <Text style={st.cellLabel}>{l}</Text>
          </View>
        ))}
      </View>
      <View style={{ alignItems: 'center' }}>
        <Svg width={W} height={H + 4}>
          {Array.from({ length: 13 }, (_, i) => x0 + ((x1 - x0) * (i + 1)) / 14).map((x) => <Line key={`v${x}`} x1={x} y1={yBar} x2={x} y2={H} stroke={net} strokeWidth={1} />)}
          {Array.from({ length: 4 }, (_, i) => yBar + ((H - yBar) * (i + 1)) / 5).map((y) => <Line key={`h${y}`} x1={x0} y1={y} x2={x1} y2={y} stroke={net} strokeWidth={1} />)}
          <Line x1={0} y1={H} x2={W} y2={H} stroke={t.mute} strokeWidth={1} />
          <Path d={`M ${x0} ${H} L ${x0} ${yBar} L ${x1} ${yBar} L ${x1} ${H}`} stroke={frame} strokeWidth={4} fill="none" strokeLinejoin="round" />
          {faced.map((f, i) => ({ f, i })).sort((a, b) => a.f.xgot - b.f.xgot).map(({ f, i }) => (
            <Circle
              key={i}
              cx={gx(f.y)} cy={gy(f.z)} r={4 + Math.sqrt(f.xgot) * 9}
              fill={f.goal ? '#E0393E' : '#1F8C4D'} fillOpacity={0.85}
              stroke={sel === i ? t.text : '#fff'} strokeWidth={sel === i ? 2 : 1}
              onPress={() => setSel(sel === i ? null : i)}
            />
          ))}
        </Svg>
      </View>
      <View style={st.keyRow}>
        <View style={st.keyItem}><View style={[st.keyDot, { backgroundColor: '#1F8C4D' }]} /><Text style={st.keyTxt}>Saved</Text></View>
        <View style={st.keyItem}><View style={[st.keyDot, { backgroundColor: '#E0393E' }]} /><Text style={st.keyTxt}>Goal</Text></View>
        <Text style={[st.keyTxt, { marginLeft: 'auto' }]}>Size = xGOT</Text>
      </View>
      {s ? (
        <View style={st.shotNote}>
          <Text style={st.shotNoteMain} numberOfLines={1}>{`${s.min}′  ${s.goal ? 'Goal' : 'Saved'} · ${s.shooter}`}</Text>
          <Text style={st.shotNoteSub}>{[s.opponent, `xGOT ${s.xgot.toFixed(2)}`].filter(Boolean).join(' · ')}</Text>
        </View>
      ) : null}
    </Card>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  headCard: { padding: 0, overflow: 'hidden' },
  picker: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider },
  crest: { width: 32, height: 32, borderRadius: 8, backgroundColor: t.dark ? '#fff' : t.surface, alignItems: 'center', justifyContent: 'center' },
  league: { fontFamily: fonts.semibold, fontSize: 15, color: t.text, letterSpacing: -0.2 },
  season: { fontFamily: fonts.rowRegular, fontSize: 13, color: t.mute, marginTop: 1 },
  pickBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 10, paddingRight: 6, height: 30, borderRadius: 15, backgroundColor: t.surface },
  pickTxt: { fontFamily: fonts.medium, fontSize: 13, color: t.sub },
  strip: { flexDirection: 'row', paddingTop: 16, paddingBottom: 4 },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 6, paddingHorizontal: 4 },
  cellRule: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.divider },
  cellValue: { fontFamily: fonts.rowBold, fontSize: 22, color: t.text, lineHeight: 26, fontVariant: ['tabular-nums'] },
  cellLabel: { fontFamily: fonts.medium, fontSize: 12, color: t.mute },
  subline: { fontFamily: fonts.rowRegular, fontSize: 12.5, color: t.mute, textAlign: 'center', paddingTop: 8, paddingBottom: 14 },
  loading: { paddingVertical: 32, alignItems: 'center' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  segment: { flexDirection: 'row', padding: 3, borderRadius: 10, backgroundColor: t.surface },
  segBtn: { paddingHorizontal: 14, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.cardBorder },
  segTxt: { fontFamily: fonts.medium, fontSize: 13, color: t.mute },
  segTxtOn: { color: t.text, fontFamily: fonts.semibold },
  legend: { flex: 1, fontFamily: fonts.regular, fontSize: 12, color: t.mute, lineHeight: 16 },
  groupCard: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  groupTitle: { fontFamily: fonts.bold, fontSize: 14, color: t.text, letterSpacing: -0.1, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider },
  rowLabel: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: t.sub },
  rowValue: { fontFamily: fonts.rowMedium, fontSize: 14, color: t.text, minWidth: 56, textAlign: 'right', fontVariant: ['tabular-nums'] },
  track: { width: 44, height: 5, borderRadius: 3, backgroundColor: t.surface, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 3 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 12 },
  moreTxt: { fontFamily: fonts.medium, fontSize: 13, color: t.accent },
  shotStats: { flexDirection: 'row', paddingTop: 6, paddingBottom: 14 },
  shotVal: { fontFamily: fonts.rowBold, fontSize: 18, color: t.text, marginBottom: 2 },
  keyRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 12, paddingBottom: 12 },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  keyDot: { width: 10, height: 10, borderRadius: 5 },
  keyTxt: { fontFamily: fonts.regular, fontSize: 12, color: t.mute },
  shotNote: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider, paddingVertical: 10 },
  shotNoteMain: { fontFamily: fonts.semibold, fontSize: 13.5, color: t.text },
  shotNoteSub: { fontFamily: fonts.regular, fontSize: 12.5, color: t.mute, marginTop: 2 },
  sheetTitle: { fontFamily: fonts.bold, fontSize: 18, color: t.text, letterSpacing: -0.3 },
  sheetSeason: { fontFamily: fonts.semibold, fontSize: 13, color: t.mute, marginBottom: 2, marginTop: 4 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider },
  sheetLeague: { flex: 1, fontFamily: fonts.medium, fontSize: 15, color: t.text },
});
