'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import type { ApprovalView, MemoryView } from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card } from '@/components/ui';

interface Props {
  locale: AppLocale;
  petId: string;
  petName: string;
}

/** View, correct and delete memories (criterion 10); approve model suggestions (criterion 12). */

const SAVE_POLL_MS = 2_000;
const MAX_SAVE_POLLS = 60;
export function MemoriesManager({ locale, petId, petName }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [memories, setMemories] = useState<MemoryView[]>([]);
  const [approvals, setApprovals] = useState<ApprovalView[]>([]);
  const [draft, setDraft] = useState('');
  const [allowSensitive, setAllowSensitive] = useState(false);
  const [editing, setEditing] = useState<{
    id: string;
    text: string;
    allowSensitive: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // Approved suggestions are saved by the worker: refresh until their tasks finish.
  const [awaiting, setAwaiting] = useState<string[]>([]);

  // Task state first, memories after: a save seen as finished is then in the list.
  const fetchAll = useCallback(async () => {
    const agent = await api.getAgentOverview();
    const mem = await api.listMemories();
    return [mem, agent] as const;
  }, [api]);
  const apply = useCallback(([mem, agent]: Awaited<ReturnType<typeof fetchAll>>) => {
    setMemories(mem);
    setApprovals(agent.approvals.filter((a) => a.state === 'pending'));
    // Only a task seen finished is done; one outside the recent list keeps polling
    // (bounded by MAX_SAVE_POLLS).
    const done = new Set(
      agent.tasks
        .filter((x) => ['completed', 'failed', 'cancelled'].includes(x.state))
        .map((x) => x.id),
    );
    setAwaiting((ids) =>
      ids.some((id) => done.has(id)) ? ids.filter((id) => !done.has(id)) : ids,
    );
  }, []);
  const load = useCallback(async () => apply(await fetchAll()), [apply, fetchAll]);

  useEffect(() => {
    let cancelled = false;
    fetchAll()
      .then((res) => {
        if (!cancelled) apply(res);
      })
      .catch(() => {
        if (!cancelled) setStatus(t('errors.generic'));
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAll, apply, t]);

  useEffect(() => {
    if (awaiting.length === 0) return;
    let polls = 0;
    const timer = setInterval(() => {
      if (++polls > MAX_SAVE_POLLS) {
        setAwaiting([]);
        return;
      }
      fetchAll()
        .then(apply)
        .catch(() => undefined);
    }, SAVE_POLL_MS);
    return () => clearInterval(timer);
  }, [awaiting.length, fetchAll, apply]);

  function errorText(err: unknown): string {
    if (err instanceof ApiClientError) {
      if (err.message === 'memory_secret') return t('memories.errors.secret');
      if (err.message === 'memory_sensitive_without_consent') {
        return t('memories.errors.sensitive', { name: petName });
      }
    }
    return t('memories.errors.generic');
  }

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      await load();
      return true;
    } catch (err) {
      setStatus(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if (!content) return;
    const ok = await run(() =>
      api.createMemory({
        petId,
        kind: 'semantic',
        content,
        allowSensitive: allowSensitive || undefined,
      }),
    );
    if (ok) {
      setDraft('');
      setAllowSensitive(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {approvals.length > 0 && (
        <Card>
          <h2 className="mb-3 font-semibold">{t('memories.approvalsTitle', { name: petName })}</h2>
          <ul className="flex flex-col gap-3">
            {approvals.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{a.summary}</span>
                <span className="flex gap-2">
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setAwaiting((ids) => [...ids, a.taskId]);
                      void run(() => api.decideApproval(a.id, 'approve'));
                    }}
                  >
                    {t('memories.approve')}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void run(() => api.decideApproval(a.id, 'reject'))}
                  >
                    {t('memories.reject')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <form className="flex flex-col gap-2" onSubmit={(e) => void add(e)}>
          <label className="font-semibold" htmlFor="memory-new">
            {t('memories.add')}
          </label>
          <textarea
            id="memory-new"
            className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
            rows={2}
            maxLength={500}
            value={draft}
            placeholder={t('memories.placeholder', { name: petName })}
            onChange={(e) => setDraft(e.target.value)}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={allowSensitive}
              onChange={(e) => setAllowSensitive(e.target.checked)}
            />
            {t('memories.allowSensitive')}
          </label>
          <div>
            <Button type="submit" disabled={busy || draft.trim() === ''}>
              {t('memories.save')}
            </Button>
          </div>
        </form>
      </Card>

      {status && (
        <p role="alert" className="text-[var(--color-danger)]">
          {status}
        </p>
      )}

      <Card>
        {memories.length === 0 ? (
          <p className="text-[var(--color-muted)]">{t('memories.empty')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-[var(--color-border)]">
            {memories.map((m) => (
              <li key={m.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap gap-2 text-xs text-[var(--color-muted)]">
                  <span>{t(`memories.kinds.${m.kind}`)}</span>
                  <span>·</span>
                  <span>{t(`memories.source.${m.source}`, { name: petName })}</span>
                  {m.sensitivity === 'sensitive' && (
                    <>
                      <span>·</span>
                      <span>{t('memories.sensitive')}</span>
                    </>
                  )}
                  {m.expiresAt && (
                    <>
                      <span>·</span>
                      <span>
                        {t('memories.expires', {
                          date: new Date(m.expiresAt).toLocaleDateString(locale),
                        })}
                      </span>
                    </>
                  )}
                </div>
                {editing?.id === m.id ? (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(() =>
                        api.updateMemory(m.id, {
                          content: editing.text,
                          allowSensitive: editing.allowSensitive || undefined,
                        }),
                      ).then((ok) => ok && setEditing(null));
                    }}
                  >
                    <textarea
                      aria-label={t('memories.edit')}
                      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
                      rows={2}
                      maxLength={500}
                      value={editing.text}
                      onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                    />
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={editing.allowSensitive}
                        onChange={(e) =>
                          setEditing({ ...editing, allowSensitive: e.target.checked })
                        }
                      />
                      {t('memories.allowSensitive')}
                    </label>
                    <div>
                      <Button type="submit" disabled={busy || editing.text.trim() === ''}>
                        {t('memories.save')}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <p className="whitespace-pre-wrap">{m.content}</p>
                )}
                <div className="flex gap-2">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      setEditing({
                        id: m.id,
                        text: m.content,
                        allowSensitive: m.sensitivity === 'sensitive',
                      })
                    }
                  >
                    {t('memories.edit')}
                  </Button>
                  <Button disabled={busy} onClick={() => void run(() => api.deleteMemory(m.id))}>
                    {t('memories.delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
