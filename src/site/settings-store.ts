/** Display settings store shared by the root layout's ThemeSync and ThemeToggle. */
import { createStore } from '@/lib/storage';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type MotionChoice = 'system' | 'reduce';
/** Whether this browser takes part in page-view counting, where a build has it. */
export type PageViewChoice = 'count' | 'off';
export type Settings = { theme: ThemeChoice; motion: MotionChoice; pageViews: PageViewChoice };

const DEFAULT_SETTINGS: Settings = { theme: 'system', motion: 'system', pageViews: 'count' };

export const settingsStore = createStore<Settings>('settings', DEFAULT_SETTINGS, (value) => {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system',
    motion: raw.motion === 'reduce' ? 'reduce' : 'system',
    pageViews: raw.pageViews === 'off' ? 'off' : 'count',
  };
});

/** Applies settings to <html>. Mirrors what the boot script does before paint. */
export function applySettings(settings: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = 'dark';
  if (settings.motion === 'reduce') root.dataset.motion = 'reduce';
  else delete root.dataset.motion;
}
