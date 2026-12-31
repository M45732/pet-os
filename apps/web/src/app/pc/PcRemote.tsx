'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { pcReadiness, stepLabel } from '@pet-agent/core';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import type { DeviceView, PcCommandView, PcRemoteStep } from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, Card, Input } from '@/components/ui';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { failureKey, refusalKey } from './text';

interface Props {
  locale: AppLocale;
  petId: string | null;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

/** Fallback next to the realtime hints, and only while something runs. */
const ACTIVE_POLL_MS = 2_500;
const DEVICES_POLL_MS = 30_000;
const isActive = (c: PcCommandView) => c.status === 'pending' || c.status === 'running';

type T = ReturnType<typeof createTranslator>;

/** Operates the user's Windows PC from the browser (ADR 0031). */
export function PcRemote({ locale, petId, supabaseUrl, supabaseAnonKey }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [pcs, setPcs] = useState<DeviceView[] | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [chosen, setChosen] = useState<string | null>(null);
  const [commands, setCommands] = useState<PcCommandView[]>([]);
  const [browser, setBrowser] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  // Answers may overtake each other: an older one never replaces a newer one.
  // Every other answer counts, so a slow connection still gets updates.
  const asked = useRef(0);
  const shown = useRef(0);

  const loadCommands = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const res = await api.listPcCommands();
      if (mine < shown.current) return;
      shown.current = mine;
      setCommands(res.commands);
      setBrowser(res.browser);
    } catch {
      /* the next hint or poll retries */
    }
  }, [api]);
  const loadPcs = useCallback(async () => {
    try {
      const res = await api.listDevices();
      setPcs(res.devices.filter((d) => d.platform === 'windows'));
      setNow(new Date());
    } catch {
      setError('errors.generic');
    }
  }, [api]);

  useEffect(() => {
    const load = () => {
      void loadPcs();
      void loadCommands();
    };
    const first = setTimeout(load, 0);
    const id = setInterval(load, DEVICES_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [loadPcs, loadCommands]);

  const working = commands.some(isActive);
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => void loadCommands(), ACTIVE_POLL_MS);
    return () => clearInterval(id);
  }, [working, loadCommands]);

  useEffect(() => {
    if (!petId) return;
    const supabase = createSupabaseBrowserClient(supabaseUrl, supabaseAnonKey);
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: 'pc.command.changed' }, () => void loadCommands())
        .subscribe();
    });
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [petId, supabaseUrl, supabaseAnonKey, loadCommands]);

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(refusalKey(e instanceof ApiClientError ? e.message : null));
    } finally {
      await loadCommands();
      setBusy(false);
    }
  }

  if (!pcs) return <p className="text-[var(--color-muted)]">{error ? t(error) : '…'}</p>;
  if (pcs.length === 0) {
    return (
      <Card>
        <p>{t('pcRemote.none')}</p>
      </Card>
    );
  }

  const ready = (d: DeviceView) => pcReadiness(d, now);
  const pc = pcs.find((d) => d.id === chosen) ?? pcs.find((d) => ready(d) === 'ready') ?? pcs[0]!;
  const readiness = ready(pc);
  const mine = commands.filter((c) => c.deviceId === pc.id);
  const current = mine[0] && isActive(mine[0]) ? mine[0] : null;
  const recent = current ? mine.slice(1) : mine;

  function submit(e: FormEvent) {
    e.preventDefault();
    const wish = text.trim();
    if (!wish || busy || current) return;
    void run(async () => {
      await api.createPcCommand({ deviceId: pc.id, text: wish });
      setText('');
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-4">
        {pcs.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            {t('pcRemote.pc')}
            <select
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
              value={pc.id}
              onChange={(e) => setChosen(e.target.value)}
            >
              {pcs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p role="status">
          <span aria-hidden>{readiness === 'ready' ? '🟢 ' : '⚪ '}</span>
          {t(`pcRemote.${readiness}`, { name: pc.name })}
        </p>
        {readiness === 'ready' && (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              {t('pcRemote.input')}
              <Input
                value={text}
                maxLength={500}
                placeholder={t('pcRemote.placeholder')}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <div>
              <Button disabled={busy || current !== null || !text.trim()}>
                {t('pcRemote.send')}
              </Button>
            </div>
            <p className="text-sm text-[var(--color-muted)]">{t('pcRemote.hint')}</p>
          </form>
        )}
        {error && <p role="alert">{t(error)}</p>}
      </Card>

      {mine[0]?.failure === 'browser_new' && browser && (
        <Card>
          <p role="status">{t('pcRemote.allowBrowser', { code: browser })}</p>
        </Card>
      )}

      {current && (
        <Card className="flex flex-col gap-4">
          <CommandHead command={current} t={t} />
          <Steps steps={current.steps} t={t} />
          {current.question && (
            <div
              role="alertdialog"
              aria-labelledby="pc-question"
              className="flex flex-col gap-3 rounded-xl border-2 border-[var(--color-accent)] p-4"
            >
              <h2 id="pc-question" className="font-semibold">
                {t('pcRemote.question')}
              </h2>
              <p className="break-words whitespace-pre-line">{current.question.text}</p>
              <div className="flex gap-3">
                {([true, false] as const).map((approve) => (
                  <Button
                    key={String(approve)}
                    variant={approve ? 'primary' : 'secondary'}
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        api.answerPcCommand(current.id, {
                          questionId: current.question!.id,
                          approve,
                        }),
                      )
                    }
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
              disabled={current.stopping}
              onClick={() => void run(() => api.cancelPcCommand(current.id))}
            >
              {t(current.stopping ? 'pcRemote.stopping' : 'pcRemote.stop')}
            </Button>
          </div>
        </Card>
      )}

      {recent.length > 0 && (
        <Card className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{t('pcRemote.recent')}</h2>
          <ul className="flex flex-col gap-4">
            {recent.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-2 border-t border-[var(--color-border)] pt-3"
              >
                <CommandHead command={c} t={t} />
                <Steps steps={c.steps} t={t} />
                {readiness === 'ready' && !current && (
                  <button
                    type="button"
                    className="self-start text-sm underline"
                    onClick={() => setText(c.text)}
                  >
                    {t('pcRemote.again')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function CommandHead({ command: c, t }: { command: PcCommandView; t: T }) {
  const failure = c.status === 'failed' || c.status === 'expired' ? failureKey(c.failure) : null;
  return (
    <div>
      <p className="font-medium break-words">{c.text}</p>
      <p className="text-sm text-[var(--color-muted)]">{t(`pcRemote.status.${c.status}`)}</p>
      {c.message && <p className="mt-1 break-words">{c.message}</p>}
      {failure && <p className="mt-1">{t(failure)}</p>}
    </div>
  );
}

function Steps({ steps, t }: { steps: PcRemoteStep[]; t: T }) {
  if (steps.length === 0) return null;
  return (
    <ol className="list-decimal pl-5">
      {steps.map(({ action, state }, i) => {
        const { key, params } = stepLabel(action);
        const result: MessageKey =
          state.kind === 'done'
            ? `desktop.pc.outcome.${state.outcome}`
            : state.kind === 'failed'
              ? `desktop.pc.failure.${state.failure}`
              : 'pcRemote.running';
        return (
          <li key={i} className="break-words">
            {t(key, params)}{' '}
            <span className="text-sm text-[var(--color-muted)]">
              {t(result)}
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
