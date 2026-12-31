'use client';
import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { createTranslator, type AppLocale, type MessageKey } from '@pet-agent/i18n';
import type { Capability, DevicesResponse, DeviceView } from '@pet-agent/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Input } from '@/components/ui';
import { SignInCodeCard } from './SignInCodeCard';
import { useDeviceSession } from '@/lib/devices/use-device-session';

const OVERVIEW_REFRESH_MS = 30_000;

interface Props {
  locale: AppLocale;
  userId: string;
}

/** Device overview (plan section 13, criterion 13): roles, permissions, manual choice, unpair. */
export function DevicesManager({ locale, userId }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const api = useMemo(() => createApiClient({ baseUrl: '', getAccessToken: () => null }), []);
  // This page is a device too: it beats while open and knows its own id.
  const session = useDeviceSession(userId, api);
  const selfId = session.state.deviceId;
  const [data, setData] = useState<DevicesResponse | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.listDevices());
    } catch {
      setStatus(t('errors.generic'));
    }
  }, [api, t]);

  // Reload whenever presence changes (the session's heartbeat reports it).
  const presenceVersion = session.state.presence?.version ?? -1;
  // Secondary devices can go offline or change without moving the pet (no new
  // presence version), so the overview also refreshes on a timer.
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setRefreshTick((n) => n + 1), OVERVIEW_REFRESH_MS);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    let cancelled = false;
    api
      .listDevices()
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setStatus(t('errors.generic'));
      });
    return () => {
      cancelled = true;
    };
  }, [api, t, presenceVersion, refreshTick]);

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      await load();
    } catch (err) {
      setStatus(
        err instanceof ApiClientError && err.message === 'device_unavailable'
          ? t('devices.unavailable')
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  }

  if (session.state.status === 'revoked') {
    return (
      <Card>
        <p role="alert">{t('devices.removed')}</p>
      </Card>
    );
  }
  if (!data) return <p className="text-[var(--color-muted)]">{status ?? '…'}</p>;

  const presence = data.presence;
  const manualName = data.devices.find((d) => d.id === presence.manualDeviceId)?.name ?? '';

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <p>
          {presence.mode === 'manual'
            ? t('devices.modeManual', { name: manualName })
            : t('devices.modeAuto')}
        </p>
        {presence.mode === 'manual' && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => run(() => api.selectPresence(null))}
          >
            {t('devices.automatic')}
          </Button>
        )}
      </Card>
      {data.devices.length === 0 && <p>{t('devices.noDevices')}</p>}
      {data.devices.map((d) => (
        <DeviceCard
          key={d.id}
          device={d}
          self={d.id === selfId}
          pinned={presence.manualDeviceId === d.id}
          busy={busy}
          confirming={confirming === d.id}
          t={t}
          locale={locale}
          onRename={(name) => run(() => api.updateDevice(d.id, { name }))}
          onPriority={(priority) => run(() => api.updateDevice(d.id, { priority }))}
          onToggle={() => run(() => api.updateDevice(d.id, { enabled: d.status !== 'active' }))}
          onPermission={(cap, granted) =>
            run(() => api.updateDevice(d.id, { permissions: { [cap]: granted } }))
          }
          onPin={() => run(() => api.selectPresence(d.id))}
          onUnpair={() => {
            if (confirming !== d.id) return setConfirming(d.id);
            setConfirming(null);
            void run(() => api.revokeDevice(d.id));
          }}
        />
      ))}
      <SignInCodeCard api={api} t={t} locale={locale} />
      <Card className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t('devices.pairTitle')}</h2>
        <p className="text-sm text-[var(--color-muted)]">{t('devices.pairIntro')}</p>
        {pairing && (
          <p className="font-mono text-lg">
            {t('devices.pairCode', {
              code: pairing.code,
              time: new Date(pairing.expiresAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </p>
        )}
        <div>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => run(async () => setPairing(await api.createDevicePairingCode()))}
          >
            {t('devices.pairCreate')}
          </Button>
        </div>
      </Card>
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </div>
  );
}

function DeviceCard(props: {
  device: DeviceView;
  self: boolean;
  pinned: boolean;
  busy: boolean;
  confirming: boolean;
  t: ReturnType<typeof createTranslator>;
  locale: AppLocale;
  onRename(name: string): void;
  onPriority(priority: number): void;
  onToggle(): void;
  onPermission(cap: Capability, granted: boolean): void;
  onPin(): void;
  onUnpair(): void;
}) {
  const { device: d, t } = props;
  const role =
    d.role === 'primary'
      ? t('devices.rolePrimary')
      : d.role === 'secondary'
        ? t('devices.roleSecondary')
        : t('devices.roleOffline');
  const seen = d.lastSeenAt
    ? new Date(d.lastSeenAt).toLocaleString(props.locale, {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : t('devices.never');

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {d.name}
          {props.self && (
            <span className="ml-2 text-sm font-normal text-[var(--color-muted)]">
              ({t('devices.thisDevice')})
            </span>
          )}
        </h2>
        <span className="text-sm">
          {d.role === 'primary' ? '🐾 ' : ''}
          {role} · {t(`devices.platforms.${d.platform}` as MessageKey)} ·{' '}
          {d.status === 'disabled'
            ? t('devices.disabled')
            : d.online
              ? t('devices.online')
              : t('devices.offline')}
        </span>
      </div>
      <p className="text-xs text-[var(--color-muted)]">{t('devices.lastSeen', { time: seen })}</p>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {t('devices.rename')}
          <Input
            key={d.name}
            defaultValue={d.name}
            maxLength={50}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== d.name) props.onRename(name);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm" title={t('devices.priorityHint')}>
          {t('devices.priority')}
          <select
            className="rounded-lg border border-[var(--color-border)] bg-transparent px-3 py-2"
            value={d.priority}
            disabled={props.busy}
            onChange={(e) => props.onPriority(Number(e.target.value))}
          >
            {[0, 25, 50, 75, 100].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      </div>

      {d.capabilities.length > 0 && (
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 font-medium">{t('devices.permissions')}</legend>
          {d.capabilities.map((cap) => (
            <label key={cap} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={d.permissions[cap] === true}
                disabled={props.busy}
                onChange={(e) => props.onPermission(cap, e.target.checked)}
              />
              {t(`devices.capabilities.${cap.replace('.', '_')}` as MessageKey)}
            </label>
          ))}
          <p className="text-xs text-[var(--color-muted)]">{t('devices.permissionsHint')}</p>
        </fieldset>
      )}

      <div className="flex flex-wrap gap-2">
        {d.status === 'active' && d.online && !props.pinned && (
          <Button disabled={props.busy} onClick={props.onPin}>
            {props.self ? t('devices.callHere') : t('devices.pinHere')}
          </Button>
        )}
        <Button variant="secondary" disabled={props.busy} onClick={props.onToggle}>
          {d.status === 'active' ? t('devices.disable') : t('devices.enable')}
        </Button>
        <Button variant="danger" disabled={props.busy} onClick={props.onUnpair}>
          {props.confirming ? t('devices.unpairConfirm', { name: d.name }) : t('devices.unpair')}
        </Button>
      </div>
    </Card>
  );
}
