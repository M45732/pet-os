'use client';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import Link from 'next/link';
import { useMemo, useSyncExternalStore } from 'react';
import { Button, Card } from '@/components/ui';
import {
  setInstallPrompt,
  useInstalled,
  useInstallPrompt,
  usePhonePlatform,
} from '@/lib/pwa/install';

const DISMISSED_KEY = 'install-hint-dismissed';
const listeners = new Set<() => void>();
let dismissedNow = false;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function isDismissed() {
  try {
    return dismissedNow || localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return dismissedNow;
  }
}

function dismiss() {
  dismissedNow = true;
  try {
    localStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    // Storage blocked: hidden until the next visit.
  }
  listeners.forEach((l) => l());
}

/** On a phone's browser: how to put the pet on the home screen. */
export function InstallCard({ locale }: { locale: AppLocale }) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const installed = useInstalled();
  const platform = usePhonePlatform();
  const prompt = useInstallPrompt();
  const dismissed = useSyncExternalStore(subscribe, isDismissed, () => true);
  if (installed || dismissed || !platform) return null;

  async function install() {
    // The event works once; Chromium sends a new one if the user declines.
    setInstallPrompt(null);
    await prompt?.prompt();
  }

  return (
    <Card className="mt-4 flex flex-col gap-3">
      <h2 className="font-semibold">{t('install.title')}</h2>
      {platform === 'ios' ? (
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
          <li>{t('install.iosShare')}</li>
          <li>
            {t('install.iosCode')}{' '}
            <Link href="/devices" className="underline">
              {t('nav.devices')}
            </Link>
          </li>
          <li>{t('install.iosOpen')}</li>
        </ol>
      ) : (
        !prompt && <p className="text-sm">{t('install.androidMenu')}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {platform === 'android' && prompt && (
          <Button onClick={() => void install()}>{t('install.button')}</Button>
        )}
        <Button variant="secondary" onClick={dismiss}>
          {t('install.dismiss')}
        </Button>
      </div>
    </Card>
  );
}
