'use client';
import { createApiClient } from '@pet-agent/api-client';
import {
  createChatSync,
  INITIAL_CHAT,
  placeTasks,
  tasksHere,
  type ChatState,
  type ChatSync,
} from '@pet-agent/chat-ui';
import { PetChat, type PetChatProps } from '@pet-agent/chat-ui/dom';
import '@pet-agent/chat-ui/chat.css';
import { asksUser, routeText, waitsForAnswer } from '@pet-agent/core';
import { createTranslator, type AppLocale } from '@pet-agent/i18n';
import { CHAT_HINTS, PC_TEXT_MAX } from '@pet-agent/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '@/components/ui';
import { usePetChannel } from '@/lib/pet/channel';
import { usePc } from '../pc/usePc';
import { ChatPcTask } from './ChatPcTask';
import { useSpeech } from './useSpeech';

interface Props {
  locale: AppLocale;
  petId: string;
  petName: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

/**
 * Chat with the pet (criterion 9). Every pet message carries an AI marker (plan 25).
 * Its input also takes tasks for the user's PC (ADR 0036).
 */
export function ChatPanel({ locale, petId, petName, supabaseUrl, supabaseAnonKey }: Props) {
  const t = useMemo(() => createTranslator(locale), [locale]);
  const [chat, setChat] = useState<ChatState>(INITIAL_CHAT);
  const sync = useRef<ChatSync | null>(null);
  const speech = useSpeech(chat, locale);
  const pc = usePc();
  const pcReady = pc.readiness === 'ready';
  const runOnPc = (value: string, conversationId = chat.conversation?.id) =>
    pc.run(value, conversationId);
  /** The sync hands messages over that the pet gave to the PC. */
  const latestRun = useRef(runOnPc);
  useEffect(() => {
    latestRun.current = runOnPc;
  });

  useEffect(() => {
    const running = createChatSync({
      api: createApiClient({ baseUrl: '', getAccessToken: () => null }),
      petId,
      locale,
      newId: () => crypto.randomUUID(),
      onChange: setChat,
      onPcTask: (wish) => void latestRun.current(wish.text, wish.conversationId),
    });
    sync.current = running;
    void running.load();
    return () => {
      running.stop();
      sync.current = null;
    };
  }, [petId, locale]);

  usePetChannel(petId, supabaseUrl, supabaseAnonKey, (event) => {
    // (Re)connected: fetch what other devices wrote while the channel was down.
    if (event === null || CHAT_HINTS.includes(event)) void sync.current?.load();
    if (event === null || event === 'pc.command.changed') void pc.loadCommands();
  });

  // The user's commands stand in the conversation where they were given (ADR 0041).
  const tasks = placeTasks(
    chat.messages,
    tasksHere(
      pc.commands.map((c) => ({
        ...c,
        at: c.createdAt,
        busy: c.status === 'pending' || c.status === 'running',
      })),
      chat,
    ),
  );
  const newest = tasks.at(-1)?.task ?? null;

  const host: PetChatProps['host'] = {
    chat,
    async send(id, text, replaces) {
      pc.clearError();
      const way = replaces
        ? 'chat'
        : routeText(text, {
            chat: chat.consented !== false,
            pc: pcReady,
            petDecides: chat.viaDesktop,
            answersPc: waitsForAnswer(
              newest && { asks: asksUser(newest), at: newest.at },
              new Date(),
            ),
          });
      if (way === 'pc') return runOnPc(text);
      return way === 'chat' && ((await sync.current?.send(id, text, replaces)) ?? false);
    },
    regenerate: async (id) => sync.current?.regenerate(id),
    open: async (id) => sync.current?.open(id),
    remove: async (id) => sync.current?.remove(id),
    stopReply: async () => sync.current?.stopReply(),
    consent: async () => sync.current?.consent(),
  };

  // The pet took a message for talk, or cannot tell: the user can still say so.
  const mine = chat.messages.findLast((m) => m.role === 'user');
  const canRun =
    pcReady &&
    !pc.current &&
    !pc.busy &&
    mine !== undefined &&
    mine.content.length <= PC_TEXT_MAX &&
    !tasks.some((p) => p.message === mine.id) &&
    chat.messages.at(-1)?.kind !== 'crisis' &&
    !(chat.pending && chat.viaDesktop);

  return (
    <div className="flex flex-col gap-4">
      <Card className="max-sm:p-4">
        <PetChat
          host={host}
          t={t}
          petName={petName}
          pc={pcReady}
          links
          speech={speech}
          pendingHint={chat.viaDesktop ? t('chat.viaDesktop') : null}
          error={pc.error ? t(pc.error) : null}
          inline={tasks.map(({ task, after, message }) => ({
            key: task.id,
            after,
            node: (
              <ChatPcTask
                command={task}
                fromChat={message !== null}
                newest={task === newest}
                pc={pc}
                again={(text) => void runOnPc(text)}
                t={t}
              />
            ),
          }))}
          footer={
            canRun && (
              <button
                type="button"
                className="chat-btn chat-btn-plain chat-run"
                onClick={() => void runOnPc(mine.content)}
              >
                {t('desktop.pc.runMessage')}
              </button>
            )
          }
        />
      </Card>
    </div>
  );
}
