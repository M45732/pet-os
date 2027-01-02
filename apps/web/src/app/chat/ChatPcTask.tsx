import { PcTask } from '@pet-agent/chat-ui/pc';
import { asksUser, canTryOtherwise, stepLabel } from '@pet-agent/core';
import type { Translator } from '@pet-agent/i18n';
import type { PcCommandView } from '@pet-agent/protocol';
import { PcControls } from '../pc/PcCommand';
import { failureOf, statusKey, stepResultKey } from '../pc/text';
import type { Pc } from '../pc/usePc';

/** A command to the PC inside the conversation (ADR 0041). */
export function ChatPcTask({
  command: c,
  fromChat,
  newest,
  pc,
  again,
  t,
}: {
  command: PcCommandView;
  /** Its text is a chat message already. */
  fromChat: boolean;
  /** Only the last one still says what to do next. */
  newest: boolean;
  pc: Pc;
  again: (text: string) => void;
  t: Translator;
}) {
  const busy = c.status === 'pending' || c.status === 'running';
  const asks = asksUser(c);
  const failure = failureOf(c);
  const newBrowser = newest && c.failure === 'browser_new';
  const hint = !newest
    ? null
    : asks
      ? t('desktop.pc.answerHere')
      : failure && canTryOtherwise(c.failure)
        ? t('desktop.pc.whatNow')
        : newBrowser && pc.browser
          ? t('pcRemote.allowBrowser', { code: pc.browser })
          : null;
  return (
    <PcTask
      t={t}
      text={fromChat ? null : c.text}
      status={t(statusKey(c))}
      busy={busy}
      steps={c.steps.map(({ action, state }) => {
        const { key, params } = stepLabel(action);
        const saved = state.kind === 'done' && state.outcome === 'saved';
        return {
          label: t(key, params),
          result: t(stepResultKey(state)),
          path: saved ? t('pcRemote.screenshot') : null,
        };
      })}
      message={c.message ?? (failure && t(failure))}
      hint={hint}
      asks={(asks && newest) || c.question !== null}
    >
      {busy && <PcControls pc={pc} command={c} t={t} />}
      {newBrowser && pc.readiness === 'ready' && (
        <button
          type="button"
          className="chat-btn chat-btn-plain"
          disabled={pc.busy}
          onClick={() => again(c.text)}
        >
          {t('pcRemote.again')}
        </button>
      )}
    </PcTask>
  );
}
