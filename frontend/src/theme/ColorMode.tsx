import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { palettes, paletteIds, type PaletteId } from './palettes';
import { createAppTheme } from '@/theme';
import { withThemeTransition } from '@/theme/themeTransition';
import { LiquidGlassFilters } from './LiquidGlassFilters';

export const COLOR_MODE_KEY = 'bit-think-color-mode';
export type ColorPreference = 'light' | 'dark' | 'system';
export type ResolvedMode = 'light' | 'dark';

function systemMode(): ResolvedMode {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readPreference(): ColorPreference {
  try {
    const stored = localStorage.getItem(COLOR_MODE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    /* private mode */
  }
  return 'system';
}

function resolve(preference: ColorPreference): ResolvedMode {
  return preference === 'system' ? systemMode() : preference;
}

function applyDom(mode: ResolvedMode, palette?: PaletteId) {
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;
  if (palette) document.documentElement.dataset.palette = palette;
}

function persist(preference: ColorPreference) {
  try {
    localStorage.setItem(COLOR_MODE_KEY, preference);
  } catch {
    /* private mode */
  }
}

const PALETTE_KEY = 'bit-think-palette';
function readPalette(): PaletteId {
  try {
    const saved = localStorage.getItem(PALETTE_KEY);
    return paletteIds.find(id => id === saved) ?? 'classic';
  } catch { return 'classic'; }
}

interface ColorModeValue {
  palette: PaletteId;
  setPalette: (id: PaletteId) => void;
  preference: ColorPreference;
  mode: ResolvedMode;
  setPreference: (next: ColorPreference) => void;
  toggle: () => void;
}

const ColorModeContext = createContext<ColorModeValue | null>(null);

export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [palette, selectPalette] = useState<PaletteId>(readPalette);
  const setPalette = useCallback((id: PaletteId) => {
    if (palette === id) return;
    withThemeTransition(() => {
      selectPalette(id);
      try { localStorage.setItem(PALETTE_KEY, id); } catch { /* private mode */ }
    });
  }, [palette]);
  const [preference, setPreferenceState] = useState<ColorPreference>(readPreference);
  const [mode, setMode] = useState<ResolvedMode>(() => resolve(readPreference()));

  useEffect(() => {
    applyDom(mode, palette);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palettes[palette][mode].bg);
  }, [mode, palette]);

  const commit = useCallback((nextPref: ColorPreference) => {
    const nextMode = resolve(nextPref);
    setPreferenceState(nextPref);
    setMode(nextMode);
    applyDom(nextMode);
    persist(nextPref);
  }, []);

  const setPreference = useCallback(
    (nextPref: ColorPreference) => {
      if (nextPref === preference) return;
      const nextMode = resolve(nextPref);
      if (nextMode === mode) {
        commit(nextPref);
        return;
      }
      withThemeTransition(() => commit(nextPref));
    },
    [commit, mode, preference]
  );

  useEffect(() => {
    if (preference !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const nextMode = systemMode();
      if (nextMode === mode) return;
      withThemeTransition(() => {
        setMode(nextMode);
        applyDom(nextMode);
      });
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [preference, mode]);

  const value = useMemo<ColorModeValue>(
    () => ({
      palette, setPalette, preference,
      mode,
      setPreference,
      toggle: () => setPreference(mode === 'dark' ? 'light' : 'dark'),
    }),
    [palette, setPalette, preference, mode, setPreference]
  );

  const theme = useMemo(() => createAppTheme(mode, palette), [mode, palette]);

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline enableColorScheme />
        {palette === 'liquid' && <LiquidGlassFilters mode={mode} />}
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

export function useColorMode() {
  const ctx = useContext(ColorModeContext);
  if (!ctx) throw new Error('useColorMode must be used inside ColorModeProvider');
  return ctx;
}
