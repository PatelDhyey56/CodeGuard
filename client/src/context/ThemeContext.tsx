import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  WebsiteTheme,
  WebsiteThemePatch,
  applyThemeToDocument,
  manageTheme,
} from '../theme/themeManager';

interface ThemeContextValue {
  theme: WebsiteTheme;
  isLight: boolean;
  updateTheme: (patch: WebsiteThemePatch) => void;
  resetTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(
    manageTheme.subscribe,
    manageTheme.getTheme,
    manageTheme.getTheme
  );

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isLight: theme.mode === 'light',
      updateTheme: (patch) => manageTheme.updateTheme(patch),
      resetTheme: () => manageTheme.reset(),
    }),
    [theme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
