import { useEffect, useState, type FormEvent } from 'react';
import { locale, t } from '../lib/i18n';
import { pcRun, pcStatus, type PcStatus } from '../lib/native';
import {
  PC_TEXT_MAX,
  planFromText,
  runPlan,
  stateKey,
  stepLabel,
  type PcStep,
} from '../lib/pc-control';

const WINGET_COMMAND = 'winget install Microsoft.winappcli --source winget';

/** PC control prototype (ADR 0028): off by default, every step asks natively. */
export function PcControl({
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const [status, setStatus] = useState<PcStatus | null>(null);
  const [text, setText] = useState('');
  const [steps, setSteps] = useState<PcStep[]>([]);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const check = () => void pcStatus().then(setStatus, () => setStatus(null));
    check();
    // winapp may be installed while the panel is open.
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [enabled]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    const plan = planFromText(text);
    setSteps([]);
    setUnknown(plan.ok ? null : plan.clause);
    if (!plan.ok) return;
    setBusy(true);
    try {
      await runPlan(plan.steps, (action) => pcRun(action, locale === 'de'), setSteps);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>{t('desktop.pc.title')}</h2>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
        {t('desktop.pc.enable')}
      </label>
      <p className="muted small">{t('desktop.pc.hint')}</p>
      {enabled && <p className="muted small">{t('desktop.pc.examples')}</p>}
      {enabled && status && !status.supported && <p>{t('desktop.pc.failure.unsupported')}</p>}
      {enabled && status?.supported && (
        <>
          {!status.winapp && (
            <p className="small">
              {t('desktop.pc.install')} <code>{WINGET_COMMAND}</code>
            </p>
          )}
          <form onSubmit={(e) => void submit(e)} className="form">
            <label>
              {t('desktop.pc.inputLabel')}
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t('desktop.pc.placeholder')}
                maxLength={PC_TEXT_MAX}
              />
            </label>
            <button className="btn" disabled={busy || !text.trim()}>
              {t('desktop.pc.run')}
            </button>
          </form>
          <div role="status" aria-live="polite">
            {unknown !== null && <p>{t('desktop.pc.notUnderstood', { clause: unknown })}</p>}
            {steps.length > 0 && (
              <ol className="pc-steps">
                {steps.map((step, i) => {
                  const { key, params } = stepLabel(step.action);
                  const done = typeof step.state === 'object' && step.state.ok ? step.state : null;
                  return (
                    <li key={i}>
                      {t(key, params)}
                      <span className="muted small">{t(stateKey(step.state))}</span>
                      {done?.path && <span className="muted small">{done.path}</span>}
                      {done?.preview && (
                        <img
                          className="pc-shot"
                          src={done.preview}
                          alt={t('desktop.pc.screenshotAlt', params)}
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </>
      )}
    </section>
  );
}
