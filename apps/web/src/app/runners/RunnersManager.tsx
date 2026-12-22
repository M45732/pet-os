'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import type {
  AiSettings,
  PairingCodeResponse,
  ProviderConsent,
  RuntimeView,
} from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card } from '@/components/ui';

const REFRESH_MS = 30_000;
/** Consents local models need on a runner (provider registry, background execution). */
const LOCAL_CONSENTS: ProviderConsent[] = ['model_licence_responsibility', 'background_execution'];

interface Props {
  locale: AppLocale;
  serverUrl: string;
}

/**
 * Personal Runners (phase 5b, plan section 12, criterion 19): pair with a
 * one-time code, see which runners are online, revoke them, switch replies to
 * the runner and stop all runners with the kill switch.
 */
export function RunnersManager({ locale, serverUrl }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [runtimes, setRuntimes] = useState<RuntimeView[] | null>(null);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [pairing, setPairing] = useState<PairingCodeResponse | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const fetchAll = useCallback(
    async () => ({ r: await api.listRuntimes(), s: await api.getAiSettings() }),
    [api],
  );
  // An expired code is hidden; a new one can be made at any time.
  useEffect(() => {
    if (!pairing) return;
    const id = setTimeout(
      () => setPairing(null),
      Math.max(0, Date.parse(pairing.expiresAt) - Date.now()),
    );
    return () => clearTimeout(id);
  }, [pairing]);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    let cancelled = false;
    fetchAll()
      .then(({ r, s }) => {
        if (cancelled) return;
        setRuntimes(r);
        setSettings(s);
      })
      .catch(() => {
        if (!cancelled) setStatus(t('errors.generic'));
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAll, t, tick]);

  async function run(task: () => Promise<unknown>, okText?: string) {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      const { r, s } = await fetchAll();
      setRuntimes(r);
      setSettings(s);
      if (okText) setStatus(okText);
    } catch (err) {
      const code = err instanceof ApiClientError ? err.message : '';
      setStatus(
        code === 'too_many_pairing_codes'
          ? t('runners.tooManyCodes')
          : code === 'runners are not configured'
            ? t('runners.unavailable')
            : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  }

  const fmt = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
          new Date(iso),
        )
      : t('runners.never');

  if (!runtimes || !settings) return status ? <p role="alert">{status}</p> : null;
  const active = runtimes.filter((r) => r.status === 'active');
  const localAllowed = LOCAL_CONSENTS.every((c) => settings.aiConsents.includes(c));
  const useRunner = settings.providerMode === 'runner';

  return (
    <div className="flex flex-col gap-6">
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}

      <Card>
        <h2 className="mb-3 font-semibold">{t('runners.pairTitle')}</h2>
        <p className="mb-3 text-sm">{t('runners.pairIntro')}</p>
        {pairing && (
          <div className="mb-3 flex flex-col gap-2">
            <p className="font-mono text-2xl tracking-widest" aria-label={t('runners.code')}>
              {pairing.code.slice(0, 4)}-{pairing.code.slice(4)}
            </p>
            <p className="text-sm">{t('runners.codeExpires', { time: fmt(pairing.expiresAt) })}</p>
            <pre className="overflow-x-auto rounded bg-[var(--color-surface-2,#0001)] p-2 text-xs">
              {`pet-runner pair --server ${serverUrl} --code ${pairing.code}`}
            </pre>
          </div>
        )}
        {/* A new code stays possible after the last one expired or paired a runner. */}
        <Button
          disabled={busy || active.length >= 5}
          onClick={() => void run(async () => setPairing(await api.createPairingCode()))}
        >
          {t('runners.createCode')}
        </Button>
        {active.length >= 5 && <p className="mt-2 text-sm">{t('runners.limit')}</p>}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('runners.listTitle')}</h2>
        {runtimes.length === 0 ? (
          <p className="text-sm">{t('runners.none')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {runtimes.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 border-b pb-3 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{r.name}</strong>
                  <span className="text-sm">
                    {r.status === 'revoked'
                      ? t('runners.revoked')
                      : r.online
                        ? t('runners.online')
                        : t('runners.offline')}
                  </span>
                </div>
                <p className="text-sm text-[var(--color-muted)]">
                  {t('runners.details', {
                    mode: t(
                      r.runtimeMode === 'personal_local' ? 'runners.local' : 'runners.remote',
                    ),
                    providers: r.providers.join(', ') || '–',
                    seen: fmt(r.lastSeenAt),
                    key: r.keyFingerprint,
                  })}
                </p>
                {r.status === 'active' && (
                  <div>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        if (confirming !== r.id) return setConfirming(r.id);
                        setConfirming(null);
                        void run(() => api.revokeRuntime(r.id), t('runners.revokedDone'));
                      }}
                    >
                      {confirming === r.id
                        ? t('runners.revokeConfirm', { name: r.name })
                        : t('runners.revoke')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('runners.useTitle')}</h2>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={useRunner}
              disabled={busy}
              onChange={(e) =>
                void run(
                  () =>
                    api.updateAiSettings(
                      e.target.checked
                        ? { providerMode: 'runner', byokConnectionId: null }
                        : { providerMode: 'managed' },
                    ),
                  t('ai.saved'),
                )
              }
            />
            {t('runners.useRunner')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={localAllowed}
              disabled={busy}
              onChange={(e) =>
                void run(
                  () =>
                    api.updateAiSettings({
                      aiConsents: e.target.checked
                        ? [...new Set([...settings.aiConsents, ...LOCAL_CONSENTS])]
                        : settings.aiConsents.filter((c) => !LOCAL_CONSENTS.includes(c)),
                    }),
                  t('ai.saved'),
                )
              }
            />
            {t('runners.localConsent')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.killSwitch.runner}
              disabled={busy}
              onChange={(e) =>
                void run(
                  () =>
                    api.updateAiSettings({
                      killSwitch: { ...settings.killSwitch, runner: e.target.checked },
                    }),
                  t('ai.saved'),
                )
              }
            />
            {t('runners.kill')}
          </label>
        </div>
        {useRunner && active.length === 0 && (
          <p className="mt-2 text-sm">{t('runners.noneActive')}</p>
        )}
      </Card>
    </div>
  );
}
