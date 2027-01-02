import { ApiClientError } from '@pet-agent/api-client';
import type {
  AiSettings,
  ChatHistoryResponse,
  ChatMessageView,
  ConversationView,
  SendChatCommand,
} from '@pet-agent/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatStateSchema, createChatSync, pollDelay, type ChatState } from './sync';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const message = (n: number, role: 'user' | 'pet', content: string): ChatMessageView => ({
  id: uuid(n),
  role,
  kind: 'chat',
  content,
  aiGenerated: role === 'pet',
  createdAt: '2026-12-31T12:00:00.000Z',
});

const conversation = (n: number): ConversationView => ({
  id: uuid(n),
  title: null,
  startedAt: '2026-12-31T12:00:00.000Z',
  lastMessageAt: null,
});

/** A server with one pet, shared by all clients of the user. */
function server(consents: string[] = ['ai_processing', 'third_country_transfer']) {
  const chat: ChatHistoryResponse = {
    conversation: conversation(700),
    conversations: [conversation(700)],
    messages: [],
    pending: false,
    pendingTasks: [],
    replyWaiting: false,
    pcTasks: [],
    crisisResources: null,
  };
  const settings = { aiConsents: consents, providerMode: 'managed' } as unknown as AiSettings;
  const keys = new Map<string, ChatMessageView>();
  const history = () => Promise.resolve({ ...chat, messages: [...chat.messages] });
  const api = {
    getChat: vi.fn(history),
    getAiSettings: vi.fn(() => Promise.resolve(settings)),
    updateAiSettings: vi.fn((p: Partial<AiSettings>) => {
      if (p.providerMode) settings.providerMode = p.providerMode;
      if (p.aiConsents) settings.aiConsents = p.aiConsents;
      return Promise.resolve(settings);
    }),
    regenerateChat: vi.fn(() => {
      chat.pending = true;
      return Promise.resolve({ taskId: uuid(901), replayed: false });
    }),
    openConversation: vi.fn((_pet: string, id: string) => {
      chat.conversation = { ...conversation(700), id };
      chat.messages = [];
      chat.crisisResources = null;
      return Promise.resolve();
    }),
    deleteConversation: vi.fn(() => Promise.resolve()),
    cancelAgentTask: vi.fn((id: string) => {
      chat.pendingTasks = chat.pendingTasks.filter((t) => t !== id);
      chat.pending = chat.pendingTasks.length > 0;
      return Promise.resolve();
    }),
    sendChat: vi.fn((cmd: SendChatCommand, key?: string) => {
      const known = keys.get(key!);
      const mine = known ?? message(chat.messages.length + 1, 'user', cmd.text);
      if (!known) {
        keys.set(key!, mine);
        const edited = chat.messages.findIndex((m) => m.id === cmd.replaces);
        if (edited >= 0) chat.messages.splice(edited);
        chat.messages.push(mine);
        chat.pending = true;
      }
      return Promise.resolve({
        message: mine,
        reply: null,
        taskId: uuid(900),
        crisisResources: null,
      });
    }),
  };
  return { api, chat, history };
}

function client(api: ReturnType<typeof server>['api']) {
  const states: ChatState[] = [];
  const onPc: string[] = [];
  const places: (string | undefined)[] = [];
  const sync = createChatSync({
    api,
    petId: uuid(500),
    locale: 'de',
    newId: () => uuid(701),
    onChange: (s) => states.push(ChatStateSchema.parse(s)),
    onPcTask: (wish) => {
      onPc.push(wish.text);
      places.push(wish.conversationId);
    },
  });
  return { sync, onPc, places, now: () => states.at(-1)! };
}

const network = () => Promise.reject(new ApiClientError(0, 'network', 'offline'));

describe('chat sync', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('starts a task on the PC only where it was written, and once', async () => {
    const { api, chat } = server();
    const pc = client(api);
    const other = client(api);
    await pc.sync.load();
    await other.sync.load();
    await pc.sync.send(uuid(1), 'Male einen Kreis in Paint');
    expect(pc.onPc).toEqual([]);
    chat.pending = false;
    chat.pcTasks.push(uuid(900));
    await pc.sync.load();
    await pc.sync.load();
    await other.sync.load();
    expect(pc.onPc).toEqual(['Male einen Kreis in Paint']);
    expect(other.onPc).toEqual([]);
  });

  it('remembers where a PC task was given when another conversation is open by then', async () => {
    const { api, chat } = server();
    chat.conversation = conversation(700);
    const { sync, onPc, places } = client(api);
    await sync.load();
    await sync.send(uuid(1), 'Male einen Kreis in Paint');
    await sync.open(uuid(702));
    chat.pcTasks.push(uuid(900));
    await sync.load();
    expect(onPc).toEqual(['Male einen Kreis in Paint']);
    expect(places).toEqual([uuid(700)]);
  });

  it('shows a message and its reply on both clients', async () => {
    const { api, chat } = server();
    const pc = client(api);
    const web = client(api);
    await pc.sync.load();
    await web.sync.load();
    await pc.sync.send(uuid(1), 'Hallo');
    expect(pc.now()).toMatchObject({ sent: uuid(1), pending: true, busy: false });
    await web.sync.load(); // realtime hint
    expect(web.now().messages.map((m) => m.content)).toEqual(['Hallo']);

    chat.messages.push(message(2, 'pet', 'Hi!'));
    chat.pending = false;
    await vi.advanceTimersByTimeAsync(3_000); // no hint: polling finds the reply
    expect(pc.now().messages.map((m) => m.content)).toEqual(['Hallo', 'Hi!']);
    expect(pc.now().pending).toBe(false);
    pc.sync.stop();
    web.sync.stop();
  });

  it('sends a message once when the first answer got lost', async () => {
    const { api, chat } = server();
    const pc = client(api);
    await pc.sync.load();
    const real = api.sendChat.getMockImplementation()!;
    api.sendChat.mockImplementationOnce(async (cmd, key) => {
      await real(cmd, key);
      return network();
    });
    await pc.sync.send(uuid(1), 'Hallo');
    expect(pc.now()).toMatchObject({ sent: null, error: 'errors.generic' });
    await pc.sync.send(uuid(1), 'Hallo');
    expect(pc.now()).toMatchObject({ sent: uuid(1), error: null });
    expect(chat.messages).toHaveLength(1);
    expect(pc.now().messages).toHaveLength(1);
    pc.sync.stop();
  });

  it('ignores a history that was requested before the message', async () => {
    const { api, history } = server();
    const pc = client(api);
    await pc.sync.load();
    let answer = (_: ChatHistoryResponse) => {};
    api.getChat.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const old = await history();
    const slow = pc.sync.load();
    const sending = pc.sync.send(uuid(1), 'Hallo');
    await vi.advanceTimersByTimeAsync(0);
    answer(old);
    await Promise.all([slow, sending]);
    await vi.advanceTimersByTimeAsync(0);
    expect(pc.now().messages.map((m) => m.content)).toEqual(['Hallo']);
    pc.sync.stop();
  });

  it('asks for consent, keeps other consents and notices changes made elsewhere', async () => {
    const { api } = server(['background_execution']);
    const pc = client(api);
    const other = client(api);
    await pc.sync.load();
    await other.sync.load();
    expect(pc.now().consented).toBe(false);
    await pc.sync.consent();
    expect(pc.now().consented).toBe(true);
    expect(api.updateAiSettings).toHaveBeenCalledWith({
      aiConsents: ['background_execution', 'ai_processing', 'third_country_transfer'],
    });
    await other.sync.load();
    expect(other.now().consented).toBe(true);
    await api.updateAiSettings({ aiConsents: [] }); // withdrawn on the web
    await pc.sync.load();
    expect(pc.now().consented).toBe(false);
    pc.sync.stop();
    other.sync.stop();
  });

  it('switches replies to ChatGPT on this PC with the consents that needs', async () => {
    const { api } = server([]);
    const pc = client(api);
    await pc.sync.load();
    await pc.sync.setViaDesktop(true);
    expect(api.updateAiSettings).toHaveBeenCalledWith({
      providerMode: 'desktop',
      aiConsents: ['ai_processing', 'third_country_transfer', 'background_execution'],
    });
    expect(pc.now()).toMatchObject({ viaDesktop: true, consented: true, sharedWithChatGpt: true });
    await pc.sync.setViaDesktop(false);
    expect(pc.now()).toMatchObject({ viaDesktop: false, sharedWithChatGpt: false });
    pc.sync.stop();
  });

  it('recovers when the first load fails, and stays silent after stop', async () => {
    const { api } = server();
    api.getChat.mockImplementationOnce(network);
    const pc = client(api);
    await pc.sync.load();
    expect(pc.now()).toMatchObject({ loaded: false, error: 'errors.generic' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pc.now()).toMatchObject({ loaded: true, error: null });
    pc.sync.stop();
    const calls = api.getChat.mock.calls.length;
    await pc.sync.send(uuid(1), 'Hallo');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(api.getChat).toHaveBeenCalledTimes(calls);
    expect(api.sendChat).not.toHaveBeenCalled();
  });

  it('polls less often the longer a reply takes', () => {
    expect(pollDelay(true, 0)).toBe(2_500);
    expect(pollDelay(true, 3)).toBeGreaterThan(8_000);
    expect(pollDelay(true, 50)).toBe(60_000);
    expect(pollDelay(false, 0)).toBe(60_000);
    // Without realtime nothing else tells of a reply.
    expect(pollDelay(true, 50, false)).toBe(10_000);
    expect(pollDelay(false, 0, false)).toBe(30_000);
  });

  it('sends into the conversation that is shown, and retries the very same command', async () => {
    const { api, chat } = server();
    const { sync, now } = client(api);
    await sync.load();
    api.sendChat.mockImplementationOnce(network);
    expect(await sync.send(uuid(1), 'Hallo')).toBe(false);
    expect(now()).toMatchObject({ failed: uuid(1), sent: null, error: 'errors.generic' });
    // Another device opened another conversation in between.
    chat.conversation = conversation(702);
    await sync.load();
    expect(await sync.send(uuid(1), 'Hallo')).toBe(true);
    expect(now()).toMatchObject({ failed: null, sent: uuid(1) });
    expect(api.sendChat.mock.calls[1]).toEqual(api.sendChat.mock.calls[0]);
    expect(api.sendChat.mock.calls[0]![0].conversationId).toBe(uuid(700));
  });

  it('replaces a message and everything after it', async () => {
    const { api, chat } = server();
    chat.messages.push(
      message(1, 'user', 'a'),
      message(2, 'pet', 'b'),
      message(3, 'user', 'c'),
      message(4, 'pet', 'd'),
    );
    const { sync, now } = client(api);
    await sync.load();
    await sync.send(uuid(9), 'neu', uuid(3));
    expect(now().messages.map((m) => m.content)).toEqual(['a', 'b', 'neu']);
  });

  it('refuses a second message while one is on its way', async () => {
    const { api } = server();
    const { sync, now } = client(api);
    await sync.load();
    const first = sync.send(uuid(1), 'eins');
    expect(await sync.send(uuid(2), 'zwei')).toBe(false);
    expect(now().failed).toBe(uuid(2));
    expect(await first).toBe(true);
    expect(api.sendChat).toHaveBeenCalledTimes(1);
  });

  it('starts a PC task again when the new reply hands the message over', async () => {
    const { api, chat } = server();
    chat.messages.push(message(1, 'user', 'Öffne Paint'), message(2, 'pet', 'Hm?'));
    const { sync, onPc } = client(api);
    await sync.load();
    await sync.regenerate(uuid(1));
    chat.pending = false;
    chat.pcTasks.push(uuid(901));
    await sync.load();
    expect(onPc).toEqual(['Öffne Paint']);
  });

  it('stops every open reply, also when one has just finished', async () => {
    const { api, chat } = server();
    chat.pending = true;
    chat.pendingTasks = [uuid(900), uuid(901)];
    const { sync, now } = client(api);
    await sync.load();
    api.cancelAgentTask.mockImplementationOnce(() => {
      chat.pendingTasks = chat.pendingTasks.slice(1);
      return Promise.reject(new ApiClientError(409, 'conflict', 'task_finished'));
    });
    await sync.stopReply();
    expect(api.cancelAgentTask).toHaveBeenCalledTimes(2);
    expect(now()).toMatchObject({ pending: false, pendingTasks: [], error: null });
  });

  it('opens a new conversation without the help of the old one', async () => {
    const { api, chat } = server();
    chat.crisisResources = [{ name: 'Hilfe', contact: '112', url: null, note: null }];
    const { sync, now } = client(api);
    await sync.load();
    expect(now().crisis).toHaveLength(1);
    await sync.open();
    expect(api.openConversation).toHaveBeenCalledWith(uuid(500), uuid(701));
    expect(now()).toMatchObject({ messages: [], crisis: null });
    expect(now().conversation?.id).toBe(uuid(701));
  });
});
