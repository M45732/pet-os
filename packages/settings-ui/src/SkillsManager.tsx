'use client';
import { ApiClientError } from '@pet-agent/api-client';
import { SKILLS } from '@pet-agent/core';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import {
  INTEGRATION_PROVIDERS,
  type ActivityEntry,
  type ApprovalView,
  type InstalledSkillView,
  type IntegrationProvider,
  type IntegrationsResponse,
  type Recurrence,
  type ReminderView,
  type ScheduleView,
  type SkillPermission,
} from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SettingsApi } from './api';
import { Button, Card, Input } from './ui';

interface Props {
  api: SettingsApi;
  locale: AppLocale;
  petName: string;
  /** Set after a successful OAuth round trip (?connected=…). */
  connected?: string | null;
  /** Set after a failed OAuth round trip (?error=…). */
  error?: string | null;
  /** Starts connecting a provider, which needs a browser signed in to the web app. */
  connect: (provider: IntegrationProvider) => Promise<void>;
  /** `connect` continues in another window, so this page stays and catches up on return. */
  inBrowser?: boolean;
}

interface Data {
  skills: InstalledSkillView[];
  integrations: IntegrationsResponse;
  reminders: ReminderView[];
  schedules: ScheduleView[];
  activity: ActivityEntry[];
  approvals: ApprovalView[];
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';
const key = (s: string) => s.replace(/\./g, '_');
const providerLabel = (t: ReturnType<typeof createTranslator>, p: string) =>
  (INTEGRATION_PROVIDERS as readonly string[]).includes(p)
    ? t(`skills.providers.${p as IntegrationProvider}`)
    : p;

/** Skills, connections, reminders, daily briefing and activity log (phase 7). */
export function SkillsManager({
  api,
  locale,
  petName,
  connected,
  error,
  connect,
  inBrowser = false,
}: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(() => {
    if (connected) return t('skills.connectedDone', { provider: providerLabel(t, connected) });
    if (error) return t('skills.connectError', { code: error.slice(0, 40) });
    return null;
  });
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');
  const [recurrence, setRecurrence] = useState<Recurrence>('none');
  const [briefing, setBriefing] = useState({
    enabled: false,
    localTime: '07:30',
    weekdays: [1, 2, 3, 4, 5],
  });

  const fetchAll = useCallback(async (): Promise<Data> => {
    const [skills, integrations, reminders, schedules, activity, agent] = await Promise.all([
      api.listSkills(),
      api.listIntegrations(),
      api.listReminders(),
      api.listSchedules(),
      api.listActivity(),
      api.getAgentOverview(),
    ]);
    return {
      skills,
      integrations,
      reminders,
      schedules,
      activity,
      approvals: agent.approvals.filter((a) => a.state === 'pending' && a.action !== 'memory.save'),
    };
  }, [api]);
  const apply = useCallback((d: Data) => {
    setData(d);
    const b = d.schedules.find((s) => s.kind === 'daily_briefing');
    if (b) setBriefing({ enabled: b.enabled, localTime: b.localTime, weekdays: b.weekdays });
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAll()
      .then((d) => {
        if (!cancelled) apply(d);
      })
      .catch(() => {
        if (!cancelled) setStatus(t('skills.errors.generic'));
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAll, apply, t]);

  // Only the connections: a form the user is filling in stays as it is.
  useEffect(() => {
    if (!inBrowser) return;
    const refresh = () =>
      void api.listIntegrations().then(
        (integrations) => setData((d) => d && { ...d, integrations }),
        () => undefined, // The next return tries again.
      );
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [api, inBrowser]);

  const providerName = (p: string) => providerLabel(t, p);

  function errorText(err: unknown): string {
    if (err instanceof ApiClientError) {
      if (err.message === 'too_many_reminders') return t('skills.errors.too_many_reminders');
      if (err.message === 'time_in_past') return t('skills.errors.time_in_past');
    }
    return t('skills.errors.generic');
  }

  async function run(task: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      apply(await fetchAll());
      if (done) setStatus(done);
      return true;
    } catch (err) {
      setStatus(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || !when) return;
    const ok = await run(() =>
      api.createReminder({
        text: text.trim(),
        dueAt: new Date(when).toISOString(),
        recurrence,
        timezone: browserZone(),
      }),
    );
    if (ok) {
      setText('');
      setWhen('');
      setRecurrence('none');
    }
  }

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  const dayName = (d: number) =>
    // Formatted in UTC like the UTC-midnight date, so ISO 1 is Monday in every browser zone.
    new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
      weekday: 'short',
      timeZone: 'UTC',
    }).format(
      new Date(Date.UTC(2026, 0, 4 + d)), // 2026-01-05 is a Monday
    );

  if (!data) {
    return <Card>{status ?? '…'}</Card>;
  }
  const connectedSet = new Set(
    data.integrations.integrations.filter((i) => i.status === 'active').map((i) => i.provider),
  );

  return (
    <div className="flex flex-col gap-6">
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}

      {data.approvals.length > 0 && (
        <Card>
          <ul className="flex flex-col gap-3">
            {data.approvals.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{a.summary}</span>
                <span className="flex gap-2">
                  <Button
                    disabled={busy}
                    onClick={() => void run(() => api.decideApproval(a.id, 'approve'))}
                  >
                    {t('memories.approve')}
                  </Button>
                  <Button
                    variant="secondary"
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
        <ul className="flex flex-col gap-5">
          {data.skills.map((s) => {
            const m = SKILLS[s.skillId];
            const integration = m.tools.find((tool) => tool.integration)?.integration ?? null;
            return (
              <li key={s.skillId} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-semibold">
                      {t(`skills.catalogue.${s.skillId}.name` as MessageKey)}
                      {s.installed && !s.enabled && (
                        <span className="ml-2 text-sm text-[var(--color-muted)]">
                          ({t('skills.off')})
                        </span>
                      )}
                    </h2>
                    <p className="text-sm text-[var(--color-muted)]">
                      {t(`skills.catalogue.${s.skillId}.description` as MessageKey, {
                        name: petName,
                      })}
                    </p>
                    {integration && !connectedSet.has(integration) && (
                      <p className="text-sm">
                        {t('skills.needs', { integration: providerName(integration) })}
                      </p>
                    )}
                  </div>
                  <span className="flex gap-2">
                    {s.installed && (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void run(() => api.updateSkill(s.skillId, { enabled: !s.enabled }))
                        }
                      >
                        {s.enabled ? t('skills.disable') : t('skills.enable')}
                      </Button>
                    )}
                    <Button
                      variant={s.installed ? 'secondary' : 'primary'}
                      disabled={busy}
                      onClick={() =>
                        void run(() => api.updateSkill(s.skillId, { installed: !s.installed }))
                      }
                    >
                      {s.installed ? t('skills.uninstall') : t('skills.install')}
                    </Button>
                  </span>
                </div>
                {s.installed && m.permissions.length > 0 && (
                  <fieldset className="flex flex-col gap-1 text-sm">
                    <legend className="sr-only">{t('skills.permissionsTitle')}</legend>
                    {m.permissions.map((p: SkillPermission) => (
                      <label key={p} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={s.permissions[p] === true}
                          disabled={busy}
                          onChange={(e) =>
                            void run(() =>
                              api.updateSkill(s.skillId, {
                                permissions: { [p]: e.target.checked },
                              }),
                            )
                          }
                        />
                        {t(`skills.permissions.${key(p)}` as MessageKey)}
                      </label>
                    ))}
                  </fieldset>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <h2 className="mb-1 font-semibold">{t('skills.integrationsTitle')}</h2>
        <p className="mb-3 text-sm text-[var(--color-muted)]">{t('skills.integrationsIntro')}</p>
        <ul className="flex flex-col gap-3">
          {INTEGRATION_PROVIDERS.map((p) => {
            const row = data.integrations.integrations.find((i) => i.provider === p);
            const available = data.integrations.available.includes(p);
            const active = row?.status === 'active';
            return (
              <li key={p} className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {providerName(p)}
                    {active && (
                      <span className="ml-2 text-sm text-[var(--color-muted)]">
                        {t('skills.connected')}
                      </span>
                    )}
                    {row?.status === 'error' && (
                      <span className="ml-2 text-sm">{t('skills.needsAttention')}</span>
                    )}
                  </p>
                  <p className="text-sm text-[var(--color-muted)]">
                    {available ? t(`skills.scopes.${p}`) : t('skills.notConfigured')}
                  </p>
                </div>
                {active ? (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void run(() => api.removeIntegration(p))}
                  >
                    {t('skills.disconnect')}
                  </Button>
                ) : (
                  <Button
                    disabled={busy || !available}
                    onClick={() =>
                      void run(
                        () => connect(p),
                        inBrowser ? t('skills.continueInBrowser') : undefined,
                      )
                    }
                  >
                    {inBrowser ? t('skills.connectInBrowser') : t('skills.connect')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold">{t('skills.remindersTitle')}</h2>
        <form className="mb-4 flex flex-col gap-2" onSubmit={(e) => void addReminder(e)}>
          <label className="text-sm" htmlFor="reminder-text">
            {t('skills.reminderText')}
          </label>
          <Input
            id="reminder-text"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col text-sm">
              {t('skills.reminderWhen')}
              <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </label>
            <select
              aria-label={t('skills.reminderWhen')}
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
              value={recurrence}
              onChange={(e) => setRecurrence(e.target.value as Recurrence)}
            >
              {(['none', 'daily', 'weekly'] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`skills.recurrence.${r}`)}
                </option>
              ))}
            </select>
            <Button type="submit" disabled={busy || !text.trim() || !when}>
              {t('skills.addReminder')}
            </Button>
          </div>
        </form>
        {data.reminders.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">
            {t('skills.noReminders', { name: petName })}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.reminders.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-medium">{r.text}</span>{' '}
                  <span className="text-sm text-[var(--color-muted)]">
                    {fmt(r.dueAt)} · {t(`skills.recurrence.${r.recurrence}`)}
                    {r.source === 'agent' && ` · ${t('skills.byPet', { name: petName })}`}
                    {r.state === 'delivered' && ` · ${t('skills.delivered')}`}
                  </span>
                </span>
                {r.state === 'scheduled' && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void run(() => api.cancelReminder(r.id))}
                  >
                    {t('skills.cancelReminder')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="mb-1 font-semibold">{t('skills.briefingTitle')}</h2>
        <p className="mb-3 text-sm text-[var(--color-muted)]">
          {t('skills.briefingIntro', { name: petName })}
        </p>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () =>
                api.upsertSchedule({
                  kind: 'daily_briefing',
                  localTime: briefing.localTime,
                  timezone: browserZone(),
                  weekdays: briefing.weekdays.length ? briefing.weekdays : [1],
                  enabled: briefing.enabled,
                }),
              t('skills.saved'),
            );
          }}
        >
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={briefing.enabled}
              onChange={(e) => setBriefing({ ...briefing, enabled: e.target.checked })}
            />
            {t('skills.briefingOn')}
          </label>
          <label className="flex flex-col text-sm">
            {t('skills.briefingTime')}
            <Input
              type="time"
              value={briefing.localTime}
              onChange={(e) => setBriefing({ ...briefing, localTime: e.target.value })}
            />
          </label>
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className="mb-1">{t('skills.briefingDays')}</legend>
            {WEEKDAYS.map((d) => (
              <label key={d} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={briefing.weekdays.includes(d)}
                  onChange={(e) =>
                    setBriefing({
                      ...briefing,
                      weekdays: e.target.checked
                        ? [...briefing.weekdays, d].sort()
                        : briefing.weekdays.filter((x) => x !== d),
                    })
                  }
                />
                {dayName(d)}
              </label>
            ))}
          </fieldset>
          {data.schedules[0]?.nextRunAt && data.schedules[0].enabled && (
            <p className="text-sm text-[var(--color-muted)]">
              {t('skills.briefingNext', { time: fmt(data.schedules[0].nextRunAt) })}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {t('skills.save')}
          </Button>
        </form>
      </Card>

      <Card>
        <h2 className="mb-1 font-semibold">{t('skills.activityTitle')}</h2>
        <p className="mb-3 text-sm text-[var(--color-muted)]">
          {t('skills.activityIntro', { name: petName })}
        </p>
        {data.activity.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">{t('skills.noActivity')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.activity.map((a) => {
              const m = a.metadata as Record<string, unknown>;
              const tool = String(m.tool ?? m.action ?? m.provider ?? a.targetType ?? '');
              return (
                <li key={a.id}>
                  <span className="text-[var(--color-muted)]">{fmt(a.createdAt)}</span>{' '}
                  {t(`skills.actions.${key(a.action)}` as MessageKey, { tool })}
                  {typeof m.outcome === 'string' && m.outcome !== 'ok' && (
                    <span className="text-[var(--color-muted)]"> ({m.outcome})</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
