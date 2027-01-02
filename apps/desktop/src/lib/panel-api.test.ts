import { ApiClientError } from '@pet-agent/api-client';
import type { SettingsApi } from '@pet-agent/settings-ui/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerPanelApi, createPanelApi, PanelApiRequestSchema } from './panel-api';

/** Both windows, with JSON between them as in Tauri's events. */
function windows(api: Partial<SettingsApi> | null, sameUser = () => true) {
  const wire = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
  const panel = createPanelApi((req) => {
    void answerPanelApi(
      api as SettingsApi | null,
      PanelApiRequestSchema.parse(wire(req)),
      sameUser,
    ).then((res) => panel.receive(wire(res)));
  });
  return panel.api;
}

describe('API calls of the settings pages', () => {
  afterEach(() => void vi.useRealTimers());

  it('passes arguments and the answer on', async () => {
    const updateMemory = vi.fn().mockResolvedValue({ id: 'm1', content: 'new' });
    const api = windows({ updateMemory });
    expect(await api.updateMemory('m1', { content: 'new' })).toEqual({ id: 'm1', content: 'new' });
    expect(updateMemory).toHaveBeenCalledWith('m1', { content: 'new' });
  });

  it('a call without an answer value works', async () => {
    const deleteMemory = vi.fn().mockResolvedValue(undefined);
    await expect(windows({ deleteMemory }).deleteMemory('m1')).resolves.toBeUndefined();
  });

  it('refusals keep code and message, other errors say nothing about themselves', async () => {
    const api = windows({
      createMemory: vi.fn().mockRejectedValue(new ApiClientError(409, 'conflict', 'memory_secret')),
      getUsage: vi.fn().mockRejectedValue(new Error('token abc')),
    });
    const refused = api.createMemory({} as never);
    await expect(refused).rejects.toBeInstanceOf(ApiClientError);
    await expect(refused).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
      message: 'memory_secret',
    });
    await expect(api.getUsage()).rejects.toMatchObject({ message: 'failed' });
  });

  it('signed out, or another account by now: no data', async () => {
    await expect(windows(null).getMe()).rejects.toMatchObject({ code: 'unauthorized' });
    const getMe = vi.fn().mockResolvedValue({ user: { email: 'a@example.org' } });
    await expect(windows({ getMe }, () => false).getMe()).rejects.toMatchObject({
      code: 'unauthorized',
    });
  });

  it('only the listed methods can be asked for', () => {
    const req = { id: crypto.randomUUID(), args: [] };
    expect(PanelApiRequestSchema.safeParse({ ...req, method: 'getMe' }).success).toBe(true);
    for (const method of ['registerDevice', 'createSignInCode', 'constructor'])
      expect(PanelApiRequestSchema.safeParse({ ...req, method }).success).toBe(false);
  });

  it('gives up when the pet window does not answer', async () => {
    vi.useFakeTimers();
    const call = expect(createPanelApi(() => undefined).api.getMe()).rejects.toMatchObject({
      code: 'network',
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await call;
  });
});
