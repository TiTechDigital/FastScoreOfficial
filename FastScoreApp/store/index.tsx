import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildTheme, Theme, Mode } from '../theme/theme';

type Store = {
  favTeamIds: string[];
  favCompIds: string[];
  sport: string;
  // Theming
  themeMode: Mode;
  theme: Theme;
  toggleFavTeam: (id: string) => void;
  toggleFavComp: (id: string) => void;
  setSport: (s: string) => void;
  setThemeMode: (m: Mode) => void;
};

// Appearance survives a restart.
// v2: dark became the default, and a 'light' saved while testing the old
// default would otherwise keep winning on phones that already had the app.
const THEME_KEY = 'fs.theme.v2';

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [favTeamIds, setFavTeamIds] = useState<string[]>(['ars', 'mci', 'lfc']);
  const [favCompIds, setFavCompIds] = useState<string[]>(['pl', 'ucl']);
  const [sport, setSport] = useState('football');
  // Dark is the default appearance. A livescore app is read in the evening,
  // in a stadium or a bar, and the match header is a dark navy either way — a
  // light body under it was the odd half.
  const [themeMode, setThemeMode] = useState<Mode>('dark');

  // Nothing is written until the stored choice has been read back, or the
  // defaults above would overwrite it on the first render.
  const hydrated = useRef(false);
  useEffect(() => {
    let on = true;
    AsyncStorage.getItem(THEME_KEY)
      .then((raw) => {
        if (!on || !raw) return;
        const v = JSON.parse(raw);
        if (v?.mode === 'light' || v?.mode === 'dark') setThemeMode(v.mode);
      })
      .catch(() => {})
      .finally(() => { hydrated.current = true; });
    return () => { on = false; };
  }, []);
  useEffect(() => {
    if (!hydrated.current) return;
    AsyncStorage.setItem(THEME_KEY, JSON.stringify({ mode: themeMode })).catch(() => {});
  }, [themeMode]);

  const toggleFavTeam = useCallback((id: string) => {
    setFavTeamIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }, []);
  const toggleFavComp = useCallback((id: string) => {
    setFavCompIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }, []);

  const theme = useMemo(() => buildTheme(themeMode), [themeMode]);

  const value = useMemo<Store>(
    () => ({
      favTeamIds, favCompIds, sport,
      themeMode, theme,
      toggleFavTeam, toggleFavComp, setSport, setThemeMode,
    }),
    [favTeamIds, favCompIds, sport, themeMode, theme, toggleFavTeam, toggleFavComp],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore must be used within StoreProvider');
  return v;
}

export function useTheme(): Theme {
  return useStore().theme;
}
