'use client';
import { classifyDeviceFailure, type ApiClient } from '@pet-agent/api-client';
import {
  createActivityTracker,
  createDeviceSession,
  INITIAL_SESSION_STATE,
  type CredentialStore,
  type DeviceCredentials,
  type DeviceSession,
  type DeviceSessionState,
} from '@pet-agent/core';
import { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_PREFIX = 'pet-agent.device.';

/**
 * Device key in localStorage, per user. Same exposure as the session cookie's
 * JavaScript-readable twin; the key alone is useless without the user's session.
 */
const localStore: CredentialStore = {
  async load(userId) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + userId);
      const parsed = raw ? (JSON.parse(raw) as DeviceCredentials) : null;
      return parsed?.deviceId && parsed.secret ? parsed : null;
    } catch {
      return null;
    }
  },
  async save(userId, c) {
    localStorage.setItem(STORAGE_PREFIX + userId, JSON.stringify(c));
  },
  async clear(userId) {
    localStorage.removeItem(STORAGE_PREFIX + userId);
  },
};

function browserName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} (${os})` : browser;
}

/**
 * Registers this browser as a device and keeps it beating while the page is
 * open. Foreground = tab visible; active = the user touched the page recently.
 */
export function useDeviceSession(userId: string | null, api: ApiClient) {
  const [state, setState] = useState<DeviceSessionState>(INITIAL_SESSION_STATE);
  const sessionRef = useRef<DeviceSession | null>(null);

  useEffect(() => {
    if (!userId) return;
    const activity = createActivityTracker(() => Date.now());
    activity.touch();
    const session = createDeviceSession({
      userId,
      api,
      store: localStore,
      describe: {
        platform: 'web',
        name: browserName(),
        clientVersion: '0.1.0',
        capabilities: ['render.pet', 'input.touch', 'action.show_notification'],
      },
      signals: () => ({
        foreground: document.visibilityState === 'visible',
        userActive: activity.isActive(),
      }),
      classify: classifyDeviceFailure,
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      newId: () => crypto.randomUUID(),
      now: () => Date.now(),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (h) => window.clearTimeout(h as number),
      onChange: setState,
    });
    sessionRef.current = session;
    void session.start();

    const onVisibility = () => void session.beatNow();
    const onActivity = () => {
      if (activity.touch()) void session.beatNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    for (const e of ['pointerdown', 'keydown'] as const) window.addEventListener(e, onActivity);
    return () => {
      session.stop();
      sessionRef.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      for (const e of ['pointerdown', 'keydown'] as const)
        window.removeEventListener(e, onActivity);
    };
  }, [userId, api]);

  // Stable across renders: callers use it in effect dependencies (realtime subscription).
  const beatNow = useCallback(() => sessionRef.current?.beatNow() ?? Promise.resolve(), []);
  return { state, beatNow };
}
