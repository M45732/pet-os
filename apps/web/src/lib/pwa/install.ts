'use client';
import { useSyncExternalStore } from 'react';
import { phonePlatform, type PhonePlatform } from './platform';

/** Chromium's install event (not in the TypeScript DOM library). */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

const STANDALONE = '(display-mode: standalone)';
let installPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

/** Chromium fires the event once, soon after loading, so the layout catches it for later. */
export function setInstallPrompt(event: InstallPromptEvent | null) {
  installPrompt = event;
  listeners.forEach((l) => l());
}

function subscribePrompt(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function subscribeStandalone(listener: () => void) {
  const query = window.matchMedia(STANDALONE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/** True when opened from the home screen instead of in a browser tab. */
export function isInstalled(): boolean {
  return (
    window.matchMedia(STANDALONE).matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

const never = () => () => undefined;

export function useInstalled(): boolean {
  return useSyncExternalStore(subscribeStandalone, isInstalled, () => false);
}

export function usePhonePlatform(): PhonePlatform {
  return useSyncExternalStore<PhonePlatform>(
    never,
    () => phonePlatform(navigator.userAgent, navigator.maxTouchPoints),
    () => null,
  );
}

export function useInstallPrompt(): InstallPromptEvent | null {
  return useSyncExternalStore(
    subscribePrompt,
    () => installPrompt,
    () => null,
  );
}
