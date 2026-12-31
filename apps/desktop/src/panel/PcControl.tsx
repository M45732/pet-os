import { useEffect, useState } from 'react';
import type { HubState } from '../lib/bridge';
import { locale, t } from '../lib/i18n';
import { pcStatus, type PcStatus } from '../lib/native';
import type { DesktopSettings } from '../lib/settings';
import { setRemote } from '../lib/remote';
import type { ChatGptConnection } from './ChatGpt';
import { McpServers } from './McpServers';
import { PcRemote } from './PcRemote';
import { PcTrust } from './PcTrust';
import type { PcRunner } from './usePcRunner';

/**
 * PC control prototype (ADR 0028): off by default; `PcTrust` says how often it asks.
 * The tasks themselves are typed into the shared input (`Chat`, ADR 0036).
 */
export function PcControl({
  hub,
  settings,
  update,
  chatgpt,
  runner,
}: {
  hub: HubState;
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
  chatgpt: ChatGptConnection;
  runner: PcRunner;
}) {
  const enabled = settings.pcControl;
  const [status, setStatus] = useState<PcStatus | null>(null);
  const busy = runner.run?.busy ?? false;

  useEffect(() => {
    if (!enabled) return;
    void pcStatus().then(setStatus, () => setStatus(null));
  }, [enabled]);

  return (
    <section className="card">
      <h2>{t('desktop.pc.title')}</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            // Switched off, the Stop button is gone too.
            if (runner.run?.stoppable && !e.target.checked) runner.stop();
            if (hub.remote.device && !e.target.checked) void setRemote(null, locale === 'de');
            update({ pcControl: e.target.checked });
          }}
        />
        {t('desktop.pc.enable')}
      </label>
      <p className="muted small">{t('desktop.pc.hint')}</p>
      {enabled && <p className="muted small">{t('desktop.pc.examples')}</p>}
      {enabled && status && !status.supported && <p>{t('desktop.pc.failure.unsupported')}</p>}
      {enabled && status?.supported && (
        <>
          {!status.winapp && <p className="small">{t('desktop.pc.failure.winapp_missing')}</p>}
          <PcTrust level={status.trust} onChange={(trust) => setStatus({ ...status, trust })} />
          <PcRemote hub={hub} update={update} />
          <McpServers ready={chatgpt.ready} busy={busy} />
        </>
      )}
    </section>
  );
}
