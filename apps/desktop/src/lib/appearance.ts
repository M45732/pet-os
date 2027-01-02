import { getCurrentWindow } from '@tauri-apps/api/window';
import { locale, setLanguage } from './i18n';
import type { DesktopSettings } from './settings';

/** Theme and language of this window. Call before rendering with new settings. */
export function applyAppearance<S extends Pick<DesktopSettings, 'theme' | 'language'>>(s: S): S {
  setLanguage(s.language);
  const root = document.documentElement;
  root.lang = locale;
  if (root.dataset.theme !== s.theme) {
    root.dataset.theme = s.theme;
    // The title bar follows; the page itself does not depend on it.
    void getCurrentWindow()
      .setTheme(s.theme === 'system' ? null : s.theme)
      .catch(() => undefined);
  }
  return s;
}
