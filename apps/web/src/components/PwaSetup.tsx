'use client';
import { useEffect } from 'react';
import { setInstallPrompt, type InstallPromptEvent } from '@/lib/pwa/install';

/** Registers the offline page's service worker and keeps the install event (ADR 0032). */
export function PwaSetup() {
  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      // Optional comfort: without it the app works, just without the offline page.
      navigator.serviceWorker
        .register('/sw.js')
        .then((registration) => registration.active?.postMessage('refresh-offline-page'))
        .catch(() => undefined);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  return null;
}
