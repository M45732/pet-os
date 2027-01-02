import type { Translator } from '@pet-agent/i18n';
import type { ReactNode } from 'react';

export interface PcTaskStep {
  label: string;
  /** How it went, in words. */
  result: string;
  /** A file the step saved, and its picture. */
  path?: string | null;
  picture?: { src: string; alt: string } | null;
}

export interface PcTaskProps {
  t: Translator;
  /** The user's words, if they are not a chat message anyway. */
  text: string | null;
  /** Running, done, needs an answer … */
  status: string;
  busy: boolean;
  steps: readonly PcTaskStep[];
  /** Last words of the pet, or why it did not work. */
  message: string | null;
  /** What the user can do now. */
  hint?: string | null;
  /** The pet needs the user: stands out. */
  asks: boolean;
  /** Questions and buttons; always in sight. */
  children?: ReactNode;
}

/**
 * A PC task inside the conversation (ADR 0041): one line that unfolds to the
 * steps. What the user has to read or answer never hides in the fold.
 */
export function PcTask({
  t,
  text,
  status,
  busy,
  steps,
  message,
  hint,
  asks,
  children,
}: PcTaskProps) {
  const now = busy ? steps.at(-1)?.label : undefined;
  const line = (
    <>
      <span className="chat-pc-status" role="status">
        {t('desktop.pc.atPc')} · {status}
      </span>
      {steps.length > 0 && (
        <span className="chat-pc-now">{now ?? t('desktop.pc.steps', { count: steps.length })}</span>
      )}
    </>
  );
  return (
    <>
      {text !== null && <div className="chat-message chat-user">{text}</div>}
      <div
        className={`chat-message chat-pet chat-pc${asks ? ' chat-pc-asks' : ''}${busy ? ' chat-pc-busy' : ''}`}
      >
        {steps.length > 0 ? (
          <details>
            <summary>{line}</summary>
            <ol className="chat-pc-steps">
              {steps.map((step, i) => (
                <li key={i}>
                  {step.label}
                  <span className="chat-note">{step.result}</span>
                  {step.path && <span className="chat-note">{step.path}</span>}
                  {step.picture && <img src={step.picture.src} alt={step.picture.alt} />}
                </li>
              ))}
            </ol>
          </details>
        ) : (
          <div className="chat-pc-line">{line}</div>
        )}
        {message && <p>{message}</p>}
        {hint && <p className="chat-note">{hint}</p>}
        {children}
      </div>
    </>
  );
}
