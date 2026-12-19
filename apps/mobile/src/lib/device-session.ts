import { classifyDeviceFailure } from '@pet-agent/api-client';
import {
  createActivityTracker,
  createDeviceSession,
  INITIAL_SESSION_STATE,
  type CredentialStore,
  type DeviceCredentials,
  type DeviceSession,
  type DeviceSessionState,
} from '@pet-agent/core';
import Constants from 'expo-constants';
import { getRandomBytes, randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { api } from './api';
import { supabase } from './supabase';
import { clearSystem, nativeCapabilities } from './system';

const KEY_PREFIX = 'pet-agent.device.';

/** Device key in the OS keychain/keystore, per user (docs/SECURITY_MODEL.md §2). */
const secureStore: CredentialStore = {
  async load(userId) {
    const raw = await SecureStore.getItemAsync(KEY_PREFIX + userId);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DeviceCredentials;
      return parsed.deviceId && parsed.secret ? parsed : null;
    } catch {
      return null;
    }
  },
  save: (userId, c) => SecureStore.setItemAsync(KEY_PREFIX + userId, JSON.stringify(c)),
  clear: (userId) => SecureStore.deleteItemAsync(KEY_PREFIX + userId),
};

// One session per app process, shared by screens.
let shared: {
  userId: string;
  session: DeviceSession;
  listeners: Set<(s: DeviceSessionState) => void>;
} | null = null;
const activity = createActivityTracker(() => Date.now());

function sessionFor(userId: string) {
  if (shared?.userId === userId) return shared;
  shared?.session.stop();
  if (!api) return null;
  const listeners = new Set<(s: DeviceSessionState) => void>();
  const session = createDeviceSession({
    userId,
    api,
    store: secureStore,
    describe: {
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      name: (Constants.deviceName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android')).slice(0, 50),
      clientVersion: Constants.expoConfig?.version ?? '0.1.0',
      // Grows with the build: widgets, Live Activity, overlay (synced by heartbeat).
      capabilities: nativeCapabilities(),
    },
    // iOS cannot see activity in other apps (plan section 14): only our own app counts.
    signals: () => ({
      foreground: AppState.currentState === 'active',
      userActive: activity.isActive(),
    }),
    classify: classifyDeviceFailure,
    randomBytes: (n) => getRandomBytes(n),
    newId: randomUUID,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onChange: (s) => {
      listeners.forEach((l) => l(s));
      // Unpaired elsewhere: this phone is signed out too (plan 13.3), so no screen can
      // register it again with the old session. Only this device's session ends.
      if (s.status === 'revoked') void supabase?.auth.signOut({ scope: 'local' });
    },
  });
  shared = { userId, session, listeners };
  return shared;
}

/** Stop beating (sign-out). The device stays registered for the next sign-in. */
export function stopDeviceSession() {
  if (shared) clearSystem();
  shared?.session.stop();
  shared = null;
}

/** Call on any touch in the app; sends a beat when the user just became active. */
export function touchActivity() {
  if (activity.touch()) void shared?.session.beatNow();
}

export function useDeviceSession(userId: string | null) {
  const [state, setState] = useState<DeviceSessionState>(INITIAL_SESSION_STATE);
  const ref = useRef<DeviceSession | null>(null);

  useEffect(() => {
    if (!userId) {
      stopDeviceSession();
      return;
    }
    const entry = sessionFor(userId);
    if (!entry) return;
    ref.current = entry.session;
    entry.listeners.add(setState);
    activity.touch();
    void entry.session.start().then(() => setState(entry.session.getState()));
    // Foreground/background changes are what moves the pet between phone and PC.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') activity.touch();
      void entry.session.beatNow();
    });
    return () => {
      entry.listeners.delete(setState);
      sub.remove();
    };
  }, [userId]);

  const beatNow = useCallback(() => ref.current?.beatNow() ?? Promise.resolve(), []);
  return { state, beatNow };
}
