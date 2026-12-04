import { create } from 'zustand';

export type UIThemeMode = 'light' | 'dark' | 'system';

export const UI_THEMES = {
  light: { id: 'light', name: '浅色', tagline: '浅色主题', badge: '浅色' },
  dark: { id: 'dark', name: '深色', tagline: '深色主题', badge: '深色' },
  system: { id: 'system', name: '跟随系统', tagline: '自动跟随系统外观', badge: '跟随系统' },
} satisfies Record<UIThemeMode, { id: UIThemeMode; name: string; tagline: string; badge: string }>;

export const ACCENT_COLORS = [
  { id: 'blue', name: '天际蓝' },
  { id: 'clay', name: '陶土橙' },
  { id: 'jade', name: '翡翠绿' },
  { id: 'violet', name: '鸢尾紫' },
  { id: 'rose', name: '玫瑰红' },
] as const;
export type AccentColor = (typeof ACCENT_COLORS)[number]['id'];
const ACCENT_STORAGE_KEY = 'yunxiao_ui_accent_color';

function getInitialAccent(): AccentColor {
  try {
    const saved = localStorage.getItem(ACCENT_STORAGE_KEY);
    return ACCENT_COLORS.find((color) => color.id === saved)?.id ?? 'blue';
  } catch {
    return 'blue';
  }
}

const STORAGE_KEY = 'yunxiao_ui_theme_mode';

function getInitialTheme(): UIThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    // Preserve the light/dark preference when upgrading from the original themes.
    if (saved === 'cyber') return 'dark';
    if (saved === 'warm' || saved === 'arcade') return 'light';
  } catch {
    // System appearance remains usable when storage is unavailable.
  }
  return 'system';
}

function applyTheme(mode: UIThemeMode) {
  document.documentElement.setAttribute('data-theme', mode);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute(
    'content', mode === 'system' ? 'light dark' : mode,
  );
}

const initialTheme = getInitialTheme();
applyTheme(initialTheme);
const initialAccent = getInitialAccent();
document.documentElement.setAttribute('data-accent', initialAccent);

interface ThemeStore {
  themeMode: UIThemeMode;
  accentColor: AccentColor;
  setAccentColor: (color: AccentColor) => void;
  setThemeMode: (mode: UIThemeMode) => void;
  cycleTheme: () => void;
}

export const useThemeStore = create<ThemeStore>((set, get) => ({
  themeMode: initialTheme,
  accentColor: initialAccent,
  setAccentColor: (color) => {
    try {
      localStorage.setItem(ACCENT_STORAGE_KEY, color);
    } catch {
      // Accent changes remain available without persistent storage.
    }
    document.documentElement.setAttribute('data-accent', color);
    set({ accentColor: color });
  },
  setThemeMode: (mode) => {
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Theme changes still work for this session when storage is unavailable.
    }
    applyTheme(mode);
    set({ themeMode: mode });
  },
  cycleTheme: () => {
    const order: UIThemeMode[] = ['light', 'dark', 'system'];
    get().setThemeMode(order[(order.indexOf(get().themeMode) + 1) % order.length]);
  },
}));
