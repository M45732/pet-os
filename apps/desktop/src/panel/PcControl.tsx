import { useEffect, useState, type FormEvent } from 'react';
import {
  aiFailureKey,
  aiRun,
  aiStop,
  chooseModel,
  planWithoutAi,
  withEvent,
  type AiFailure,
} from '../lib/chatgpt';
import type { HubState } from '../lib/bridge';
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
import type { DesktopSettings } from '../lib/settings';
import { setRemote } from '../lib/remote';
import type { ChatGptConnection } from './ChatGpt';
import { McpServers } from './McpServers';
import { PcRemote } from './PcRemote';
import { PcTrust } from './PcTrust';

/**
 * PC control prototype (ADR 0028): off by default; `PcTrust` says how often it asks.
 * With a connected ChatGPT plan it also understands free sentences (ADR 0029).
 */
export function PcControl({
  hub,
  settings,
  update,
  chatgpt,
  onBusy,
}: {
  hub: HubState;
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
  chatgpt: ChatGptConnection;
  /** While a wish runs, the ChatGPT account and model stay as they are. */
  onBusy: (busy: boolean) => void;
}) {
  const enabled = settings.pcControl;
  const [status, setStatus] = useState<PcStatus | null>(null);
  const [text, setText] = useState('');
  const [steps, setSteps] = useState<PcStep[]>([]);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [thinking, setThinking] = useState(false);
  /** ChatGPT works on a wish, which can be stopped. */
  const [task, setTask] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [failure, setFailure] = useState<AiFailure | null>(null);
  const model = chatgpt.ready ? chooseModel(chatgpt.models, settings.aiModel) : null;

  useEffect(() => {
    if (!enabled) return;
    void pcStatus().then(setStatus, () => setStatus(null));
  }, [enabled]);

  useEffect(() => onBusy(busy), [busy, onBusy]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    const german = locale === 'de';
    const simple = planWithoutAi(text);
    const plan = simple ? ({ ok: true, steps: simple } as const) : planFromText(text);
    setSteps([]);
    setAnswer(null);
    setFailure(null);
    setUnknown(null);
    if (!simple && model) {
      setBusy(true);
      setTask(true);
      setThinking(true);
      const result = await aiRun(text, model, german, (event) => {
        setThinking(event.kind !== 'step');
        setSteps((all) => withEvent(all, event));
      });
      setTask(false);
      setThinking(false);
      setStopping(false);
      setBusy(false);
      if (result.ok) setAnswer(result.value || null);
      else {
        setFailure(result.failure);
        await chatgpt.refresh();
      }
      return;
    }
    if (!plan.ok) return setUnknown(plan.clause);
    setBusy(true);
    try {
      await runPlan(plan.steps, (action) => pcRun(action, german), setSteps);
    } finally {
      setBusy(false);
    }
  };

  const stop = () => {
    setStopping(true);
    void aiStop();
  };

  return (
    <section className="card">
      <h2>{t('desktop.pc.title')}</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            // Switched off, the Stop button is gone too.
            if (task && !e.target.checked) stop();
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
            <div className="pc-buttons">
              <button className="btn" disabled={busy || !text.trim()}>
                {t('desktop.pc.run')}
              </button>
              {task && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={stopping}
                  onClick={stop}
                >
                  {t('desktop.ai.stop')}
                </button>
              )}
            </div>
          </form>
          <div role="status" aria-live="polite">
            {unknown !== null && (
              <p>
                {t('desktop.pc.notUnderstood', { clause: unknown })}{' '}
                {!chatgpt.ready && t('desktop.ai.hint')}
              </p>
            )}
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
            {thinking && <p className="muted small">{t('desktop.ai.thinking')}</p>}
            {answer && <p className="pc-answer">{answer}</p>}
            {failure && <p>{t(aiFailureKey(failure))}</p>}
          </div>
        </>
      )}
    </section>
  );
}
