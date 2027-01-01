import type { ChatMessageView } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { chatView } from './view';

const msg = (id: string, over: Partial<ChatMessageView> = {}): ChatMessageView => ({
  id,
  role: 'user',
  kind: 'chat',
  content: id,
  aiGenerated: false,
  createdAt: '2027-01-01T08:00:00.000Z',
  ...over,
});
const pet = (id: string, kind: ChatMessageView['kind'] = 'chat') => msg(id, { role: 'pet', kind });
const view = (messages: ChatMessageView[], pending = false, consented: boolean | null = true) =>
  chatView({ messages, pending, consented });

describe('chatView', () => {
  it('offers another reply to the last message, next to the reply', () => {
    expect(view([msg('a'), pet('b'), msg('c'), pet('d'), pet('e', 'reminder')])).toEqual({
      regenerable: 'c',
      lastReply: 'd',
      unanswered: false,
      editable: true,
    });
  });

  it('offers it for a message without an answer, but not while the reply is open', () => {
    expect(view([msg('a')])).toMatchObject({ regenerable: 'a', lastReply: null, unanswered: true });
    expect(view([msg('a')], true)).toMatchObject({ regenerable: null, unanswered: false });
  });

  it('keeps safety answers', () => {
    expect(view([msg('a'), pet('b', 'crisis')]).regenerable).toBeNull();
    expect(view([msg('a'), pet('b', 'disclosure')]).regenerable).toBeNull();
  });

  it('offers nothing without consent, messages or a chat', () => {
    expect(view([msg('a'), pet('b')], false, false)).toMatchObject({
      regenerable: null,
      editable: false,
    });
    expect(view([pet('a', 'proactive')]).regenerable).toBeNull();
    expect(chatView(null)).toMatchObject({ regenerable: null, editable: false });
  });
});
