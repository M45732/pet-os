import type { MessageKey } from '@pet-agent/i18n';
import type { Capability } from '@pet-agent/protocol';
import * as Notifications from 'expo-notifications';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { PetSystem } from '../modules/pet-system';
import { Body, Button, Card, Title } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { useDeviceSession } from '../src/lib/device-session';
import { t } from '../src/lib/i18n';
import { nativeCapabilities, refreshSystem } from '../src/lib/system';
import { useTheme } from '../src/lib/theme';

type OsStatus = 'allowed' | 'denied' | 'unavailable';

interface Feature {
  cap: Capability;
  section: 'widget' | 'liveActivity' | 'overlay' | 'notifications' | 'localNotifications';
}

const FEATURES: Feature[] = [
  { cap: 'render.widget', section: 'widget' },
  { cap: 'render.live_activity', section: 'liveActivity' },
  { cap: 'render.overlay', section: 'overlay' },
  { cap: 'sensor.notifications', section: 'notifications' },
  { cap: 'action.show_notification', section: 'localNotifications' },
];

/**
 * What the pet may do on this phone (phase 6): per feature the system status,
 * the device permission (same switch as on the devices screen) and what data
 * it uses. System permissions are only ever granted by the user in Settings.
 */
export default function SystemScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const userId = session?.user.id ?? null;
  const device = useDeviceSession(userId);
  const self = device.state.device;
  const [os, setOs] = useState<Partial<Record<Capability, OsStatus>>>({});
  const [counts, setCounts] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const readOs = useCallback(async () => {
    const available = nativeCapabilities();
    const next: Partial<Record<Capability, OsStatus>> = {};
    next['render.widget'] = available.includes('render.widget') ? 'allowed' : 'unavailable';
    next['render.live_activity'] = available.includes('render.live_activity')
      ? 'allowed'
      : 'unavailable';
    next['render.overlay'] = PetSystem
      ? PetSystem.canDrawOverlays()
        ? 'allowed'
        : 'denied'
      : 'unavailable';
    next['sensor.notifications'] = PetSystem
      ? PetSystem.hasNotificationAccess()
        ? 'allowed'
        : 'denied'
      : 'unavailable';
    try {
      const p = await Notifications.getPermissionsAsync();
      next['action.show_notification'] = p.granted ? 'allowed' : 'denied';
    } catch {
      next['action.show_notification'] = 'unavailable';
    }
    setOs(next);
    if (PetSystem?.hasNotificationAccess()) {
      setCounts(Object.values(PetSystem.notificationCounts()).reduce((a, b) => a + b, 0));
    }
  }, []);

  useEffect(() => {
    void readOs();
    // Coming back from system settings: read the status again.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void readOs();
    });
    return () => sub.remove();
  }, [readOs]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;

  async function setPermission(cap: Capability, value: boolean) {
    if (!self) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.updateDevice(self.id, { permissions: { [cap]: value } });
      await device.beatNow();
    } catch {
      setStatus(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  function systemAction(f: Feature): ReactNode {
    if (os[f.cap] !== 'denied') return null;
    if (f.cap === 'render.overlay' && PetSystem) {
      return (
        <Button
          label={t('system.openSettings')}
          variant="secondary"
          onPress={() => PetSystem?.openOverlaySettings()}
        />
      );
    }
    if (f.cap === 'sensor.notifications' && PetSystem) {
      return (
        <Button
          label={t('system.openSettings')}
          variant="secondary"
          onPress={() => PetSystem?.openNotificationAccessSettings()}
        />
      );
    }
    if (f.cap === 'action.show_notification') {
      return (
        <Button
          label={t('system.localNotifications.allow')}
          variant="secondary"
          onPress={() =>
            void Notifications.requestPermissionsAsync().then(() => {
              refreshSystem();
              return readOs();
            })
          }
        />
      );
    }
    return null;
  }

  const statusLabel: Record<OsStatus, MessageKey> = {
    allowed: 'system.systemAllowed',
    denied: 'system.systemDenied',
    unavailable: 'system.systemUnavailable',
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Body muted>{t('system.intro')}</Body>
      {!self && <Body muted>{t('system.noDevice')}</Body>}
      {status && <Body>{status}</Body>}
      {FEATURES.filter((f) => Platform.OS === 'android' || f.section !== 'overlay').map((f) => {
        const osStatus = os[f.cap] ?? 'unavailable';
        const section = `system.${f.section}` as const;
        return (
          <Card key={f.cap}>
            <Title>{t(`${section}.title` as MessageKey)}</Title>
            <Body>{t(`${section}.body` as MessageKey)}</Body>
            <Body muted>{t(`${section}.data` as MessageKey)}</Body>
            <Text style={{ color: theme.muted }}>{t(statusLabel[osStatus])}</Text>
            {osStatus !== 'unavailable' && self && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={{ color: theme.text }}>{t('system.petMay')}</Text>
                <Switch
                  accessibilityLabel={t(
                    `devices.capabilities.${f.cap.replace('.', '_')}` as MessageKey,
                  )}
                  value={self.permissions[f.cap] === true}
                  disabled={busy}
                  onValueChange={(v) => void setPermission(f.cap, v)}
                />
              </View>
            )}
            {f.cap === 'sensor.notifications' && counts !== null && (
              <Text style={{ color: theme.muted }}>
                {t('system.notifications.today', { count: counts })}
              </Text>
            )}
            {systemAction(f)}
          </Card>
        );
      })}
    </ScrollView>
  );
}
