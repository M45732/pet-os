import { ApiClientError } from '@pet-agent/api-client';
import type { MessageKey } from '@pet-agent/i18n';
import type { DevicesResponse } from '@pet-agent/protocol';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';
import { Body, Button, Card, Title } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { useDeviceSession } from '../src/lib/device-session';
import { t } from '../src/lib/i18n';
import { useTheme } from '../src/lib/theme';

const OVERVIEW_REFRESH_MS = 30_000;

/** Device overview (criterion 13): roles, manual choice, permissions, disable, unpair. */
export default function DevicesScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const userId = session?.user.id ?? null;
  const device = useDeviceSession(userId);
  const selfId = device.state.deviceId;
  const [data, setData] = useState<DevicesResponse | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const presenceVersion = device.state.presence?.version ?? -1;
  // Secondary devices can go offline or change without moving the pet (no new
  // presence version), so the overview also refreshes on a timer.
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setRefreshTick((n) => n + 1), OVERVIEW_REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  const load = useCallback(async () => {
    if (!api) return;
    setData(await api.listDevices());
  }, []);
  useEffect(() => {
    if (!userId || !api) return;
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
  }, [userId, presenceVersion, refreshTick]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      await load();
      await device.beatNow();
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

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Title>{t('devices.title')}</Title>
      <Body muted>{t('devices.intro')}</Body>
      {device.state.status === 'revoked' && <Body>{t('devices.removed')}</Body>}
      {!data ? (
        <ActivityIndicator />
      ) : (
        <>
          <Card>
            <Body>
              {data.presence.mode === 'manual'
                ? t('devices.modeManual', {
                    name:
                      data.devices.find((d) => d.id === data.presence.manualDeviceId)?.name ?? '',
                  })
                : t('devices.modeAuto')}
            </Body>
            {data.presence.mode === 'manual' && (
              <Button
                label={t('devices.automatic')}
                variant="secondary"
                disabled={busy}
                onPress={() => run(() => client.selectPresence(null))}
              />
            )}
          </Card>
          {data.devices.length === 0 && <Body>{t('devices.noDevices')}</Body>}
          {data.devices.map((d) => (
            <Card key={d.id}>
              <Body>
                {d.role === 'primary' ? '🐾 ' : ''}
                {d.name}
                {d.id === selfId ? ` (${t('devices.thisDevice')})` : ''}
              </Body>
              <Text style={{ color: theme.muted }}>
                {t(`devices.platforms.${d.platform}` as MessageKey)} ·{' '}
                {d.status === 'disabled'
                  ? t('devices.disabled')
                  : d.online
                    ? t('devices.online')
                    : t('devices.offline')}
              </Text>
              {d.capabilities.map((cap) => (
                <View
                  key={cap}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: theme.text, flex: 1 }}>
                    {t(`devices.capabilities.${cap.replace('.', '_')}` as MessageKey)}
                  </Text>
                  <Switch
                    value={d.permissions[cap] === true}
                    disabled={busy}
                    accessibilityLabel={t(
                      `devices.capabilities.${cap.replace('.', '_')}` as MessageKey,
                    )}
                    onValueChange={(v) =>
                      run(() => client.updateDevice(d.id, { permissions: { [cap]: v } }))
                    }
                  />
                </View>
              ))}
              {d.status === 'active' && d.online && data.presence.manualDeviceId !== d.id && (
                <Button
                  label={d.id === selfId ? t('devices.callHere') : t('devices.pinHere')}
                  disabled={busy}
                  onPress={() => run(() => client.selectPresence(d.id))}
                />
              )}
              <Button
                label={d.status === 'active' ? t('devices.disable') : t('devices.enable')}
                variant="secondary"
                disabled={busy}
                onPress={() =>
                  run(() => client.updateDevice(d.id, { enabled: d.status !== 'active' }))
                }
              />
              <Button
                label={
                  confirming === d.id
                    ? t('devices.unpairConfirm', { name: d.name })
                    : t('devices.unpair')
                }
                variant="danger"
                disabled={busy}
                onPress={() => {
                  if (confirming !== d.id) return setConfirming(d.id);
                  setConfirming(null);
                  void run(() => client.revokeDevice(d.id));
                }}
              />
            </Card>
          ))}
        </>
      )}
      {status && <Body muted>{status}</Body>}
    </ScrollView>
  );
}
