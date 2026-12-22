import type { BodyState } from '@pet-agent/protocol';
import { describe, expect, it, vi } from 'vitest';
import { BodyError, createBodyClient, defaultSleep, faceFor, runBody } from './index';

const DEVICE = '2b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a22';

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const STATE: BodyState = { pet: null, role: 'secondary', away: false, nextPollMs: 30_000 };

describe('body client', () => {
  it('pairs with a fresh 32-byte secret and keeps it on the device', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      reply(201, { deviceId: DEVICE, protocolVersion: 1 }),
    );
    const client = createBodyClient({
      baseUrl: 'https://app.example/',
      fetch: fetch as unknown as typeof globalThis.fetch,
      randomBytes: (n) => new Uint8Array(n),
    });
    const creds = await client.pair({
      code: 'ABCDE-FGHJK',
      name: 'Shelf',
      clientVersion: '0.1.0',
      capabilities: ['render.pet'],
    });
    expect(creds).toEqual({ deviceId: DEVICE, secret: 'A'.repeat(43) });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://app.example/api/v1/devices/pair');
    expect(JSON.parse(init!.body as string)).toMatchObject({
      code: 'ABCDE-FGHJK',
      secret: 'A'.repeat(43),
      protocolVersions: { min: 1, max: 1 },
    });
  });

  it('sends the device token and surfaces API errors', async () => {
    const fetch = vi.fn(async () =>
      reply(403, { error: { code: 'forbidden', message: 'device_unknown' } }),
    );
    const client = createBodyClient({
      baseUrl: 'https://app.example',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    const err = await client.state({ deviceId: DEVICE, secret: 's' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BodyError);
    expect((err as BodyError).revoked).toBe(true);
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['x-device-token']).toBe(`${DEVICE}.s`);
  });
});

describe('runBody', () => {
  it('beats with growing seq, shows the state and stops when revoked', async () => {
    const seqs: number[] = [];
    const shown: BodyState[] = [];
    let calls = 0;
    const client = {
      heartbeat: vi.fn(async (_c: unknown, beat: { seq: number }) => {
        seqs.push(beat.seq);
        if (++calls === 3) throw new BodyError(403, 'forbidden', 'device_unknown');
      }),
      state: vi.fn(async () => STATE),
      pair: vi.fn(),
    };
    const result = await runBody({
      client,
      creds: { deviceId: DEVICE, secret: 's' },
      clientVersion: '0.1.0',
      onState: (s) => shown.push(s),
      now: () => 1000, // a stuck clock must not repeat a sequence number
      sleep: async () => {},
    });
    expect(result).toBe('revoked');
    expect(seqs).toEqual([1000, 1001, 1002]);
    expect(shown).toHaveLength(2);
  });

  it('keeps going after transient errors and stops when aborted', async () => {
    const stop = new AbortController();
    const errors: unknown[] = [];
    const client = {
      heartbeat: vi.fn(async () => {
        throw new BodyError(503, 'unavailable', 'down');
      }),
      state: vi.fn(),
      pair: vi.fn(),
    };
    const result = await runBody({
      client,
      creds: { deviceId: DEVICE, secret: 's' },
      clientVersion: '0.1.0',
      onState: () => {},
      onError: (e) => {
        errors.push(e);
        if (errors.length === 2) stop.abort();
      },
      signal: stop.signal,
      sleep: async () => {},
    });
    expect(result).toBe('stopped');
    expect(errors).toHaveLength(2);
  });

  it('aborts a stalled request through the signal', async () => {
    const stop = new AbortController();
    let seen: AbortSignal | undefined;
    const fetchStub = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const client = createBodyClient({
      baseUrl: 'https://pet.example',
      fetch: fetchStub as typeof fetch,
    });
    const errors: unknown[] = [];
    const run = runBody({
      client,
      creds: { deviceId: DEVICE, secret: 's' },
      clientVersion: '0.1.0',
      onState: () => {},
      onError: (e) => errors.push(e),
      signal: stop.signal,
      sleep: async () => {},
    });
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
    stop.abort();
    expect(await run).toBe('stopped');
    expect(seen).toBe(stop.signal);
    expect(errors).toHaveLength(0);
  });
});

describe('defaultSleep', () => {
  it('removes its abort listener when the wait ends', async () => {
    const ctrl = new AbortController();
    const remove = vi.spyOn(ctrl.signal, 'removeEventListener');
    for (let i = 0; i < 3; i++) await defaultSleep(1, ctrl.signal);
    expect(remove).toHaveBeenCalledTimes(3);
    const pending = defaultSleep(60_000, ctrl.signal);
    ctrl.abort();
    await pending;
    expect(remove).toHaveBeenCalledTimes(4);
  });
});

describe('faceFor', () => {
  it('shows nothing without a pet and an empty home while away', () => {
    expect(faceFor(STATE)).toBe('');
    const pet = {
      stage: 'baby',
      mood: 'happy',
      state: { mode: 'awake' },
    } as unknown as BodyState['pet'];
    expect(faceFor({ ...STATE, pet })).toBe('(^_^)');
    expect(faceFor({ ...STATE, pet, away: true })).toBe('( ) ...');
    const asleep = { ...pet!, state: { ...pet!.state, mode: 'asleep' } } as BodyState['pet'];
    expect(faceFor({ ...STATE, pet: asleep })).toBe('(-_-) z');
  });
});
