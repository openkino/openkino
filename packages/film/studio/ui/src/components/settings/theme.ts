/**
 * The theme is locked to dark to match OpenKino's desktop tokens, regardless of
 * persisted OpenFilm theme preferences or OS light mode.
 */
export type ThemeMode = 'light' | 'dark' | 'system';

if (typeof document !== 'undefined') {
  document.documentElement.dataset.theme = 'dark';
}

export function setThemeMode(_mode: ThemeMode) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = 'dark';
  }
}

/** The chosen theme and a way to change it; locked to dark in OpenKino. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  return ['dark', setThemeMode];
}
