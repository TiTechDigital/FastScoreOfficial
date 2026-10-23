import Svg, { Path, Circle, Rect, G } from 'react-native-svg';
import { View, Text } from 'react-native';
import { fonts } from '../theme';

type IProps = { size?: number; color?: string; fill?: string };

export function Star({ size = 22, color = '#C7D0DD', fill = 'none', strokeWidth = 1.6 }: IProps & { strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={fill === 'none' ? color : 'none'} strokeWidth={strokeWidth}>
      <Path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2l-5-4.9 6.9-1z" />
    </Svg>
  );
}

export function StarMenu({ size = 15, color = '#1450C4' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinejoin="round">
      <Path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.8 6.2 20.8l1.1-6.4L2.6 9.8l6.5-.9z" />
    </Svg>
  );
}

export function ChevronRight({ size = 12, color = '#C7D0DD', strokeWidth = 2 }: IProps & { strokeWidth?: number }) {
  const w = (size * 8) / 14;
  return (
    <Svg width={w} height={size} viewBox="0 0 8 14" fill="none">
      <Path d="M1 1l6 6-6 6" stroke={color} strokeWidth={strokeWidth} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

export function ChevronLeft({ size = 14, color = '#fff', strokeWidth = 2 }: IProps & { strokeWidth?: number }) {
  const w = (size * 9) / 15;
  return (
    <Svg width={w} height={size} viewBox="0 0 9 15" fill="none">
      <Path d="M8 1L1 7.5L8 14" stroke={color} strokeWidth={strokeWidth} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

export function SearchIcon({ size = 16, color = '#fff', strokeWidth = 2 }: IProps & { strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
      <Circle cx={11} cy={11} r={7} />
      <Path d="M21 21l-4.3-4.3" />
    </Svg>
  );
}

export function BellIcon({ size = 15, color = '#fff', strokeWidth = 2 }: IProps & { strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
      <Path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <Path d="M13.7 21a2 2 0 01-3.4 0" />
    </Svg>
  );
}

export function HomeIcon({ size = 20, color = '#8C99AC' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M3 10.5L12 3l9 7.5" />
      <Path d="M5.5 9.5V20h13V9.5" />
    </Svg>
  );
}

export function NewsIcon({ size = 20, color = '#8C99AC' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
      <Rect x={3} y={4.5} width={18} height={15} rx={2.5} />
      <Path d="M7 9h6M7 13h10M7 16.5h7" />
    </Svg>
  );
}

export function LiveIcon({ size = 20, color = '#8C99AC' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
      <Circle cx={12} cy={12} r={2.2} fill={color} />
      <Path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6" />
      <Path d="M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4" />
    </Svg>
  );
}

export function ProfileIcon({ size = 20, color = '#8C99AC' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
      <Circle cx={12} cy={8.5} r={3.8} />
      <Path d="M4.5 20c1.4-3.6 4.2-5.4 7.5-5.4s6.1 1.8 7.5 5.4" />
    </Svg>
  );
}

export function SettingsIcon({ size = 20, color = '#8C99AC' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Circle cx={12} cy={12} r={3.2} />
      <Path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
    </Svg>
  );
}

export function GlobeIcon({ size = 15, color = '#1450C4' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8}>
      <Circle cx={12} cy={12} r={9} />
      <Path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </Svg>
  );
}

export function ThemeIcon({ size = 15, color = '#1450C4' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round">
      <Circle cx={12} cy={12} r={4.2} />
      <Path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6" />
    </Svg>
  );
}

// Assist = football boot (user-supplied), grey + mirrored horizontally.
// `centered` uses a tight, centered viewBox for use inside a small badge.
export function AssistBoot({ size = 15, color = '#5B6B82', centered = false }: IProps & { centered?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox={centered ? '-4 -20 116 116' : '-4 -12 100 100'}>
      <G transform="rotate(28 50 50)">
      <G transform="translate(100 0) scale(-1 1)">
        <Path
          fill={color}
          fillRule="evenodd"
          d="M 5 55.5 C 5 46.5 11.5 40.5 21.5 37.5 L 43 31.5 C 55 28.5 61.5 25.5 65.5 17.5 L 69.5 9.5 C 71 6.5 74 5.5 76.5 6.5 L 86 10 C 89 11 90.5 13.5 90.5 16.5 L 90.5 43.5 C 90.5 50 88 54.5 84 56 L 76 56 L 71.5 68.5 L 66 56 L 60 56 L 55.5 68.5 L 50 56 L 44 56 L 39.5 68.5 L 34 56 L 28 56 L 23.5 68.5 L 18 56 Z M 43.5 34.5 L 47.5 33.5 L 44.5 46.5 L 40.5 47.5 Z M 52 32 L 56 31 L 53 44 L 49 45 Z M 60.5 29 L 64.5 27.5 L 61.5 40.5 L 57.5 42 Z"
        />
      </G>
      </G>
    </Svg>
  );
}

// VAR, the way the big apps mark it: a small filled screen with the letters on
// it, on a stand — read at a glance as "the video referee" — and, for a decision
// that was overturned (goal disallowed, penalty taken back), a red disc with a
// cross on its corner. The old outlined rectangle with a slash through it read
// as a broken web glyph. Drawn with views rather than SVG text so the letters
// are set in the app's own heavy face and stay crisp at 17px.
export function VarIcon({ size = 16, color = '#0B1626', strike = true, strikeColor = '#E0483E', knock = '#fff' }: IProps & { strike?: boolean; strikeColor?: string; knock?: string }) {
  const w = Math.round(size * 1.25), h = Math.round(size * 0.78);
  // Big enough that the cross reads at row size, centred on the screen's
  // bottom-right corner so it sits beside the letters, never over the R.
  const badge = Math.max(10, Math.round(size * 0.72));
  return (
    <View style={{ width: w + badge / 2, height: size, justifyContent: 'center' }}>
      <View style={{ width: w, height: h, borderRadius: Math.max(2, size * 0.16), backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <Text
          allowFontScaling={false}
          style={{ color: knock, fontFamily: fonts.heavy, fontSize: size * 0.46, lineHeight: size * 0.56, letterSpacing: 0.3, includeFontPadding: false }}
        >
          VAR
        </Text>
      </View>
      <View style={{ alignSelf: 'flex-start', marginLeft: w / 2 - size * 0.17, width: size * 0.34, height: Math.max(1.5, size * 0.1), borderBottomLeftRadius: 1, borderBottomRightRadius: 1, backgroundColor: color, marginTop: 1 }} />
      {strike ? (
        // One drawing, so the disc, its cut-out ring and the cross share a grid
        // and stay centred at any size — the stacked views it replaced drifted
        // by a pixel and the cross read lopsided.
        <Svg
          width={badge}
          height={badge}
          viewBox="0 0 20 20"
          style={{ position: 'absolute', right: 0, bottom: -badge * 0.12 }}
        >
          <Circle cx={10} cy={10} r={9} fill={strikeColor} stroke={knock} strokeWidth={1.8} />
          <Path d="M6.8 6.8L13.2 13.2M13.2 6.8L6.8 13.2" stroke="#fff" strokeWidth={2.8} strokeLinecap="round" />
        </Svg>
      ) : null}
    </View>
  );
}

export function HelpIcon({ size = 15, color = '#1450C4' }: IProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round">
      <Circle cx={12} cy={12} r={9} />
      <Path d="M9.6 9.2a2.6 2.6 0 114 2.4c-.9.6-1.6 1.2-1.6 2.2" />
      <Path d="M12 17.4h.01" />
    </Svg>
  );
}

// One drawn mark per alert type, for the Notifications sheet in Settings. Drawn
// rather than emoji so they sit in the app's own line style and take its colours.
export function AlertIcon({ kind, size = 16, color = '#1450C4' }: IProps & { kind: string }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: color, strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (kind) {
    case 'goal':
      return (
        <Svg {...common}>
          <Circle cx={12} cy={12} r={9} />
          <Path d="M12 7.6l3.2 2.3-1.2 3.8h-4l-1.2-3.8z" fill={color} />
          <Path d="M12 7.6V3.2M15.2 9.9l4.1-1.4M14 13.7l2.6 3.5M10 13.7l-2.6 3.5M8.8 9.9L4.7 8.5" />
        </Svg>
      );
    case 'red':
    case 'yellow':
      return (
        <Svg {...common}>
          <Rect x={6.5} y={3.5} width={11} height={17} rx={2} fill={color} />
        </Svg>
      );
    case 'sub':
      return (
        <Svg {...common}>
          <Path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" />
        </Svg>
      );
    case 'lineup':
      return (
        <Svg {...common}>
          <Rect x={5} y={4} width={14} height={17} rx={2} />
          <Path d="M9 4V3h6v1M8.5 10h7M8.5 13.5h7M8.5 17h4" />
        </Svg>
      );
    case 'soon':
      return (
        <Svg {...common}>
          <Circle cx={12} cy={13} r={8} />
          <Path d="M12 9v4l2.6 2M9.5 2.8h5" />
        </Svg>
      );
    case 'kickoff':
      return (
        <Svg {...common}>
          <Path d="M3.5 12.5a5.5 5.5 0 0 0 10.6 2H20l.5-5H9a5.5 5.5 0 0 0-5.5 3z" />
          <Circle cx={9} cy={12.5} r={1.4} fill={color} />
        </Svg>
      );
    case 'halftime':
      return (
        <Svg {...common}>
          <Circle cx={12} cy={12} r={9} />
          <Path d="M10 8.5v7M14 8.5v7" />
        </Svg>
      );
    case 'secondhalf':
      return (
        <Svg {...common}>
          <Circle cx={12} cy={12} r={9} />
          <Path d="M10 8.5l5.5 3.5-5.5 3.5z" fill={color} />
        </Svg>
      );
    case 'fulltime':
      return (
        <Svg {...common}>
          <Path d="M5.5 21V4" />
          <Path d="M5.5 4.5h13l-2.5 4 2.5 4h-13" />
        </Svg>
      );
    case 'abandoned':
      return (
        <Svg {...common}>
          <Circle cx={12} cy={12} r={9} />
          <Path d="M5.8 5.8l12.4 12.4" />
        </Svg>
      );
    default:
      return <BellIcon size={size} color={color} />;
  }
}
