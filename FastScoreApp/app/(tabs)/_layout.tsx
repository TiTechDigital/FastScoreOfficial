import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Tabs } from 'expo-router';
import { HomeIcon, StarMenu, NewsIcon, SearchIcon, ProfileIcon } from '../../components/icons';
import { useTheme } from '../../store';
import { colors, fonts } from '../../theme';

const ITEMS: { name: string; label: string; icon: (c: string) => React.ReactNode }[] = [
  { name: 'home', label: 'Home', icon: (c) => <HomeIcon color={c} /> },
  { name: 'favorites', label: 'Favourites', icon: (c) => <StarMenu size={20} color={c} /> },
  { name: 'news', label: 'News', icon: (c) => <NewsIcon color={c} /> },
  { name: 'search', label: 'Search', icon: (c) => <SearchIcon size={20} color={c} strokeWidth={1.9} /> },
  { name: 'profile', label: 'Profile', icon: (c) => <ProfileIcon color={c} /> },
];

function BottomNav({ state, navigation }: { state: any; navigation: any }) {
  const t = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: t.card, borderTopColor: t.cardBorder }]}>
      {ITEMS.map((item) => {
        const routeIndex = state.routes.findIndex((r: any) => r.name === item.name);
        const active = state.index === routeIndex;
        const color = active ? t.accent : t.mute;
        return (
          <Pressable
            key={item.name}
            style={styles.item}
            onPress={() => {
              const ev = navigation.emit({ type: 'tabPress', target: state.routes[routeIndex].key, canPreventDefault: true });
              if (!active && !ev.defaultPrevented) navigation.navigate(item.name);
            }}
          >
            {item.icon(color)}
            <Text style={[styles.label, { color }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <BottomNav {...props} />}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="favorites" />
      <Tabs.Screen name="news" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', paddingTop: 8, paddingHorizontal: 8, paddingBottom: 30, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.bg },
  item: { flex: 1, alignItems: 'center', gap: 4 },
  label: { fontSize: 10, fontFamily: fonts.semibold, letterSpacing: 0.4 },
});
