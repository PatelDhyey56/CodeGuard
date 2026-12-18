export type ThemeMode = 'dark' | 'light';

export interface ThemeAccentScale {
  primary: string;
  secondary: string;
  scale: {
    50: string;
    100: string;
    200: string;
    300: string;
    400: string;
    500: string;
    600: string;
    700: string;
    800: string;
    900: string;
    950: string;
  };
}

export interface WebsiteTheme {
  name: string;
  mode: ThemeMode;
  metaThemeColor: string;
  surfaces: {
    s950: string;
    s900: string;
    s800: string;
    s700: string;
    s600: string;
  };
  text: {
    t500: string;
    t400: string;
    t300: string;
    t200: string;
    t100: string;
  };
  accent: ThemeAccentScale;
  scrollbar: {
    track: string;
    thumb: string;
    thumbHover: string;
  };
  charts: {
    grid: string;
    axis: string;
    tooltipBg: string;
    tooltipBorder: string;
    tooltipText: string;
  };
  cardShadow: string;
  headerBg: string;
}

export interface WebsiteThemePatch {
  name?: string;
  mode?: ThemeMode;
  metaThemeColor?: string;
  surfaces?: Partial<WebsiteTheme['surfaces']>;
  text?: Partial<WebsiteTheme['text']>;
  accent?: {
    primary?: string;
    secondary?: string;
    scale?: Partial<ThemeAccentScale['scale']>;
  };
  scrollbar?: Partial<WebsiteTheme['scrollbar']>;
  charts?: Partial<WebsiteTheme['charts']>;
  cardShadow?: string;
  headerBg?: string;
}

/**
 * Single Global Website Theme Configuration.
 * Edit these tokens or call `manageTheme.updateTheme(...)` to update the entire app theme from one place.
 */
export const WEBSITE_THEME: WebsiteTheme = {
  name: 'CodeGuard Obsidian',
  mode: 'dark',
  metaThemeColor: '#0b1220',
  surfaces: {
    s950: '#0b1220',
    s900: '#131d33',
    s800: '#1f2d47',
    s700: '#334666',
    s600: '#556987',
  },
  text: {
    t500: '#9baac2',
    t400: '#bcc8dc',
    t300: '#d6e0f0',
    t200: '#e9eff8',
    t100: '#f4f7fc',
  },
  accent: {
    primary: '#6366f1',
    secondary: '#06b6d4',
    scale: {
      50: '#eef2ff',
      100: '#e0e7ff',
      200: '#c7d2fe',
      300: '#a5b4fc',
      400: '#818cf8',
      500: '#6366f1',
      600: '#4f46e5',
      700: '#4338ca',
      800: '#3730a3',
      900: '#312e81',
      950: '#1e1b4b',
    },
  },
  scrollbar: {
    track: '#0b1220',
    thumb: '#2b3d5c',
    thumbHover: '#3f567d',
  },
  charts: {
    grid: '#1f2d47',
    axis: '#9baac2',
    tooltipBg: '#131d33',
    tooltipBorder: '#334666',
    tooltipText: '#f4f7fc',
  },
  cardShadow: '0 8px 24px -12px rgba(2, 6, 23, 0.55)',
  headerBg: 'rgba(11, 18, 32, 0.84)',
};

let activeTheme: WebsiteTheme = WEBSITE_THEME;
const listeners = new Set<() => void>();

function mergeTheme(base: WebsiteTheme, patch: WebsiteThemePatch): WebsiteTheme {
  return {
    name: patch.name ?? base.name,
    mode: patch.mode ?? base.mode,
    metaThemeColor: patch.metaThemeColor ?? base.metaThemeColor,
    surfaces: { ...base.surfaces, ...(patch.surfaces || {}) },
    text: { ...base.text, ...(patch.text || {}) },
    accent: {
      primary: patch.accent?.primary ?? base.accent.primary,
      secondary: patch.accent?.secondary ?? base.accent.secondary,
      scale: { ...base.accent.scale, ...(patch.accent?.scale || {}) },
    },
    scrollbar: { ...base.scrollbar, ...(patch.scrollbar || {}) },
    charts: { ...base.charts, ...(patch.charts || {}) },
    cardShadow: patch.cardShadow ?? base.cardShadow,
    headerBg: patch.headerBg ?? base.headerBg,
  };
}

export function applyThemeToDocument(theme: WebsiteTheme = activeTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const { surfaces, text, accent, scrollbar, charts } = theme;

  root.dataset.themeMode = theme.mode;
  root.classList.toggle('dark', theme.mode === 'dark');
  root.classList.toggle('light', theme.mode === 'light');
  root.style.colorScheme = theme.mode;

  root.style.setProperty('--color-slate-950', surfaces.s950);
  root.style.setProperty('--color-slate-900', surfaces.s900);
  root.style.setProperty('--color-slate-800', surfaces.s800);
  root.style.setProperty('--color-slate-700', surfaces.s700);
  root.style.setProperty('--color-slate-600', surfaces.s600);
  root.style.setProperty('--color-slate-500', text.t500);
  root.style.setProperty('--color-slate-400', text.t400);
  root.style.setProperty('--color-slate-300', text.t300);
  root.style.setProperty('--color-slate-200', text.t200);
  root.style.setProperty('--color-slate-100', text.t100);

  root.style.setProperty('--color-indigo-50', accent.scale[50]);
  root.style.setProperty('--color-indigo-100', accent.scale[100]);
  root.style.setProperty('--color-indigo-200', accent.scale[200]);
  root.style.setProperty('--color-indigo-300', accent.scale[300]);
  root.style.setProperty('--color-indigo-400', accent.scale[400]);
  root.style.setProperty('--color-indigo-500', accent.scale[500]);
  root.style.setProperty('--color-indigo-600', accent.scale[600]);
  root.style.setProperty('--color-indigo-700', accent.scale[700]);
  root.style.setProperty('--color-indigo-800', accent.scale[800]);
  root.style.setProperty('--color-indigo-900', accent.scale[900]);
  root.style.setProperty('--color-indigo-950', accent.scale[950]);

  root.style.setProperty('--cg-accent-primary', accent.primary);
  root.style.setProperty('--cg-accent-secondary', accent.secondary);
  root.style.setProperty('--cg-scrollbar-track', scrollbar.track);
  root.style.setProperty('--cg-scrollbar-thumb', scrollbar.thumb);
  root.style.setProperty('--cg-scrollbar-thumb-hover', scrollbar.thumbHover);
  root.style.setProperty('--cg-card-shadow', theme.cardShadow);
  root.style.setProperty('--cg-header-bg', theme.headerBg);
  root.style.setProperty('--cg-chart-grid', charts.grid);
  root.style.setProperty('--cg-chart-axis', charts.axis);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme.metaThemeColor);
  }
}

function notify(): void {
  applyThemeToDocument(activeTheme);
  listeners.forEach((fn) => fn());
}

/**
 * Global website theme management function.
 * Update the single website theme across all components and charts from one place.
 */
export const manageTheme = {
  getTheme(): WebsiteTheme {
    return activeTheme;
  },

  updateTheme(patch: WebsiteThemePatch): WebsiteTheme {
    activeTheme = mergeTheme(activeTheme, patch);
    notify();
    return activeTheme;
  },

  reset(): WebsiteTheme {
    activeTheme = WEBSITE_THEME;
    notify();
    return activeTheme;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

if (typeof window !== 'undefined') {
  applyThemeToDocument(activeTheme);
}
