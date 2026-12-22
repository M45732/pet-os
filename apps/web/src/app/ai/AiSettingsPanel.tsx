'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import {
  TRAITS,
  type AiSettings,
  type PersonalityView,
  type ProvidersResponse,
  type UpdateAiSettingsCommand,
  type Usage,
} from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Input } from '@/components/ui';

interface Props {
  locale: AppLocale;
  petName: string | null;
}

const KILL_KEYS = ['agent', 'autonomous', 'sensors', 'runner'] as const;
const KILL_LABELS = {
  agent: 'ai.killAgent',
  autonomous: 'ai.killAutonomous',
  sensors: 'ai.killSensors',
  runner: 'ai.killRunner',
} as const;
const REQUIRED_CONSENTS = ['ai_processing', 'third_country_transfer'] as const;

/**
 * AI settings (plan 8, 25, 26): kill switches (criterion 21), proactive check-ins,
 * consent, usage and budgets (criterion 15), own keys (BYOK, criterion 18) and
 * personality with reset (plan 8).
 */
export function AiSettingsPanel({ locale, petName }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [providers, setProviders] = useState<ProvidersResponse | null>(null);
  const [personality, setPersonality] = useState<PersonalityView | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [key, setKey] = useState({ provider: '', label: '', apiKey: '', consent: false });
  const name = petName ?? '';
  const usd = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 4,
      }),
    [locale],
  );
  const money = (micro: number) => usd.format(micro / 1_000_000);

  const fetchAll = useCallback(async () => {
    const [s, u, p] = await Promise.all([api.getAiSettings(), api.getUsage(), api.listProviders()]);
    const pers = petName ? await api.getPersonality().catch(() => null) : null;
    return { s, u, p, pers };
  }, [api, petName]);
  const apply = useCallback(({ s, u, p, pers }: Awaited<ReturnType<typeof fetchAll>>) => {
    setSettings(s);
    setUsage(u);
    setProviders(p);
    setPersonality(pers);
    setKey((k) => (k.provider ? k : { ...k, provider: p.available[0]?.id ?? '' }));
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

  async function run(task: () => Promise<unknown>, okText = t('ai.saved')) {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      await load();
      setStatus(okText);
      return true;
    } catch (err) {
      setStatus(
        err instanceof ApiClientError && err.message === 'byok_not_configured'
          ? t('ai.byokUnavailable')
          : t('errors.generic'),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  const update = (patch: UpdateAiSettingsCommand) => run(() => api.updateAiSettings(patch));

  if (!settings) {
    return status ? <p role="alert">{status}</p> : null;
  }
  const consented = REQUIRED_CONSENTS.every((c) => settings.aiConsents.includes(c));
  const activeConnections = providers?.connections.filter((c) => c.status === 'active') ?? [];
  const selectedProvider = providers?.available.find((p) => p.id === key.provider);

  return (
    <div className="flex flex-col gap-6">
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}

      <Card>
        <h2 className="mb-3 font-semibold">{t('ai.killTitle')}</h2>
        <div className="flex flex-col gap-2">
          {KILL_KEYS.map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.killSwitch[k]}
                disabled={busy}
                onChange={(e) =>
                  void update({ killSwitch: { ...settings.killSwitch, [k]: e.target.checked } })
                }
              />
              {t(KILL_LABELS[k])}
            </label>
          ))}
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('ai.consentTitle')}</h2>
        <p className="mb-3 text-sm">{consented ? t('ai.consentGiven') : t('ai.consentMissing')}</p>
        <Button
          disabled={busy}
          onClick={() =>
            void update({
              // Giving keeps other consents (e.g. local models for a runner); withdrawing ends all.
              aiConsents: consented
                ? []
                : [...new Set([...settings.aiConsents, ...REQUIRED_CONSENTS])],
            })
          }
        >
          {consented ? t('ai.consentWithdraw') : t('ai.consentGive')}
        </Button>
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('ai.proactiveTitle')}</h2>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void update({
              proactiveEnabled: f.get('enabled') === 'on',
              proactiveMaxPerDay: Number(f.get('max')),
              quietStart: String(f.get('quietStart')),
              quietEnd: String(f.get('quietEnd')),
              timezone: String(f.get('timezone')),
            });
          }}
        >
          <label className="flex items-center gap-2">
            <input type="checkbox" name="enabled" defaultChecked={settings.proactiveEnabled} />
            {t('ai.proactiveEnabled', { name })}
          </label>
          <label className="flex items-center gap-2">
            {t('ai.proactiveMax')}
            <Input
              type="number"
              name="max"
              min={1}
              max={6}
              defaultValue={settings.proactiveMaxPerDay}
              className="w-20"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="time"
              name="quietStart"
              defaultValue={settings.quietStart}
              aria-label="start"
            />
            <Input type="time" name="quietEnd" defaultValue={settings.quietEnd} aria-label="end" />
            <span className="text-sm text-[var(--color-muted)]">
              {t('ai.quietHours', { start: settings.quietStart, end: settings.quietEnd })}
            </span>
          </div>
          <label className="flex items-center gap-2">
            {t('ai.timezone')}
            <Input name="timezone" defaultValue={settings.timezone} maxLength={64} />
          </label>
          <div>
            <Button type="submit" disabled={busy}>
              {t('memories.save')}
            </Button>
          </div>
        </form>
      </Card>

      {usage && (
        <Card>
          <h2 className="mb-3 font-semibold">{t('ai.usageTitle')}</h2>
          <p>
            {t('ai.usageToday', {
              used: money(usage.todayMicroUsd),
              limit: money(usage.dailyLimitMicroUsd),
            })}
          </p>
          <p>
            {t('ai.usageMonth', {
              used: money(usage.monthMicroUsd),
              limit: money(usage.monthlyLimitMicroUsd),
            })}
          </p>
          <p className="text-sm text-[var(--color-muted)]">
            {t('ai.usageUserPaid', { count: String(usage.userPaidRunsThisMonth) })}
          </p>
        </Card>
      )}

      <Card>
        <h2 className="mb-1 font-semibold">{t('ai.providersTitle')}</h2>
        <p className="mb-3 text-sm text-[var(--color-muted)]">{t('ai.providersIntro')}</p>
        {activeConnections.length > 0 && (
          <ul className="mb-4 flex flex-col gap-2">
            {activeConnections.map((c) => {
              const inUse = settings.providerMode === 'byok' && settings.byokConnectionId === c.id;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.label}</span>
                  <span className="text-sm text-[var(--color-muted)]">
                    {c.provider} {c.keyHint}
                  </span>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void update(
                        inUse
                          ? { providerMode: 'managed', byokConnectionId: null }
                          : { providerMode: 'byok', byokConnectionId: c.id },
                      )
                    }
                  >
                    {inUse ? t('ai.useManaged') : t('ai.useByok')}
                  </Button>
                  <Button disabled={busy} onClick={() => void run(() => api.revokeProvider(c.id))}>
                    {t('ai.revoke')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {providers && providers.available.length === 0 ? (
          <p className="text-sm">{t('ai.byokUnavailable')}</p>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!selectedProvider) return;
              void run(() =>
                api.connectProvider({
                  provider: selectedProvider.id,
                  label: key.label,
                  apiKey: key.apiKey,
                  consents: key.consent ? [...selectedProvider.requiredConsents] : [],
                }),
              ).then(
                (ok) => ok && setKey((k) => ({ ...k, label: '', apiKey: '', consent: false })),
              );
            }}
          >
            <select
              aria-label="provider"
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
              value={key.provider}
              onChange={(e) => setKey({ ...key, provider: e.target.value })}
            >
              {providers?.available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
            <Input
              aria-label={t('ai.providerLabel')}
              placeholder={t('ai.providerLabel')}
              value={key.label}
              maxLength={50}
              onChange={(e) => setKey({ ...key, label: e.target.value })}
            />
            <Input
              aria-label={t('ai.apiKey')}
              placeholder={t('ai.apiKey')}
              type="password"
              autoComplete="off"
              value={key.apiKey}
              onChange={(e) => setKey({ ...key, apiKey: e.target.value })}
            />
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={key.consent}
                onChange={(e) => setKey({ ...key, consent: e.target.checked })}
              />
              <span>
                {t('ai.consentProcessing')} {t('ai.consentTransfer')}
              </span>
            </label>
            <div>
              <Button
                type="submit"
                disabled={
                  busy || !key.consent || key.label.trim() === '' || key.apiKey.trim().length < 8
                }
              >
                {t('ai.connect')}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {personality && (
        <Card>
          <h2 className="mb-3 font-semibold">{t('ai.personalityTitle')}</h2>
          <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2">
            {TRAITS.map((trait) => (
              <div key={trait} className="contents">
                <dt>{t(`ai.traits.${trait}`)}</dt>
                <dd>
                  <meter
                    className="w-full"
                    min={0}
                    max={100}
                    value={personality.traits[trait]}
                    aria-label={t(`ai.traits.${trait}`)}
                  />
                </dd>
                <dd className="text-right tabular-nums">{personality.traits[trait]}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4">
            <Button
              disabled={busy}
              onClick={() =>
                void run(() => api.resetPersonality({ expectedVersion: personality.version }))
              }
            >
              {t('ai.personalityReset')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
