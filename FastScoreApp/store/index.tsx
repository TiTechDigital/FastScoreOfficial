import { createContext, useCallback, useContext, useMemo, useState, ReactNode } from 'react';
import { buildTheme, Theme, Mode } from '../theme/theme';

type Store = {
  favTeamIds: string[];
  favCompIds: string[];
  followSel: string[];
  email: string;
  sport: string;
  // Theming
  themeMode: Mode;
  themeTeamId: string | null;
  theme: Theme;
  toggleFavTeam: (id: string) => void;
  toggleFavComp: (id: string) => void;
  toggleFollowSel: (id: string) => void;
  setEmail: (e: string) => void;
  setSport: (s: string) => void;
  setThemeMode: (m: Mode) => void;
  setThemeTeamId: (id: string | null) => void;
  reset: () => void;
};

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [favTeamIds, setFavTeamIds] = useState<string[]>(['ars', 'mci', 'lfc']);
  const [favCompIds, setFavCompIds] = useState<string[]>(['pl', 'ucl']);
  const [followSel, setFollowSel] = useState<string[]>(['ars', 'mci']);
  const [email, setEmail] = useState('');
  const [sport, setSport] = useState('football');
  const [themeMode, setThemeMode] = useState<Mode>('light');
  // null → default brand blue. Set during onboarding or in settings.
  const [themeTeamId, setThemeTeamOverride] = useState<string | null>(null);

  const toggleFavTeam = useCallback((id: string) => {
    setFavTeamIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }, []);
  const toggleFavComp = useCallback((id: string) => {
    setFavCompIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }, []);
  const toggleFollowSel = useCallback((id: string) => {
    setFollowSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }, []);
  const setThemeTeamId = useCallback((id: string | null) => setThemeTeamOverride(id), []);
  const reset = useCallback(() => {
    setFavTeamIds(['ars', 'mci', 'lfc']);
    setFavCompIds(['pl', 'ucl']);
    setFollowSel(['ars', 'mci']);
    setEmail('');
    setSport('football');
    setThemeMode('light');
    setThemeTeamOverride(null);
  }, []);

  const theme = useMemo(() => buildTheme(themeMode, themeTeamId), [themeMode, themeTeamId]);

  const value = useMemo<Store>(
    () => ({
      favTeamIds, favCompIds, followSel, email, sport,
      themeMode, themeTeamId, theme,
      toggleFavTeam, toggleFavComp, toggleFollowSel, setEmail, setSport, setThemeMode, setThemeTeamId, reset,
    }),
    [favTeamIds, favCompIds, followSel, email, sport, themeMode, themeTeamId, theme, toggleFavTeam, toggleFavComp, toggleFollowSel, setThemeTeamId, reset],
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
