import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, classifyDeviceFailure, createApiClient } from './index';

const uuid = '0b0e7c3e-5d1f-4a43-9a6c-1f3a3f3b2a11';
const profile = {
  id: uuid,
  displayName: 'Mo',
  locale: 'de',
  birthYear: null,
  createdAt: '2026-12-14T12:00:00Z',
  updatedAt: '2026-12-14T12:00:00Z',
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('api client', () => {
  it('sends bearer token and idempotency key', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { profile, replayed: false }));
    const client = createApiClient({
      baseUrl: 'https://x.test/',
      getAccessToken: () => 'tok',
      fetch: fetchMock as unknown as typeof fetch,
      newId: () => 'key-1',
    });
    const res = await client.updateProfile({ displayName: 'Mo' });
    expect(res.profile.displayName).toBe('Mo');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x.test/api/v1/me/profile');
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect((init.headers as Record<string, string>)['idempotency-key']).toBe('key-1');
  });

  it('maps API errors', async () => {
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => null,
      fetch: (async () =>
        jsonResponse(401, {
          error: { code: 'unauthorized', message: 'no session' },
        })) as unknown as typeof fetch,
    });
    await expect(client.getMe()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });

  it('rejects unexpected response shapes', async () => {
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 't',
      fetch: (async () => jsonResponse(200, { nope: true })) as unknown as typeof fetch,
    });
    await expect(client.getMe()).rejects.toBeInstanceOf(ApiClientError);
  });

  it('reports network failures', async () => {
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 't',
      fetch: (async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch,
    });
    await expect(client.exportData()).rejects.toMatchObject({ code: 'network' });
  });

  it('sends pet actions with an idempotency key and maps refusals', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createApiClient({
      baseUrl: 'https://x.test/',
      getAccessToken: () => 't',
      newId: () => 'key-1',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return jsonResponse(409, { error: { code: 'conflict', message: 'pet_asleep' } });
      }) as unknown as typeof fetch,
    });
    await expect(
      client.petAction('7b0c1f7e-2a4c-4f7e-9b1a-3f2d1c0b9a88', 'play'),
    ).rejects.toMatchObject({ status: 409, code: 'conflict', message: 'pet_asleep' });
    expect(calls[0]?.url).toBe('https://x.test/api/v1/pet/actions/play');
    expect((calls[0]?.init.headers as Record<string, string>)['idempotency-key']).toBe('key-1');
  });

  it('returns null when the user has no pet yet', async () => {
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 't',
      fetch: (async () => jsonResponse(200, { pet: null })) as unknown as typeof fetch,
    });
    await expect(client.getPet()).resolves.toBeNull();
  });
});

describe('device endpoints', () => {
  it('sends the device token header and classifies failures', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(403, { error: { code: 'forbidden', message: 'device_unknown' } }),
    );
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 'tok',
      fetch: fetchMock as unknown as typeof fetch,
    });
    const err = await client
      .heartbeat('dev.secret', { seq: 1, foreground: true, userActive: false, protocolVersion: 1 })
      .catch((e: unknown) => e);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x.test/api/v1/devices/heartbeat');
    expect((init.headers as Record<string, string>)['x-device-token']).toBe('dev.secret');
    expect(classifyDeviceFailure(err)).toBe('revoked');
    expect(classifyDeviceFailure(new ApiClientError(426, 'upgrade_required', 'x'))).toBe(
      'unsupported',
    );
    expect(classifyDeviceFailure(new ApiClientError(409, 'conflict', 'heartbeat_replayed'))).toBe(
      'replayed',
    );
    expect(classifyDeviceFailure(new ApiClientError(0, 'network', 'x'))).toBe('transient');
  });

  it('selects presence with PUT and an idempotency key', async () => {
    const presence = {
      primaryDeviceId: null,
      mode: 'auto',
      manualDeviceId: null,
      reason: 'all_offline',
      since: null,
      leaseExpiresAt: null,
      version: 0,
      lastTransition: null,
    };
    const fetchMock = vi.fn(async () => jsonResponse(200, { presence, replayed: false }));
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => null,
      fetch: fetchMock as unknown as typeof fetch,
      newId: () => 'key-9',
    });
    expect(await client.selectPresence(null)).toEqual(presence);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>)['idempotency-key']).toBe('key-9');
  });
});

describe('AI companion calls', () => {
  const msg = {
    id: uuid,
    role: 'pet',
    kind: 'crisis',
    content: 'Hilfe',
    aiGenerated: true,
    createdAt: '2026-12-19T12:00:00Z',
  };

  it('sends a chat message with an idempotency key and parses crisis resources', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(201, {
        message: { ...msg, role: 'user', kind: 'chat', aiGenerated: false },
        reply: msg,
        taskId: null,
        crisisResources: [
          { name: 'TelefonSeelsorge', contact: '0800 111 0 111', url: null, note: null },
        ],
      }),
    );
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 'tok',
      fetch: fetchMock as unknown as typeof fetch,
      newId: () => 'key-9',
    });
    const res = await client.sendChat({ petId: uuid, text: 'hi', locale: 'de' });
    expect(res.crisisResources?.[0]?.contact).toBe('0800 111 0 111');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x.test/api/v1/chat');
    expect((init.headers as Record<string, string>)['idempotency-key']).toBe('key-9');
  });

  it('rejects a provider response that would contain more than a key hint', async () => {
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 'tok',
      fetch: (async () =>
        jsonResponse(201, {
          connection: {
            id: uuid,
            provider: 'openrouter',
            authType: 'user_api_key',
            label: 'k',
            keyHint: 'sk-or-v1-full-key',
            status: 'active',
            createdAt: '2026-12-19T12:00:00Z',
            lastUsedAt: null,
          },
        })) as unknown as typeof fetch,
      newId: () => 'k',
    });
    await expect(
      client.connectProvider({
        provider: 'openrouter',
        label: 'k',
        apiKey: 'sk-12345678',
        consents: [],
      }),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('personal runner calls', () => {
  it('creates pairing codes, lists and revokes runtimes', async () => {
    const calls: [string, RequestInit][] = [];
    const runtime = {
      id: uuid,
      name: 'Home PC',
      runtimeMode: 'personal_local',
      status: 'active',
      clientVersion: '0.1.0',
      providers: ['ollama'],
      keyFingerprint: 'abcdefgh',
      online: true,
      lastSeenAt: '2026-12-19T12:00:00.000Z',
      createdAt: '2026-12-19T11:00:00.000Z',
    };
    const client = createApiClient({
      baseUrl: 'https://x.test',
      getAccessToken: () => 'tok',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push([url, init]);
        if (url.endsWith('/runtimes/pairing')) {
          return jsonResponse(201, { code: 'ABCD2345', expiresAt: '2026-12-19T12:10:00.000Z' });
        }
        if (init.method === 'DELETE') return jsonResponse(200, { revoked: true, runtimeId: uuid });
        return jsonResponse(200, { runtimes: [runtime] });
      }) as unknown as typeof fetch,
    });
    expect((await client.createPairingCode()).code).toBe('ABCD2345');
    expect(await client.listRuntimes()).toEqual([runtime]);
    await client.revokeRuntime(uuid);
    expect(calls.map(([u, i]) => `${i.method} ${u}`)).toEqual([
      'POST https://x.test/api/v1/runtimes/pairing',
      'GET https://x.test/api/v1/runtimes',
      `DELETE https://x.test/api/v1/runtimes/${uuid}`,
    ]);
  });
});
