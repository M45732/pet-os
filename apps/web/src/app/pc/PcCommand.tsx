'use client';
import { asksUser, stepLabel } from '@pet-agent/core';
import type { createTranslator } from '@pet-agent/i18n';
import type { PcCommandView, PcRemoteStep } from '@pet-agent/protocol';
import { Button, Card } from '@/components/ui';
import { failureOf, statusKey, stepResultKey } from './text';
import type { Pc } from './usePc';

type T = ReturnType<typeof createTranslator>;

/** What the user has to know or do now: a new browser, steps, a question, stop. */
export function PcNow({ pc, t }: { pc: Pc; t: T }) {
  const { current, browser } = pc;
  return (
    <>
      {pc.commands[0]?.failure === 'browser_new' && browser && (
        <Card>
          <p role="status">{t('pcRemote.allowBrowser', { code: browser })}</p>
        </Card>
      )}
      {current && (
        <Card className="flex flex-col gap-4">
          <CommandHead command={current} t={t} />
          <Steps steps={current.steps} t={t} />
          <PcControls pc={pc} command={current} t={t} />
        </Card>
      )}
    </>
  );
}

/** The open question of the PC with yes and no, and stop. */
export function PcControls({ pc, command, t }: { pc: Pc; command: PcCommandView; t: T }) {
  return (
    <>
      {command.question && (
        <div
          role="alertdialog"
          aria-labelledby="pc-question"
          className="flex flex-col gap-3 rounded-xl border-2 border-[var(--color-accent)] p-4"
        >
          <h2 id="pc-question" className="font-semibold">
            {t('pcRemote.question')}
          </h2>
          <p className="break-words whitespace-pre-line">{command.question.text}</p>
          <div className="flex gap-3">
            {([true, false] as const).map((approve) => (
              <Button
                key={String(approve)}
                variant={approve ? 'primary' : 'secondary'}
                disabled={pc.busy}
                onClick={() => void pc.answer(command, approve)}
              >
                {t(approve ? 'pcRemote.yes' : 'pcRemote.no')}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div>
        {/* Never blocked by another request: stopping must always work. */}
        <Button
          variant="danger"
          disabled={command.stopping}
          onClick={() => void pc.cancel(command)}
        >
          {t(command.stopping ? 'pcRemote.stopping' : 'pcRemote.stop')}
        </Button>
      </div>
    </>
  );
}

export function CommandHead({ command: c, t }: { command: PcCommandView; t: T }) {
  const failure = failureOf(c);
  return (
    <div>
      <p className="font-medium break-words">{c.text}</p>
      <p className="text-sm text-[var(--color-muted)]">{t(statusKey(c))}</p>
      {c.message && <p className="mt-1 break-words">{c.message}</p>}
      {failure && <p className="mt-1">{t(failure)}</p>}
      {asksUser(c) && <p className="mt-1 text-sm">{t('pcRemote.answerInChat')}</p>}
    </div>
  );
}

export function Steps({ steps, t }: { steps: PcRemoteStep[]; t: T }) {
  if (steps.length === 0) return null;
  return (
    <ol className="list-decimal pl-5">
      {steps.map(({ action, state }, i) => {
        const { key, params } = stepLabel(action);
        return (
          <li key={i} className="break-words">
            {t(key, params)}{' '}
            <span className="text-sm text-[var(--color-muted)]">
              {t(stepResultKey(state))}
              {state.kind === 'done' && state.outcome === 'saved' && (
                <> · {t('pcRemote.screenshot')}</>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
