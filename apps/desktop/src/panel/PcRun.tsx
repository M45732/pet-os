import { t } from '../lib/i18n';
import { stateKey, stepLabel } from '../lib/pc-control';
import type { PcRunner } from './usePcRunner';

/** A PC task inside the conversation: steps, screenshots, last words, stop. */
export function PcRun({ runner: { run, stop } }: { runner: PcRunner }) {
  if (!run) return null;
  return (
    <>
      {!run.fromChat && <div className="chat-message chat-user">{run.text}</div>}
      <div className="chat-message chat-pet">
        <span className="chat-marker">{t('desktop.pc.atPc')}</span>
        {run.steps.length > 0 && (
          <ol className="pc-steps">
            {run.steps.map((step, i) => {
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
        {run.thinking && <p className="muted small">{t('desktop.ai.thinking')}</p>}
        {run.result && <p className="pc-answer">{run.result}</p>}
        {run.stoppable && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={run.stopping}
            onClick={stop}
          >
            {t('desktop.ai.stop')}
          </button>
        )}
      </div>
    </>
  );
}
