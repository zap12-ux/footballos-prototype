export type Theme = 'dark' | 'light';
const KEY = 'footballos.theme';

export function readTheme(): Theme {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (v === 'light' || v === 'dark') return v;
  } catch {
    /* storage unavailable: fall through to dark */
  }
  return 'dark';
}

export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* ignore */
  }
}
