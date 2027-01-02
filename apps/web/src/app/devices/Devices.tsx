'use client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import { DevicesManager } from '@pet-agent/settings-ui';
import { useMemo } from 'react';
import { browserApi } from '@/lib/api/browser';
import { useDeviceSession } from '@/lib/devices/use-device-session';
import { SignInCodeCard } from './SignInCodeCard';

export function Devices({ locale, userId }: { locale: AppLocale; userId: string }) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  // This page is a device too: it beats while open and knows its own id.
  const { state } = useDeviceSession(userId, browserApi);
  return (
    <DevicesManager
      api={browserApi}
      locale={locale}
      selfId={state.deviceId}
      revoked={state.status === 'revoked'}
      presenceKey={state.presence?.version ?? -1}
    >
      <SignInCodeCard api={browserApi} t={t} locale={locale} />
    </DevicesManager>
  );
}
