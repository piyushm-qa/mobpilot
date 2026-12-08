export type ThemePref = 'dark' | 'light' | 'system';

const KEY = 'mobpilot.theme';

/** Light is the default. A theme someone picked in Settings is kept. */
export function themePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(pref: ThemePref = themePref()): void {
  const dark = pref === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : pref === 'dark';
  document.documentElement.dataset['theme'] = dark ? 'dark' : 'light';
  // The title bar is drawn by the OS, not by this page: tell the main process too.
  window.mobpilot?.setNativeTheme?.(pref);
}

export function setTheme(pref: ThemePref): void {
  try { localStorage.setItem(KEY, pref); } catch { /* private mode */ }
  applyTheme(pref);
}
