import { ApiClientError } from '@pet-agent/api-client';
import type { ClaimChatReplyResponse } from '@pet-agent/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatReplies, type ChatRepliesDeps } from './chat-replies';

const task = (id: string): ClaimChatReplyResponse => ({
  enabled: true,
  task: { id, expiresAt: '2026-12-31T12:03:00.000Z', messages: [{ role: 'user', content: id }] },
});
const nothing: ClaimChatReplyResponse = { enabled: true, task: null };

function setup(waiting: string[], over: Partial<ChatRepliesDeps> = {}) {
  const claimChatReply = vi.fn(async () => {
    const next = waiting.shift();
    return next ? task(next) : nothing;
  });
  const finishChatReply = vi.fn(async () => {});
  const deps = {
    api: { claimChatReply, finishChatReply },
    deviceId: () => 'pc',
    enabled: () => true,
    pcTasks: () => true,
    pcPast: () => [],
    savedModel: () => 'b',
    models: vi.fn(async () => ({
      ok: true as const,
      value: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
      ],
    })),
    answer: vi.fn<ChatRepliesDeps['answer']>(async (_model, messages) => ({
      ok: true,
      value: `re: ${messages[0]!.content}`,
    })),
    ...over,
  } satisfies ChatRepliesDeps;
  return { deps, claimChatReply, finishChatReply, replies: createChatReplies(deps) };
}

describe('chat replies with ChatGPT', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('answers every open message, one after another', async () => {
    const { replies, deps, finishChatReply } = setup(['eins', 'zwei']);
    await Promise.all([replies.kick(), replies.kick()]);
    expect(finishChatReply.mock.calls).toEqual([
      ['eins', { outcome: 'answer', deviceId: 'pc', model: 'b', text: 're: eins' }],
      ['zwei', { outcome: 'answer', deviceId: 'pc', model: 'b', text: 're: zwei' }],
    ]);
    expect(deps.models).toHaveBeenCalledTimes(1);
  });

  it('tells the server how the tasks at this PC ended', async () => {
    const past = [{ text: 'Öffne Paint', at: '2027-01-01T02:00:00.000Z', result: 'completed' }];
    const { replies, claimChatReply } = setup(['eins'], { pcPast: () => past });
    await replies.kick();
    expect(claimChatReply).toHaveBeenCalledWith('pc', true, past);
  });

  it('asks for nothing while switched off or before the PC is registered', async () => {
    for (const over of [{ enabled: () => false }, { deviceId: () => null }]) {
      const { replies, claimChatReply } = setup(['eins'], over);
      await replies.kick();
      expect(claimChatReply).not.toHaveBeenCalled();
    }
  });

  it('tells the user why no answer comes', async () => {
    const limit = setup(['eins'], { answer: async () => ({ ok: false, failure: 'limit' }) });
    await limit.replies.kick();
    expect(limit.finishChatReply).toHaveBeenCalledWith('eins', {
      outcome: 'failed',
      deviceId: 'pc',
      reason: 'limit',
    });
    const out = setup(['eins'], { models: async () => ({ ok: false, failure: 'signed_out' }) });
    await out.replies.kick();
    expect(out.finishChatReply).toHaveBeenCalledWith('eins', {
      outcome: 'failed',
      deviceId: 'pc',
      reason: 'unavailable',
    });
  });

  it('delivers an answer again after a network error, without asking ChatGPT twice', async () => {
    const { replies, deps, finishChatReply } = setup(['eins']);
    finishChatReply.mockRejectedValueOnce(new ApiClientError(0, 'network', 'offline'));
    const done = replies.kick();
    await vi.advanceTimersByTimeAsync(3_000);
    await done;
    expect(finishChatReply).toHaveBeenCalledTimes(2);
    expect(deps.answer).toHaveBeenCalledTimes(1);
  });

  it('sends nothing to ChatGPT once switched off, even in the middle of a message', async () => {
    let on = true;
    const list = { ok: true as const, value: [{ id: 'a', name: 'A' }] };
    const whileListing = setup(['eins'], {
      enabled: () => on,
      models: async () => {
        on = false;
        return list;
      },
    });
    await whileListing.replies.kick();
    expect(whileListing.deps.answer).not.toHaveBeenCalled();

    on = true;
    const whileClaiming = setup(['eins'], { enabled: () => on });
    whileClaiming.claimChatReply.mockImplementationOnce(async () => {
      on = false;
      return task('eins');
    });
    await whileClaiming.replies.kick();
    expect(whileClaiming.deps.models).not.toHaveBeenCalled();
    expect(whileClaiming.deps.answer).not.toHaveBeenCalled();
    expect(whileClaiming.finishChatReply).not.toHaveBeenCalled();
  });

  it('drops an answer that arrives after sign-out', async () => {
    let answer = (_: { ok: true; value: string }) => {};
    const { replies, finishChatReply } = setup(['eins'], {
      answer: () => new Promise((r) => (answer = r)),
    });
    const done = replies.kick();
    await vi.advanceTimersByTimeAsync(0);
    replies.stop();
    answer({ ok: true, value: 'zu spät' });
    await done;
    expect(finishChatReply).not.toHaveBeenCalled();
  });
});
