import type { MessageKey } from '@pet-agent/i18n';
import { useEffect, useState } from 'react';
import {
  onAutostartChanged,
  readAutostart,
  setAutostart as setAutostartEnabled,
} from '../lib/autostart';
import { t } from '../lib/i18n';
import {
  LANGUAGES,
  PERFORMANCE_MODES,
  THEMES,
  type DesktopSettings,
  type PetSize,
} from '../lib/settings';

/** Languages are called by their own name, like on the web. */
const LANGUAGE_NAME: Partial<Record<DesktopSettings['language'], string>> = {
  de: 'Deutsch',
  en: 'English',
};

const SIZE_LABEL: Record<PetSize, MessageKey> = {
  small: 'desktop.size.small',
  medium: 'desktop.size.medium',
  large: 'desktop.size.large',
};

/** Settings of this app on this PC. */
export function AppSettings({
  settings,
  update,
}: {
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
}) {
  const [autostart, setAutostart] = useState<boolean | null>(null);
  useEffect(() => {
    void readAutostart().then(setAutostart);
    const un = onAutostartChanged(setAutostart);
    return () => void un.then((f) => f());
  }, []);

  return (
    <section className="card">
      <h2>{t('desktop.settings')}</h2>
      <label className="setting">
        {t('nav.theme')}
        <select
          value={settings.theme}
          onChange={(e) => update({ theme: e.target.value as DesktopSettings['theme'] })}
        >
          {THEMES.map((theme) => (
            <option key={theme} value={theme}>
              {t(`theme.${theme}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="setting">
        {t('nav.language')}
        <select
          value={settings.language}
          onChange={(e) => update({ language: e.target.value as DesktopSettings['language'] })}
        >
          {LANGUAGES.map((id) => (
            <option key={id} value={id}>
              {LANGUAGE_NAME[id] ?? t('theme.system')}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.alwaysOnTop}
          onChange={(e) => update({ alwaysOnTop: e.target.checked })}
        />
        {t('desktop.alwaysOnTop')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.clickThrough}
          onChange={(e) => update({ clickThrough: e.target.checked })}
        />
        {t('desktop.clickThrough')}
      </label>
      <p className="muted small">{t('desktop.clickThroughHint')}</p>
      <label className="check">
        <input
          type="checkbox"
          checked={autostart ?? false}
          disabled={autostart === null}
          onChange={(e) => void setAutostartEnabled(e.target.checked)}
        />
        {t('desktop.autostart')}
      </label>
      <fieldset>
        <legend>{t('desktop.performance.title')}</legend>
        {PERFORMANCE_MODES.map((mode) => (
          <label key={mode} className="check">
            <input
              type="radio"
              name="performance"
              checked={settings.performance === mode}
              onChange={() => update({ performance: mode })}
            />
            {t(`desktop.performance.${mode}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('desktop.size.title')}</legend>
        {(Object.keys(SIZE_LABEL) as PetSize[]).map((size) => (
          <label key={size} className="check">
            <input
              type="radio"
              name="size"
              checked={settings.size === size}
              onChange={() => update({ size })}
            />
            {t(SIZE_LABEL[size])}
          </label>
        ))}
      </fieldset>
    </section>
  );
}
