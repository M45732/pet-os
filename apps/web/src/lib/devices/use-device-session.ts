'use client';
import { classifyDeviceFailure, type ApiClient } from '@pet-agent/api-client';
import {
  combineTabSignals,
  createActivityTracker,
  createDeviceSession,
  INITIAL_SESSION_STATE,
  type CredentialStore,
  type DeviceCredentials,
  type DeviceSession,
  type DeviceSessionState,
  type TabSignal,
} from '@pet-agent/core';
import { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_PREFIX = 'pet-agent.device.';
const TAB_PREFIX = 'pet-agent.tab.';

/**
 * All tabs of this browser share one device (same key), so each tab publishes its
 * own visibility and activity and every heartbeat sends the combined view. A hidden
 * tab therefore cannot report "background" while another tab is in use.
 */
function tabRegistry(userId: string, tabId: string) {
  const prefix = `${TAB_PREFIX}${userId}.`;
  const key = prefix + tabId;
  let activeAt = Date.now();
  const publish = () => {
    const entry: TabSignal = {
      visible: document.visibilityState === 'visible',
      activeAt,
      seenAt: Date.now(),
    };
    try {
      localStorage.setItem(key, JSON.stringify(entry));
    } catch {
      // Storage full or blocked: this tab then only counts for itself.
    }
    return entry;
  };
  const read = (): TabSignal[] => {
    const tabs: TabSignal[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(prefix) || k === key) continue;
      try {
        const t = JSON.parse(localStorage.getItem(k) ?? '') as TabSignal;
        if (typeof t.seenAt === 'number') tabs.push(t);
      } catch {
        // Ignore entries from other versions.
      }
    }
    return tabs;
  };
  return {
    touched() {
      activeAt = Date.now();
      publish();
    },
    signals() {
      return combineTabSignals([publish(), ...read()], Date.now());
    },
    remove() {
      try {
        localStorage.removeItem(key);
      } catch {
        // Nothing to clean up.
      }
    },
  };
}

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
  // Tabs opened at the same time must not register two devices (Web Locks;
  // without them, e.g. very old browsers, each tab runs on its own).
  lock(userId, fn) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    return locks ? locks.request(STORAGE_PREFIX + userId, fn) : fn();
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
 * open. Foreground = any tab of this browser visible; active = the user touched
 * one of them recently.
 */
export function useDeviceSession(userId: string | null, api: ApiClient) {
  const [state, setState] = useState<DeviceSessionState>(INITIAL_SESSION_STATE);
  const sessionRef = useRef<DeviceSession | null>(null);

  useEffect(() => {
    if (!userId) return;
    const activity = createActivityTracker(() => Date.now());
    activity.touch();
    const tabs = tabRegistry(userId, crypto.randomUUID());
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
      signals: () => tabs.signals(),
      classify: classifyDeviceFailure,
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      newId: () => crypto.randomUUID(),
      now: () => Date.now(),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (h) => window.clearTimeout(h as number),
      onChange: (next) => {
        setState(next);
        // Unpaired elsewhere: end this browser's session so a reload cannot register again.
        if (next.status === 'revoked') {
          void fetch('/auth/signout?scope=local', { method: 'POST', redirect: 'manual' });
        }
      },
    });
    sessionRef.current = session;
    void session.start();

    const onVisibility = () => void session.beatNow();
    const onActivity = () => {
      const becameActive = activity.touch();
      tabs.touched();
      if (becameActive) void session.beatNow();
    };
    const onPageHide = () => tabs.remove();
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    for (const e of ['pointerdown', 'keydown'] as const) window.addEventListener(e, onActivity);
    return () => {
      session.stop();
      sessionRef.current = null;
      tabs.remove();
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const e of ['pointerdown', 'keydown'] as const)
        window.removeEventListener(e, onActivity);
    };
  }, [userId, api]);

  // Stable across renders: callers use it in effect dependencies (realtime subscription).
  const beatNow = useCallback(() => sessionRef.current?.beatNow() ?? Promise.resolve(), []);
  return { state, beatNow };
}
