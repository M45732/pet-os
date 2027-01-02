import { ApiClientError, classifyDeviceFailure, createApiClient } from '@pet-agent/api-client';
import {
  createActivityTracker,
  createDeviceSession,
  evaluatePet,
  formatDeviceToken,
  pastOfCommand,
  recordFromView,
  routeText,
  waitsForAnswer,
  travelOf,
  type CredentialStore,
  type DeviceCredentials,
  type DeviceSession,
  type DeviceSessionState,
} from '@pet-agent/core';
import {
  CHAT_HINTS,
  PC_PAST_MAX,
  PC_TEXT_MAX,
  PcCommandBroadcastSchema,
  PetBroadcastSchema,
  PetRefusalSchema,
  PC_REMOTE_CAPABILITY,
  PresenceBroadcastSchema,
  type Capability,
  type DevicePlatform,
  type PcPast,
  type PetView,
  type PresenceView,
} from '@pet-agent/protocol';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HUB_REQUEST_EVENT,
  HUB_STATE_EVENT,
  HubRequestSchema,
  INITIAL_HUB_STATE,
  isOverlayHidden,
  overlayAllowedFor,
  shouldAcceptPet,
  type HubRequest,
  type HubState,
  type Status,
} from './bridge';
import { createChatSync, type ChatSync } from '@pet-agent/chat-ui/sync';
import { createSpeech, deviceVoice, onDeviceVoices } from '@pet-agent/chat-ui/speech';
import { createChatReplies } from './chat-replies';
import { aiChat, aiModels } from './chatgpt';
import type { DesktopConfig } from './config';
import { locale, t } from './i18n';
import { secureStorage } from './native';
import {
  answerPanelApi,
  PANEL_API_REQUEST_EVENT,
  PANEL_API_RESPONSE_EVENT,
  PanelApiRequestSchema,
} from './panel-api';
import { PC_RUN_EVENT, PC_RUN_STATE_EVENT, PcRunStateSchema, type PcRunRequest } from './pc-run';
import {
  createRemoteLink,
  PC_REMOTE_EVENT,
  pollRemote,
  remoteStatus,
  RemoteStatusSchema,
  type RemoteLink,
} from './remote';
import { loadSettings, saveSettings } from './settings';
import { chosenVoice } from './voice';

/** Re-evaluate locally between server updates so needs keep moving (prediction only). */
const PREDICT_EVERY_MS = 60_000;
/** Arrive/depart animation length (styles.css). */
const TRAVEL_MS = 1_600;

/** Device key in the OS credential store (secrets.rs), per user. */
const deviceStore: CredentialStore = {
  async load(userId) {
    const raw = await secureStorage.getItem(`pet-agent.device.${userId}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DeviceCredentials;
      return parsed.deviceId && parsed.secret ? parsed : null;
    } catch {
      return null;
    }
  },
  save: (userId, c) => secureStorage.setItem(`pet-agent.device.${userId}`, JSON.stringify(c)),
  clear: (userId) => secureStorage.removeItem(`pet-agent.device.${userId}`),
};

function desktopPlatform(): DevicePlatform {
  const ua = navigator.userAgent;
  return /Windows/.test(ua) ? 'windows' : /Mac OS X/.test(ua) ? 'macos' : 'linux';
}

/** Display-only activity: the user touched the pet or the panel recently. */
export const desktopActivity = createActivityTracker(() => Date.now());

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
export function useHub(
  config: DesktopConfig | null,
  demo: boolean,
  /** True while the pet may be shown (not in gaming mode). */
  visible: boolean,
) {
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
        ...(userChanged ? { pet: null, loaded: false, live: false, chat: null, webPast: [] } : {}),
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

  const petId = state.pet?.id ?? null;
  const userId = signedIn ? userIdRef.current : null;

  // ------------------------------------------------------------------ tasks for this PC
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  /** Who gave the tasks the panel works on, and how the last ones ended (ADR 0037). */
  const given = useRef(new Map<string, number>());
  const localPast = useRef<{ gen: number; past: PcPast[] }>({ gen: 0, past: [] });
  /** Only the panel may act on the PC (ADR 0036). */
  const runOnPc = useCallback(
    (req: PcRunRequest) => {
      if (!loadSettings(localStorage).pcControl) return;
      // Sent again before the input knew that it had arrived.
      if (stateRef.current.say.sent === req.id) return;
      // A message handed over by the pet waits for its turn instead.
      const error =
        stateRef.current.pc?.busy && !req.fromChat
          ? 'desktop.ai.failure.busy'
          : req.text.length > PC_TEXT_MAX
            ? 'pcRemote.error.too_long'
            : null;
      patch({ say: { sent: error ? null : req.id, failed: error ? req.id : null, error } });
      if (error) return;
      given.current.set(req.id, authGen.current);
      void emitTo('panel', PC_RUN_EVENT, req);
    },
    [patch],
  );
  useEffect(() => {
    const unlisten = listen<unknown>(PC_RUN_STATE_EVENT, ({ payload }) => {
      const next = PcRunStateSchema.safeParse(payload);
      if (!next.success) return;
      patch({ pc: next.data });
      const { id, busy, past } = next.data;
      // Started in the panel itself ("run on the PC").
      if (busy && !given.current.has(id)) given.current.set(id, authGen.current);
      const gen = given.current.get(id);
      if (!past || gen === undefined) return;
      given.current.delete(id);
      // Given under another account: nothing of it belongs into this chat.
      if (gen !== authGen.current) return;
      // The end can be told twice, before and after rendering.
      const before = (localPast.current.gen === gen ? localPast.current.past : []).filter(
        (p) => p.at !== past.at || p.text !== past.text,
      );
      localPast.current = { gen, past: [...before, past].slice(-PC_PAST_MAX) };
    });
    return () => void unlisten.then((f) => f());
  }, [patch]);

  /** Tasks from the web; without them a new task only knows less. */
  const loadWebPast = useCallback(async () => {
    if (!api) return;
    const gen = authGen.current;
    try {
      const { commands } = await api.listPcCommands();
      if (gen === authGen.current) {
        patch({ webPast: commands.slice(0, PC_PAST_MAX).map(pastOfCommand) });
      }
    } catch {
      /* the next hint tries again */
    }
  }, [api, patch]);
  useEffect(() => {
    if (signedIn) void loadWebPast();
  }, [signedIn, loadWebPast]);

  // ------------------------------------------------------------------ reading aloud
  const speech = useMemo(
    () =>
      createSpeech({
        voice: () => chosenVoice(loadSettings(localStorage).voice, locale),
        // A pet that is hidden or on another device does not speak by itself.
        auto: () =>
          loadSettings(localStorage).readAloud &&
          loadSettings(localStorage).performance !== 'hidden' &&
          !isOverlayHidden(stateRef.current.presence),
        onReading: (reading) => patch({ reading }),
      }),
    [patch],
  );
  useEffect(() => {
    // Asked for early: the WebView loads the voices of Windows only then.
    deviceVoice(locale);
    const un = onDeviceVoices(() => undefined);
    return () => {
      un();
      speech.stop();
    };
  }, [speech]);
  // Hidden or moved to another device while it speaks.
  useEffect(() => speech.recheck(), [speech, visible, state.presence]);

  // ------------------------------------------------------------------ chat
  const chatSync = useRef<ChatSync | null>(null);
  useEffect(() => {
    if (!api || !petId || !userId) return;
    const replies = createChatReplies({
      api,
      deviceId: () => deviceSession.current?.getState().deviceId ?? null,
      enabled: () => loadSettings(localStorage).chatReplies,
      pcTasks: () => loadSettings(localStorage).pcControl,
      pcPast: () => (localPast.current.gen === authGen.current ? localPast.current.past : []),
      savedModel: () => loadSettings(localStorage).aiModel,
      models: aiModels,
      answer: aiChat,
    });
    const chat = createChatSync({
      api,
      petId,
      locale: () => locale,
      newId: () => crypto.randomUUID(),
      onChange: (c) => {
        patch({ chat: c });
        speech.update(c);
        // Also for a conversation that is not open any more.
        if ((c.pending || c.replyWaiting) && c.viaDesktop && !c.busy) void replies.kick();
      },
      onPcTask: (wish) => runOnPc({ id: crypto.randomUUID(), fromChat: true, ...wish }),
    });
    chatSync.current = chat;
    void chat.load();
    return () => {
      chat.stop();
      replies.stop();
      chatSync.current = null;
      speech.update(null);
      patch({ chat: null });
    };
  }, [api, petId, userId, patch, runOnPc, speech]);

  // ------------------------------------------------------------------ commands from the web
  const remoteLink = useRef<RemoteLink | null>(null);
  const deviceSession = useRef<DeviceSession | null>(null);
  useEffect(() => {
    if (!api || !supabase || !userId) return;
    const link = createRemoteLink({
      keys: async () => {
        const { data } = await supabase.auth.getSession();
        const device = await deviceStore.load(userId);
        // Never the keys of two accounts together.
        if (!device || data.session?.user.id !== userId) return null;
        return {
          access: data.session.access_token,
          device: formatDeviceToken(device.deviceId, device.secret),
        };
      },
      poll: (keys) => pollRemote(keys, loadSettings(localStorage).aiModel, locale === 'de'),
      grantPending: () => loadSettings(localStorage).pcRemoteGrant,
      granted: () => void saveSettings(localStorage, { pcRemoteGrant: false }),
      grant: (id) => api.updateDevice(id, { permissions: { [PC_REMOTE_CAPABILITY]: true } }),
    });
    remoteLink.current = link;
    const take = (raw: unknown) => {
      const next = RemoteStatusSchema.safeParse(raw);
      if (!next.success || remoteLink.current !== link) return;
      link.setStatus(next.data);
      patch({ remote: next.data });
      // Tell the server at once whether this PC takes commands.
      void deviceSession.current?.beatNow();
    };
    const unlisten = listen<unknown>(PC_REMOTE_EVENT, ({ payload }) => take(payload));
    void remoteStatus().then(take);
    return () => {
      remoteLink.current = null;
      void unlisten.then((f) => f());
    };
  }, [api, supabase, userId, patch]);

  // Realtime hints on the private topic pet:<id> (ADR 0004).
  useEffect(() => {
    if (!supabase || !petId || !signedIn) return;
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: '*' }, ({ event, payload }) => {
          if (CHAT_HINTS.includes(event)) {
            void chatSync.current?.load();
            return;
          }
          const command = PcCommandBroadcastSchema.safeParse(payload);
          if (command.success && !['pending', 'running'].includes(command.data.status)) {
            void loadWebPast();
          }
          const self = deviceSession.current?.getState().deviceId ?? null;
          if (remoteLink.current?.onHint(payload, self)) return;
          if (PresenceBroadcastSchema.safeParse(payload).success) {
            void deviceSession.current?.beatNow();
            return;
          }
          const hint = PetBroadcastSchema.safeParse(payload);
          if (hint.success && hint.data.stateVersion > versionRef.current) void refresh();
        })
        .subscribe((s) => {
          const subscribed = s === 'SUBSCRIBED';
          patch({ live: subscribed });
          // (Re)connected: fetch whatever changed while the channel was down.
          if (subscribed) {
            void refresh();
            void chatSync.current?.load();
            void loadWebPast();
          }
        });
    });
    return () => {
      cancelled = true;
      patch({ live: false });
      void supabase.removeChannel(channel);
    };
  }, [supabase, petId, signedIn, refresh, patch, loadWebPast]);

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

  // ------------------------------------------------------------------ presence (phase 4)
  const visibleRef = useRef(visible);
  const previousPresence = useRef<PresenceView | null>(null);
  const deviceNames = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!api || !userId) return;
    let travelTimer: ReturnType<typeof setTimeout> | undefined;
    const onChange = (s: DeviceSessionState) => {
      const presence = s.presence;
      const move = presence ? travelOf(previousPresence.current, presence, s.deviceId) : null;
      if (presence) previousPresence.current = presence;
      const primary = presence?.primaryDeviceId ?? null;
      const elsewhere =
        primary && primary !== s.deviceId ? (deviceNames.current[primary] ?? null) : null;
      setState((st) => ({
        ...st,
        presence: {
          deviceId: s.deviceId,
          session: s.status,
          role: s.role,
          otherPrimary: primary !== null && primary !== s.deviceId,
          elsewhere,
          // Unknown until the first heartbeat answers: keep showing the pet meanwhile.
          overlayAllowed: overlayAllowedFor(s.device ?? null),
          lostLease: s.leaseExpired,
          mode: presence?.mode ?? 'auto',
          travel: move ?? st.presence.travel,
        },
      }));
      if (s.status === 'online' && s.device) void remoteLink.current?.onBeat(s.device);
      if (move) {
        clearTimeout(travelTimer);
        travelTimer = setTimeout(
          () => setState((st) => ({ ...st, presence: { ...st.presence, travel: null } })),
          TRAVEL_MS,
        );
      }
      // Learn the other device's name for "is on <device>".
      if (primary && primary !== s.deviceId && !deviceNames.current[primary]) {
        void api
          .listDevices()
          .then((res) => {
            for (const d of res.devices) deviceNames.current[d.id] = d.name;
            const name = deviceNames.current[primary] ?? null;
            setState((st) => ({ ...st, presence: { ...st.presence, elsewhere: name } }));
          })
          .catch(() => undefined);
      }
    };
    const session: DeviceSession = createDeviceSession({
      userId,
      api,
      store: deviceStore,
      describe: {
        platform: desktopPlatform(),
        name: `${desktopPlatform() === 'windows' ? 'Windows' : desktopPlatform() === 'macos' ? 'Mac' : 'Linux'} desktop`,
        clientVersion: '0.1.0',
        get capabilities(): Capability[] {
          return [
            'render.pet',
            'render.overlay',
            'input.touch',
            'action.show_notification',
            ...(remoteLink.current?.capabilities(session.getState().deviceId) ?? []),
          ];
        },
      },
      signals: () => ({ foreground: visibleRef.current, ...desktopActivity.signal() }),
      classify: classifyDeviceFailure,
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      newId: () => crypto.randomUUID(),
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      onChange,
    });
    deviceSession.current = session;
    desktopActivity.touch();
    void session.start();
    return () => {
      session.stop();
      clearTimeout(travelTimer);
      deviceSession.current = null;
      previousPresence.current = null;
    };
  }, [api, userId]);

  // Gaming mode on/off changes "foreground": tell the server at once.
  useEffect(() => {
    visibleRef.current = visible;
    void deviceSession.current?.beatNow();
  }, [visible]);

  // Unpaired from another device: this desktop is signed out.
  const revoked = state.presence.session === 'revoked';
  useEffect(() => {
    if (revoked && supabase) {
      void supabase.auth.signOut({ scope: 'local' });
      patch({ status: { key: 'devices.removed' } });
    }
  }, [revoked, supabase, patch]);

  // ------------------------------------------------------------------ requests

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
          return patch({ busy: false, auth: 'codeSent', codeMailed: true, email: req.email });
        }
        case 'haveCode':
          if (!supabase) return patch({ status: { key: 'auth.notConfigured' } });
          otpEmail.current = req.email;
          return patch({ auth: 'codeSent', codeMailed: false, email: req.email, status: null });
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
          desktopActivity.touch();
          return command(req.action, pet.name, (key) => api.petAction(pet.id, req.action, key));
        }
        case 'say': {
          desktopActivity.touch();
          const settings = loadSettings(localStorage);
          const way = req.replaces
            ? 'chat'
            : routeText(req.text, {
                chat: chatSync.current !== null && s.chat?.consented !== false,
                pc: settings.pcControl,
                petDecides: settings.chatReplies && s.chat?.viaDesktop === true,
                answersPc:
                  s.pc?.past != null &&
                  s.pc.past.conversationId === s.chat?.conversation?.id &&
                  waitsForAnswer({ asks: s.pc.asks, at: s.pc.past.at }, new Date()),
              });
          if (way === 'pc') {
            const conversationId = s.chat?.conversation?.id;
            return runOnPc({ id: req.id, text: req.text, fromChat: false, conversationId });
          }
          if (way !== 'chat' || !chatSync.current) {
            return patch({ say: { sent: null, failed: req.id, error: null } });
          }
          patch({ say: { sent: null, failed: null, error: null } });
          return void chatSync.current.send(req.id, req.text, req.replaces);
        }
        case 'chatOpen':
          return chatSync.current?.open(req.id);
        case 'chatDelete':
          return chatSync.current?.remove(req.id);
        case 'chatRegenerate':
          return chatSync.current?.regenerate(req.messageId);
        case 'chatStop':
          return chatSync.current?.stopReply();
        case 'read':
          if (req.messageId) return speech.read(req.messageId);
          return void speech.say(
            'sample',
            t('desktop.voice.sample', { name: s.pet?.name ?? 'pet-agent' }),
          );
        case 'readStop':
          return speech.stop();
        case 'chatConsent':
          return chatSync.current?.consent();
        case 'chatReplies':
          return chatSync.current?.setViaDesktop(req.on);
        case 'callHere':
        case 'presenceAuto': {
          const session = deviceSession.current;
          const self = session?.getState().deviceId ?? null;
          if (!api || !session || !self) return;
          desktopActivity.touch();
          try {
            await api.selectPresence(req.type === 'callHere' ? self : null);
            await session.beatNow();
          } catch (e) {
            patch({
              status: {
                key:
                  e instanceof ApiClientError && e.message === 'device_unavailable'
                    ? 'devices.unavailable'
                    : 'errors.generic',
              },
            });
          }
          return;
        }
      }
    },
    [supabase, api, command, patch, runOnPc, speech],
  );

  // API calls of the settings pages: the panel has no session of its own (ADR 0039).
  useEffect(() => {
    const unlisten = listen<unknown>(PANEL_API_REQUEST_EVENT, async ({ payload }) => {
      const req = PanelApiRequestSchema.safeParse(payload);
      if (!req.success) return;
      desktopActivity.touch();
      const gen = authGen.current;
      const res = await answerPanelApi(
        userIdRef.current ? api : null,
        req.data,
        () => gen === authGen.current,
      );
      void emitTo('panel', PANEL_API_RESPONSE_EVENT, res);
      if (!res.ok || gen !== authGen.current) return;
      switch (req.data.method) {
        case 'updateAiSettings': // consent and who writes the replies
        case 'revokeProvider':
          return void chatSync.current?.load();
        case 'updateDevice': // names, permissions, where the pet is
        case 'selectPresence':
        case 'revokeDevice':
          deviceNames.current = {};
          return void deviceSession.current?.beatNow();
        case 'deleteAccount':
          if (userIdRef.current) void deviceStore.clear(userIdRef.current).catch(() => undefined);
          return void supabase?.auth.signOut({ scope: 'local' });
      }
    });
    return () => void unlisten.then((f) => f());
  }, [api, supabase]);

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
