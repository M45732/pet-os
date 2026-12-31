import { useCallback, useEffect, useState } from 'react';
import {
  aiFailureKey,
  aiModels,
  aiSignIn,
  aiSignOut,
  aiStatus,
  aiStop,
  aiUsage,
  chooseModel,
  type AiFailure,
  type AiModel,
  type AiStatus,
} from '../lib/chatgpt';
import { t } from '../lib/i18n';
import type { DesktopSettings } from '../lib/settings';

/** The ChatGPT connection of this PC, shared by the card and the input. */
export function useChatGpt(enabled: boolean) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [models, setModels] = useState<AiModel[]>([]);
  const [failure, setFailure] = useState<AiFailure | null>(null);
  const ready = status?.signed_in === true && status.plan;

  const refresh = useCallback(async () => {
    const now = await aiStatus();
    setStatus(now.ok ? now.value : null);
  }, []);
  const loadModels = useCallback(async () => {
    const list = await aiModels();
    if (list.ok) setModels(list.value);
    else {
      setFailure(list.failure);
      // The session or the plan permission may be gone.
      await refresh();
    }
  }, [refresh]);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);
  useEffect(() => {
    if (enabled && ready) void loadModels();
  }, [enabled, ready, loadModels]);

  return { status, models, ready, failure, setFailure, setStatus, setModels, refresh, loadModels };
}
export type ChatGptConnection = ReturnType<typeof useChatGpt>;

/** Connect, choose a model, sign out (ADR 0029, OpenAI's UI guidelines). */
export function ChatGpt({
  chatgpt,
  settings,
  update,
  running,
  replies,
  setReplies,
}: {
  chatgpt: ChatGptConnection;
  settings: DesktopSettings;
  update: (patch: Partial<DesktopSettings>) => void;
  running: boolean;
  /** Chat replies on this PC; null while there is no chat (signed out, no pet). */
  replies: { on: boolean; busy: boolean } | null;
  setReplies: (on: boolean) => void;
}) {
  const { status, models, ready, failure, setFailure, setStatus, setModels } = chatgpt;
  const [waiting, setWaiting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);

  const signIn = async (other: boolean) => {
    setFailure(null);
    setUnconfirmed(false);
    setWaiting(true);
    const result = await aiSignIn(other);
    setWaiting(false);
    if (!result.ok) return setFailure(result.failure);
    setModels([]);
    setStatus(result.value);
    if (!result.value.plan) setFailure('no_plan_access');
  };
  const signOut = async () => {
    setFailure(null);
    const result = await aiSignOut();
    if (!result.ok) return setFailure(result.failure);
    setUnconfirmed(!result.value);
    setModels([]);
    await chatgpt.refresh();
  };

  return (
    <section className="card chatgpt">
      <h2>{t('desktop.ai.title')}</h2>
      {!ready && <p className="muted small">{t('desktop.ai.offer')}</p>}
      {status && !ready && !waiting && (
        <p className="row">
          <button className="btn" onClick={() => void signIn(false)}>
            {t('desktop.ai.connect')}
          </button>
          {(status.email || failure === 'other_account') && (
            <button className="link small" onClick={() => void signIn(true)}>
              {t('desktop.ai.otherAccount')}
            </button>
          )}
        </p>
      )}
      {waiting && (
        <p className="row small">
          {t('desktop.ai.waiting')}
          <button className="link" onClick={() => void aiStop()}>
            {t('desktop.ai.cancel')}
          </button>
        </p>
      )}
      {ready && !settings.aiWelcomed && (
        <div className="notice">
          <strong>{t('desktop.ai.welcomeTitle')}</strong>
          <p className="small">{t('desktop.ai.welcome')}</p>
          <button className="btn" onClick={() => update({ aiWelcomed: true })}>
            {t('desktop.ai.gotIt')}
          </button>
        </div>
      )}
      {ready && (
        <>
          <p className="row small">
            <span>{t('desktop.ai.using')}</span>
            <button className="link" onClick={() => void aiUsage()}>
              {t('desktop.ai.manage')}
            </button>
          </p>
          {models.length > 0 && (
            <label className="row small">
              {t('desktop.ai.model')}
              <select
                value={chooseModel(models, settings.aiModel) ?? ''}
                disabled={running}
                onChange={(e) => update({ aiModel: e.target.value })}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {replies && (ready || replies.on) && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={replies.on}
              disabled={replies.busy}
              onChange={(e) => setReplies(e.target.checked)}
            />
            {t('desktop.ai.replies')}
          </label>
          <p className="muted small">{t('desktop.ai.repliesHint')}</p>
        </>
      )}
      {status?.signed_in && !waiting && (
        <p className="row small">
          {status.email && <span className="muted">{status.email}</span>}
          <button className="link" disabled={running} onClick={() => void signOut()}>
            {t('desktop.ai.signOut')}
          </button>
        </p>
      )}
      <div role="status" aria-live="polite">
        {unconfirmed && <p className="small">{t('desktop.ai.unconfirmed')}</p>}
        {failure && (
          <p className="row small">
            <span>{t(aiFailureKey(failure))}</span>
            {failure === 'limit' && (
              <button className="btn" onClick={() => void aiUsage()}>
                {t('desktop.ai.manage')}
              </button>
            )}
            {ready && models.length === 0 && (
              <button
                className="link"
                onClick={() => {
                  setFailure(null);
                  void chatgpt.loadModels();
                }}
              >
                {t('desktop.ai.retry')}
              </button>
            )}
          </p>
        )}
      </div>
    </section>
  );
}
