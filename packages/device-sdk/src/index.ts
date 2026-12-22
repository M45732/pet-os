import {
  BodyStateSchema,
  DEVICE_PROTOCOL_VERSION,
  DEVICE_TOKEN_HEADER,
  PairBodyResponseSchema,
  type BodyState,
  type Capability,
  type PetMood,
  type PetView,
} from '@pet-agent/protocol';

/**
 * Developer SDK for physical pet bodies (phase 10, ADR 0025). A body is a small
 * device of its own: a display on a shelf, a plush with a screen, a desk lamp.
 * It pairs once with a code the user creates in the app, then speaks the device
 * protocol with its token only. Framework-free: needs `fetch` and Web Crypto,
 * which Node 26, Deno, Bun and modern browsers have. Microcontrollers follow the
 * same HTTP protocol (docs/PHYSICAL_BODIES.md).
 */

export interface BodyCredentials {
  deviceId: string;
  /** 32 random bytes, base64url. Store it like a password (secure element, encrypted flash). */
  secret: string;
}

export interface BodyClientOptions {
  /** Origin of the pet-agent web app, e.g. https://app.example.com */
  baseUrl: string;
  fetch?: typeof fetch;
  randomBytes?: (n: number) => Uint8Array;
}

export class BodyError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BodyError';
  }
  /** The user removed the device or the token is wrong: pair again. */
  get revoked(): boolean {
    return this.status === 403;
  }
}

function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createBodyClient(options: BodyClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const random = options.randomBytes ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const base = options.baseUrl.replace(/\/+$/, '');

  async function call(path: string, init: RequestInit): Promise<unknown> {
    const res = await doFetch(`${base}/api/v1${path}`, init);
    const body = (await res.json().catch(() => null)) as {
      error?: { code: string; message: string };
    } | null;
    if (!res.ok) {
      throw new BodyError(
        res.status,
        body?.error?.code ?? 'error',
        body?.error?.message ?? `HTTP ${res.status}`,
      );
    }
    return body;
  }

  const tokenHeader = (c: BodyCredentials) => ({
    [DEVICE_TOKEN_HEADER]: `${c.deviceId}.${c.secret}`,
  });

  return {
    /** Redeems the pairing code (single use, 10 minutes). Returns the credentials to keep. */
    async pair(input: {
      code: string;
      name: string;
      clientVersion: string;
      /** What the body can do. Rendering is granted by default; anything else the user turns on. */
      capabilities: Capability[];
    }): Promise<BodyCredentials> {
      const secret = base64url(random(32));
      const res = PairBodyResponseSchema.parse(
        await call('/devices/pair', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...input,
            protocolVersions: { min: 1, max: DEVICE_PROTOCOL_VERSION },
            secret,
          }),
        }),
      );
      return { deviceId: res.deviceId, secret };
    },

    /** `seq` must grow with every beat (milliseconds since epoch work well). */
    async heartbeat(
      creds: BodyCredentials,
      beat: { seq: number; foreground: boolean; userActive: boolean; clientVersion?: string },
      signal?: AbortSignal,
    ): Promise<void> {
      await call('/devices/body/heartbeat', {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...tokenHeader(creds) },
        body: JSON.stringify({ ...beat, protocolVersion: DEVICE_PROTOCOL_VERSION }),
      });
    },

    /** What to show now. `pet` is null when nothing may be shown. */
    async state(creds: BodyCredentials, signal?: AbortSignal): Promise<BodyState> {
      return BodyStateSchema.parse(
        await call('/devices/body/pet', { method: 'GET', headers: tokenHeader(creds), signal }),
      );
    },
  };
}

export type BodyClient = ReturnType<typeof createBodyClient>;

export interface RunBodyOptions {
  client: BodyClient;
  creds: BodyCredentials;
  clientVersion: string;
  onState(state: BodyState): void;
  /** Transient errors (network, 5xx); the loop keeps going. */
  onError?(error: unknown): void;
  /** Someone touched or looked at the body since the last beat. */
  userActive?(): boolean;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Waits ms or until aborted; the abort listener is removed either way (long-running loop). */
export const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });

/**
 * Beat, fetch the state, show it, wait; until aborted or revoked. Returns
 * 'revoked' when the user removed the device (pair again), else 'stopped'.
 */
export async function runBody(o: RunBodyOptions): Promise<'revoked' | 'stopped'> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? defaultSleep;
  let lastSeq = 0;
  let wait = 5_000;
  while (!o.signal?.aborted) {
    try {
      const seq = Math.max(now(), lastSeq + 1);
      lastSeq = seq;
      // The signal reaches fetch too: aborting stops a stalled request at once.
      await o.client.heartbeat(
        o.creds,
        {
          seq,
          foreground: true,
          userActive: o.userActive?.() ?? false,
          clientVersion: o.clientVersion,
        },
        o.signal,
      );
      const state = await o.client.state(o.creds, o.signal);
      o.onState(state);
      wait = state.nextPollMs;
    } catch (e) {
      if (o.signal?.aborted) break;
      if (e instanceof BodyError && e.revoked) return 'revoked';
      o.onError?.(e);
      wait = Math.min(wait * 2, 120_000);
    }
    await sleep(wait, o.signal);
  }
  return 'stopped';
}

const FACES: Record<PetMood, string> = {
  happy: '(^_^)',
  content: '(o_o)',
  sleepy: '(-_o)',
  hungry: '(o.o)',
  tired: '(-_-)',
  bored: '(._.)',
  lonely: '(;_;)',
};

/**
 * A tiny ASCII face for small displays (character LCDs, e-ink) without the sprite art.
 * Sleeping always shows closed eyes; an empty home while the pet is away.
 */
export function faceFor(state: BodyState): string {
  const pet: PetView | null = state.pet;
  if (!pet) return '';
  if (state.away) return '( ) ...';
  if (pet.stage === 'egg') return '(   )';
  if (pet.state.mode === 'asleep') return '(-_-) z';
  return FACES[pet.mood];
}
