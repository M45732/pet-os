import { useState } from 'react';
import type { HubState } from '../lib/bridge';
import { aiStop } from '../lib/chatgpt';
import { locale, t } from '../lib/i18n';
import { setRemote } from '../lib/remote';
import type { DesktopSettings } from '../lib/settings';

/** Commands from the web app (ADR 0031). Rust keeps the switch and asks natively before it is on. */
export function PcRemote({
  hub,
  update,
}: {
  hub: HubState;
  update: (patch: Partial<DesktopSettings>) => void;
}) {
  const { remote } = hub;
  const { deviceId } = hub.presence;
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const ready = hub.auth === 'signedIn' && deviceId !== null;
  const on = ready && remote.device === deviceId;

  const change = async (wanted: boolean) => {
    setFailed(false);
    setAsking(wanted);
    // Before asking: the pet window hears of the yes at once.
    update({ pcRemoteGrant: wanted });
    const result = await setRemote(wanted ? deviceId : null, locale === 'de');
    if (result !== 'ok') update({ pcRemoteGrant: false });
    setAsking(false);
    setFailed(result === 'failed');
  };

  return (
    <fieldset className="pc-trust" disabled={asking}>
      <legend>{t('desktop.pc.remote.title')}</legend>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          disabled={!on && (!ready || !remote.available)}
          onChange={(e) => void change(e.target.checked)}
        />
        {t('desktop.pc.remote.enable')}
      </label>
      <p className="muted small">
        {t(
          !ready
            ? 'desktop.pc.remote.signIn'
            : remote.available
              ? 'desktop.pc.remote.hint'
              : 'desktop.pc.remote.unavailable',
        )}
      </p>
      <div role="status" aria-live="polite">
        {asking && <p className="small">{t('desktop.pc.trust.asking')}</p>}
        {failed && <p className="small">{t('desktop.pc.remote.failed')}</p>}
        {remote.running !== null && (
          <>
            <p>{t('desktop.pc.remote.running', { text: remote.running })}</p>
            <button type="button" className="btn btn-secondary" onClick={() => void aiStop()}>
              {t('desktop.ai.stop')}
            </button>
          </>
        )}
      </div>
    </fieldset>
  );
}
