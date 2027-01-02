import type { MessageKey } from '@pet-agent/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { locale, t } from '../lib/i18n';
import { VOICES, type DesktopSettings, type VoiceChoice } from '../lib/settings';
import {
  downloadVoice,
  removeVoice,
  stopVoiceDownload,
  voiceStatus,
  type VoiceFailure,
  type VoiceStatus,
} from '../lib/voice';

/** First names instead of the file names. */
const NAME: Record<Exclude<VoiceChoice, 'device'>, string> = {
  caro_davy: 'Caro',
  estelle: 'Estelle',
  marius: 'Marius',
  peter_yearsley: 'Peter',
};
const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

/** Reading replies out and the local voice (ADR 0040). Stays mounted for a running download. */
export function VoiceSettings({
  settings,
  update,
  reading,
  test,
  stop,
}: {
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
  reading: boolean;
  test: () => void;
  stop: () => void;
}) {
  const german = locale === 'de';
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [failure, setFailure] = useState<VoiceFailure | null>(null);

  /** The language on screen; it can change while a download or a question to Rust is running. */
  const shown = useRef(german);
  const look = useCallback(async () => {
    const asked = shown.current;
    const found = await voiceStatus(asked).catch(() => null);
    if (asked === shown.current) setStatus(found);
  }, []);
  useEffect(() => {
    shown.current = german;
    void look();
  }, [german, look]);

  async function download() {
    setFailure(null);
    setBytes(0);
    const problem = await downloadVoice(german, setBytes);
    setBytes(null);
    await look();
    if (problem) return setFailure(problem === 'stopped' ? null : problem);
    if (settings.voice === 'device') update({ voice: 'caro_davy' });
  }
  async function remove() {
    stop();
    update({ voice: 'device' });
    setFailure(await removeVoice(german));
    await look();
  }

  const ready = status?.ready ?? false;
  const size = { size: megabytes(status?.bytes ?? 0) };
  return (
    <section className="card">
      <h2>{t('desktop.voice.title')}</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.readAloud}
          onChange={(e) => {
            update({ readAloud: e.target.checked });
            if (!e.target.checked) stop();
          }}
        />
        {t('chat.readAuto')}
      </label>
      <p className="muted small">{t('desktop.voice.hint')}</p>
      <label className="setting">
        {t('desktop.voice.choice')}
        <select
          value={ready ? settings.voice : 'device'}
          onChange={(e) => update({ voice: e.target.value as VoiceChoice })}
        >
          <option value="device">{t('desktop.voice.device')}</option>
          {ready &&
            VOICES.map((id) => (
              <option key={id} value={id}>
                {NAME[id]} ({t('desktop.voice.ai')})
              </option>
            ))}
        </select>
      </label>
      <div className="actions">
        <button className="btn btn-secondary" onClick={reading ? stop : test}>
          {t(reading ? 'chat.readStop' : 'desktop.voice.test')}
        </button>
      </div>

      {status && !status.engine && <p className="muted small">{t('desktop.voice.noEngine')}</p>}
      {status?.engine && (
        <>
          <h2>{t('desktop.voice.localTitle')}</h2>
          <p className="muted small">{t('desktop.voice.localHint')}</p>
          {bytes !== null ? (
            <div className="presence">
              <p role="status">{t('desktop.voice.loading', { done: megabytes(bytes), ...size })}</p>
              <progress
                max={status.bytes}
                value={bytes}
                aria-label={t('desktop.voice.download', size)}
              />
              <button className="btn btn-secondary" onClick={() => void stopVoiceDownload()}>
                {t('chat.cancel')}
              </button>
            </div>
          ) : ready ? (
            <button className="btn btn-secondary" onClick={() => void remove()}>
              {t('desktop.voice.remove', size)}
            </button>
          ) : (
            <button className="btn" onClick={() => void download()}>
              {t('desktop.voice.download', size)}
            </button>
          )}
          <p className="muted small">{t('desktop.voice.credits')}</p>
        </>
      )}
      {failure && (
        <p role="alert" className="status">
          {t(`desktop.voice.failure.${failure}` as MessageKey)}
        </p>
      )}
    </section>
  );
}
