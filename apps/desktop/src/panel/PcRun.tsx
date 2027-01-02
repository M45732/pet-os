import { PcTask } from '@pet-agent/chat-ui/pc';
import { asksUser, canTryOtherwise } from '@pet-agent/core';
import type { MessageKey } from '@pet-agent/i18n';
import { t } from '../lib/i18n';
import { stateKey, stepLabel } from '../lib/pc-control';
import type { PcRunView } from './usePcRunner';

function statusOf(run: PcRunView): MessageKey {
  if (run.stopping && run.busy) return 'pcRemote.stopping';
  if (run.busy) return run.thinking ? 'desktop.ai.thinking' : 'pcRemote.status.running';
  if (asksUser(run)) return 'desktop.pc.needsAnswer';
  if (run.failure === 'stopped') return 'pcRemote.status.cancelled';
  return run.failure ? 'pcRemote.status.failed' : 'pcRemote.status.completed';
}

/** A PC task given here, inside the conversation (ADR 0041). */
export function PcRun({
  run,
  newest,
  stop,
}: {
  run: PcRunView;
  /** Only the last one still says what to do next. */
  newest: boolean;
  stop: () => void;
}) {
  const asks = newest && asksUser(run);
  return (
    <PcTask
      t={t}
      text={run.fromChat ? null : run.text}
      status={t(statusOf(run))}
      busy={run.busy}
      steps={run.steps.map(({ action, state }) => {
        const { key, params } = stepLabel(action);
        const done = typeof state === 'object' && state.ok ? state : null;
        return {
          label: t(key, params),
          result: t(stateKey(state)),
          path: done?.path ?? null,
          picture: done?.preview
            ? { src: done.preview, alt: t('desktop.pc.screenshotAlt', params) }
            : null,
        };
      })}
      message={run.failure === 'stopped' ? null : run.result}
      hint={
        asks
          ? t('desktop.pc.answerHere')
          : newest && canTryOtherwise(run.failure)
            ? t('desktop.pc.whatNow')
            : null
      }
      asks={asks}
    >
      {run.busy && run.stoppable && (
        <button
          type="button"
          className="chat-btn chat-btn-plain"
          disabled={run.stopping}
          onClick={stop}
        >
          {t('desktop.ai.stop')}
        </button>
      )}
    </PcTask>
  );
}
