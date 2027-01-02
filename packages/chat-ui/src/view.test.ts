import type { ChatMessageView } from '@pet-agent/protocol';
import { describe, expect, it } from 'vitest';
import { chatView, placeTasks, tasksHere } from './view';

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
      suggestion: null,
    });
  });

  it('offers it for a message without an answer, but not while the reply is open', () => {
    expect(view([msg('a')])).toMatchObject({ regenerable: 'a', lastReply: null, unanswered: true });
    expect(view([msg('a')], true)).toMatchObject({ regenerable: null, unanswered: false });
  });

  it('suggests only right after the reply', () => {
    const reply = { ...pet('b'), suggestion: 'Blau' };
    expect(view([msg('a'), reply]).suggestion).toBe('Blau');
    expect(view([msg('a'), reply], true).suggestion).toBeNull();
    expect(view([msg('a'), reply], false, false).suggestion).toBeNull();
    expect(view([msg('a'), reply, msg('c')]).suggestion).toBeNull();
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

describe('PC tasks in the conversation', () => {
  const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 8, minute)).toISOString();
  const task = (id: string, text: string, minute: number, conversationId: string | null = 'A') => ({
    id,
    text,
    at: at(minute),
    conversationId,
    busy: false,
  });

  it('stand where they were given, also when the conversation went on', () => {
    const messages = [
      msg('m1', { content: 'male einen Kreis', createdAt: at(1) }),
      msg('m2', { role: 'pet', kind: 'notice', createdAt: at(2) }),
      msg('m3', { content: 'danke', createdAt: at(5) }),
    ];
    const placed = placeTasks(messages, [
      task('late', 'Öffne Word', 9),
      task('again', 'male einen Kreis', 4),
      task('circle', 'male einen Kreis', 3),
      task('early', 'Öffne Paint', 0),
    ]);
    expect(placed.map((p) => [p.task.id, p.after, p.message])).toEqual([
      ['early', null, null],
      ['circle', 'm2', 'm1'],
      // One message, one task: the second one shows its own words.
      ['again', 'm2', null],
      ['late', 'm3', null],
    ]);
  });

  it('belong to their conversation, but a running one is always in sight', () => {
    const a = task('a', 'x', 1);
    const b = task('b', 'x', 2, 'B');
    const old = task('old', 'x', 0, null);
    const running = { ...b, id: 'r', busy: true };
    const all = [old, a, b, running];
    const conversation = { id: 'A', title: null, startedAt: at(1), lastMessageAt: null };
    const ids = (chat: Parameters<typeof tasksHere>[1]) => tasksHere(all, chat).map((x) => x.id);
    expect(ids({ conversation: conversation as never })).toEqual(['a', 'r']);
    expect(ids({ conversation: null })).toEqual(['old', 'r']);
    expect(ids(null)).toEqual(['old', 'a', 'b', 'r']);
  });
});
