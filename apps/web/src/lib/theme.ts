import type { Theme } from './api';

const KEY = 'pulse-theme';

export function resolveDark(theme: Theme): boolean {
  return theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/** Setzt den Hell-/Dunkelmodus (11.1) und merkt ihn lokal für den ersten Seitenaufbau. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', resolveDark(theme));
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* privater Modus */
  }
}

export function storedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}
