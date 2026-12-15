import { ApiClientError, createApiClient } from '@pet-agent/api-client';
import { evaluatePet, recordFromView } from '@pet-agent/core';
import { PetBroadcastSchema, PetRefusalSchema, type PetView } from '@pet-agent/protocol';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HUB_REQUEST_EVENT,
  HUB_STATE_EVENT,
  HubRequestSchema,
  INITIAL_HUB_STATE,
  shouldAcceptPet,
  type HubRequest,
  type HubState,
  type Status,
} from './bridge';
import type { DesktopConfig } from './config';
import { locale } from './i18n';
import { secureStorage } from './native';

/** Re-evaluate locally between server updates so needs keep moving (prediction only). */
const PREDICT_EVERY_MS = 60_000;

function errorStatus(e: unknown, petName: string): Status {
  if (e instanceof ApiClientError) {
    const refusal = PetRefusalSchema.safeParse(e.message);
    if (e.code === 'conflict' && refusal.success) {
      return { key: `pet.refusals.${refusal.data}`, params: { name: petName } };
    }
    if (e.code === 'unauthorized') return { key: 'errors.unauthorized' };
    if (e.code === 'rate_limited') return { key: 'errors.rateLimited' };
  }
  return { key: 'errors.generic' };
}

/**
 * The hub (ADR 0015): sign-in, pet sync and commands, run once in the pet
 * window. Mirrors the web client (apps/web/src/app/pet/PetHome.tsx): server
 * state wins, realtime hints trigger a refetch, local prediction in between.
 */
export function useHub(config: DesktopConfig | null, demo: boolean) {
  const supabase = useMemo<SupabaseClient | null>(
    () =>
      config && !demo
        ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
            auth: {
              storage: secureStorage,
              persistSession: true,
              autoRefreshToken: true,
              detectSessionInUrl: false,
            },
          })
        : null,
    [config, demo],
  );
  const api = useMemo(
    () =>
      config && supabase
        ? createApiClient({
            baseUrl: config.apiBaseUrl,
            getAccessToken: async () =>
              (await supabase.auth.getSession()).data.session?.access_token ?? null,
          })
        : null,
    [config, supabase],
  );

  const [state, setState] = useState<HubState>({
    ...INITIAL_HUB_STATE,
    configured: config !== null,
    demo,
    auth: supabase ? 'loading' : 'signedOut',
  });
  const patch = useCallback((p: Partial<HubState>) => setState((s) => ({ ...s, ...p })), []);
  const versionRef = useRef(0);
  // Auth generation: bumped whenever the signed-in user changes (incl. sign-out).
  // Responses of requests started under another generation are dropped, so a
  // late answer never shows the previous account's pet.
  const authGen = useRef(0);
  const userIdRef = useRef<string | null>(null);
  const pendingKey = useRef<{ action: string; key: string } | null>(null);
  const otpEmail = useRef<string | null>(null);

  // ------------------------------------------------------------------ auth
  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user.id ?? null;
      if (uid !== userIdRef.current) {
        userIdRef.current = uid;
        authGen.current += 1;
        versionRef.current = 0;
      }
      patch({
        auth: data.session ? 'signedIn' : 'signedOut',
        email: data.session?.user.email ?? null,
      });
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user.id ?? null;
      const userChanged = uid !== userIdRef.current;
      if (userChanged) {
        userIdRef.current = uid;
        authGen.current += 1;
        versionRef.current = 0;
        pendingKey.current = null;
      }
      setState((s) => ({
        ...s,
        auth: session ? 'signedIn' : s.auth === 'codeSent' ? 'codeSent' : 'signedOut',
        email: session?.user.email ?? (s.auth === 'codeSent' ? s.email : null),
        // Another (or no) user: forget the previous account's pet at once.
        ...(userChanged ? { pet: null, loaded: false, live: false } : {}),
      }));
    });
    return () => data.subscription.unsubscribe();
  }, [supabase, patch]);

  // ------------------------------------------------------------------ pet sync
  const accept = useCallback((next: PetView | null, gen: number) => {
    if (gen !== authGen.current) return;
    if (!shouldAcceptPet(versionRef.current, next)) return;
    versionRef.current = next?.stateVersion ?? 0;
    setState((s) => ({ ...s, pet: next, loaded: true }));
  }, []);

  const signedIn = state.auth === 'signedIn';
  const refresh = useCallback(async () => {
    if (!api) return;
    const gen = authGen.current;
    try {
      accept(await api.getPet(), gen);
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'unauthorized') {
        patch({ status: { key: 'errors.unauthorized' } });
      }
      /* otherwise keep the last known state; the next hint or poll retries */
    }
  }, [api, accept, patch]);

  useEffect(() => {
    if (signedIn) void refresh();
  }, [signedIn, refresh]);

  // Realtime hints on the private topic pet:<id> (ADR 0004).
  const petId = state.pet?.id ?? null;
  useEffect(() => {
    if (!supabase || !petId || !signedIn) return;
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: '*' }, ({ payload }) => {
          const hint = PetBroadcastSchema.safeParse(payload);
          if (hint.success && hint.data.stateVersion > versionRef.current) void refresh();
        })
        .subscribe((s) => {
          const subscribed = s === 'SUBSCRIBED';
          patch({ live: subscribed });
          // (Re)connected: fetch whatever changed while the channel was down.
          if (subscribed) void refresh();
        });
    });
    return () => {
      cancelled = true;
      patch({ live: false });
      void supabase.removeChannel(channel);
    };
  }, [supabase, petId, signedIn, refresh, patch]);

  // Local prediction with the same life engine; the server result always wins.
  useEffect(() => {
    const id = setInterval(() => {
      setState((s) => (s.pet ? { ...s, pet: evaluatePet(recordFromView(s.pet), new Date()) } : s));
    }, PREDICT_EVERY_MS);
    return () => clearInterval(id);
  }, []);

  // Signed in without a pet: poll so a pet created on another device shows up.
  const waitingForPet = signedIn && petId === null;
  useEffect(() => {
    if (!waitingForPet) return;
    const id = setInterval(() => void refresh(), PREDICT_EVERY_MS);
    return () => clearInterval(id);
  }, [waitingForPet, refresh]);

  // ------------------------------------------------------------------ requests
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // One command at a time (ADR 0010): a second request while one runs is
  // ignored, so two commands never share or clear each other's retry key.
  const inFlight = useRef(false);
  const command = useCallback(
    async (kind: string, petName: string, run: (key: string) => Promise<{ pet: PetView }>) => {
      if (inFlight.current) return;
      inFlight.current = true;
      patch({ busy: true, status: null });
      const gen = authGen.current;
      if (pendingKey.current?.action !== kind) {
        pendingKey.current = { action: kind, key: crypto.randomUUID() };
      }
      const mine = pendingKey.current;
      const release = () => {
        if (pendingKey.current === mine) pendingKey.current = null;
      };
      try {
        const res = await run(mine.key);
        release();
        accept(res.pet, gen);
      } catch (err) {
        // Keep the key on network errors so a retry stays idempotent.
        if (!(err instanceof ApiClientError && err.code === 'network')) release();
        if (gen === authGen.current) patch({ status: errorStatus(err, petName) });
        if (err instanceof ApiClientError && err.code === 'conflict') void refresh();
      } finally {
        inFlight.current = false;
        patch({ busy: false });
      }
    },
    [accept, patch, refresh],
  );

  const handle = useCallback(
    async (req: HubRequest) => {
      const s = stateRef.current;
      switch (req.type) {
        case 'sync':
          return; // state is re-published below
        case 'sendCode': {
          if (!supabase) return patch({ status: { key: 'auth.notConfigured' } });
          patch({ busy: true, status: null });
          const { error } = await supabase.auth.signInWithOtp({
            email: req.email,
            options: { shouldCreateUser: true, data: { locale } },
          });
          if (error) {
            return patch({
              busy: false,
              status: { key: error.status === 429 ? 'errors.rateLimited' : 'errors.generic' },
            });
          }
          otpEmail.current = req.email;
          return patch({ busy: false, auth: 'codeSent', email: req.email });
        }
        case 'verify': {
          if (!supabase || !otpEmail.current) return;
          patch({ busy: true, status: null });
          const { error } = await supabase.auth.verifyOtp({
            email: otpEmail.current,
            token: req.code,
            type: 'email',
          });
          return patch({ busy: false, status: error ? { key: 'auth.invalidCode' } : null });
        }
        case 'changeEmail':
          otpEmail.current = null;
          return patch({ auth: 'signedOut', email: null, status: null });
        case 'signOut':
          if (supabase) await supabase.auth.signOut();
          return;
        case 'create':
          if (!api) return;
          return command('create', req.name, (key) => api.createPet({ name: req.name }, key));
        case 'action': {
          const pet = s.pet;
          if (!api || !pet) return;
          return command(req.action, pet.name, (key) => api.petAction(pet.id, req.action, key));
        }
      }
    },
    [supabase, api, command, patch],
  );

  // Publish every state change to the panel; accept validated requests from it.
  useEffect(() => {
    void emitTo('panel', HUB_STATE_EVENT, state);
  }, [state]);

  useEffect(() => {
    const unlisten = listen<unknown>(HUB_REQUEST_EVENT, ({ payload }) => {
      const req = HubRequestSchema.safeParse(payload);
      if (!req.success) return;
      if (req.data.type === 'sync') void emitTo('panel', HUB_STATE_EVENT, stateRef.current);
      void handle(req.data);
    });
    return () => void unlisten.then((f) => f());
  }, [handle]);

  return { state, handle };
}
