'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import type { BillingOverview, PaidPlanId, PlanId } from '@pet-agent/protocol';
import { useEffect, useMemo, useState } from 'react';
import { Button, Card } from '@/components/ui';

interface Props {
  locale: AppLocale;
  checkout: 'done' | 'cancelled' | null;
}

export function BillingManager({ locale, checkout }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  const [data, setData] = useState<BillingOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(
    checkout === 'done'
      ? t('billing.checkoutDone')
      : checkout === 'cancelled'
        ? t('billing.checkoutCancelled')
        : null,
  );

  useEffect(() => {
    let cancelled = false;
    api
      .getBilling()
      .then((b) => {
        if (!cancelled) setData(b);
      })
      .catch(() => {
        if (!cancelled) setStatus(t('errors.generic'));
      });
    return () => {
      cancelled = true;
    };
  }, [api, t]);

  const planName = (p: PlanId) => t(`billing.plans.${p}` as MessageKey);
  const money = (micro: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(micro / 1_000_000);
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' });

  async function go(call: () => Promise<string>) {
    setBusy(true);
    setStatus(null);
    try {
      window.location.assign(await call());
    } catch (err) {
      setStatus(
        err instanceof ApiClientError && err.code === 'unavailable'
          ? t('billing.notConfigured')
          : err instanceof ApiClientError && err.message === 'already_subscribed'
            ? t('billing.changeInPortal')
            : t('errors.generic'),
      );
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <p role="status" className="text-sm text-[var(--color-muted)]">
        {status ?? '…'}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <p role="status" aria-live="polite" className="min-h-5 text-sm">
        {status}
      </p>
      <Card>
        <h2 className="mb-2 font-semibold">
          {t('billing.current', { plan: planName(data.plan) })}
        </h2>
        {!data.enforced && (
          <p className="mb-2 text-sm text-[var(--color-muted)]">{t('billing.notEnforced')}</p>
        )}
        <ul className="flex flex-col gap-1 text-sm">
          {data.entitlements.map((e) => (
            <li key={`${e.source}:${e.updatedAt}`}>
              {planName(e.plan)} · {t(`billing.sources.${e.source}` as MessageKey)} ·{' '}
              {t(`billing.statuses.${e.status}` as MessageKey)}
              {e.currentPeriodEnd &&
                ` · ${t('billing.activeUntil', { date: date(e.currentPeriodEnd) })}`}
            </li>
          ))}
        </ul>
        {data.hasCustomer && data.webCheckout && (
          <Button
            variant="secondary"
            className="mt-3"
            disabled={busy}
            onClick={() => void go(() => api.openBillingPortal())}
          >
            {t('billing.manage')}
          </Button>
        )}
        {data.webSubscription && data.webCheckout && (
          <p className="mt-2 text-xs text-[var(--color-muted)]">{t('billing.changeInPortal')}</p>
        )}
        <p className="mt-3 text-xs text-[var(--color-muted)]">{t('billing.storeHint')}</p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        {data.plans.map((p) => (
          <Card
            key={p.id}
            className={p.id === data.plan ? 'ring-2 ring-[var(--color-accent)]' : ''}
          >
            <h3 className="mb-2 font-semibold">{planName(p.id)}</h3>
            <p className="text-sm">
              {t('billing.aiPerDay', { amount: money(p.limits.dailyAiMicroUsd) })},{' '}
              {t('billing.aiPerMonth', { amount: money(p.limits.monthlyAiMicroUsd) })}
            </p>
            <ul className="mt-2 flex flex-col gap-1 text-sm text-[var(--color-muted)]">
              {p.limits.features.map((f) => (
                <li key={f}>✓ {t(`billing.features.${f}` as MessageKey)}</li>
              ))}
            </ul>
            {p.id !== 'free' && p.id !== data.plan && data.webCheckout && !data.webSubscription && (
              <Button
                className="mt-3"
                disabled={busy}
                onClick={() => void go(() => api.startCheckout(p.id as PaidPlanId))}
              >
                {t('billing.choose', { plan: planName(p.id) })}
              </Button>
            )}
          </Card>
        ))}
      </div>
      {!data.webCheckout && (
        <p className="text-sm text-[var(--color-muted)]">{t('billing.notConfigured')}</p>
      )}
      <p className="text-xs text-[var(--color-muted)]">{t('billing.deleteHint')}</p>
    </div>
  );
}
