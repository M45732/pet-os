import { ApiClientError, type ApiClient } from '@pet-agent/api-client';
import {
  CHAT_REPLY_MAX_CHARS,
  type FinishChatReplyCommand,
  type PcPast,
} from '@pet-agent/protocol';
import { chooseModel, type AiFailure, type AiModel, type AiResult } from './chatgpt';

/**
 * Writes the pet's chat replies on this PC with the user's ChatGPT plan
 * (ADR 0034). The server hands out one message at a time with a finished prompt
 * and checks and stores the answer; here it is only carried to ChatGPT and back.
 */
export interface ChatRepliesDeps {
  api: Pick<ApiClient, 'claimChatReply' | 'finishChatReply'>;
  /** This PC's id, null until it is registered. */
  deviceId: () => string | null;
  /** The user switched replies on for this PC. */
  enabled: () => boolean;
  /** PC control is on: ChatGPT may hand a message over to the PC (ADR 0036). */
  pcTasks: () => boolean;
  /** Tasks given at this PC, so that the pet knows how they ended (ADR 0037). */
  pcPast: () => readonly PcPast[];
  savedModel: () => string | null;
  models: () => Promise<AiResult<AiModel[]>>;
  answer: (
    model: string,
    messages: readonly { role: string; content: string }[],
  ) => Promise<AiResult<string>>;
}

export interface ChatReplies {
  /** Call whenever a reply is open; repeated calls while one is written do nothing. */
  kick(): Promise<void>;
  /** Sign-out or another account: an answer still under way is dropped. */
  stop(): void;
}

const RETRY_AFTER_MS = [2_000, 5_000];

export function createChatReplies(deps: ChatRepliesDeps): ChatReplies {
  let stopped = false;
  let working = false;
  let models: AiModel[] | null = null;
  const active = () => !stopped && deps.enabled();

  /** null: switched off meanwhile, so nothing may go to ChatGPT any more. */
  async function write(
    messages: readonly { role: string; content: string }[],
  ): Promise<{ model: string; text: string } | AiFailure | null> {
    if (!active()) return null;
    if (!models?.length) {
      const list = await deps.models();
      if (!active()) return null;
      if (!list.ok) return list.failure;
      models = list.value;
    }
    const model = chooseModel(models, deps.savedModel());
    if (!model) return 'not_eligible';
    const answer = await deps.answer(model, messages);
    if (answer.ok) return { model, text: answer.value };
    models = null; // the account or its models may have changed
    return answer.failure;
  }

  /** Repeats after a network error; a repeated result is refused, never stored twice. */
  async function finish(taskId: string, cmd: FinishChatReplyCommand): Promise<void> {
    for (const wait of [...RETRY_AFTER_MS, null]) {
      try {
        return await deps.api.finishChatReply(taskId, cmd);
      } catch (e) {
        const network = e instanceof ApiClientError && e.code === 'network';
        if (!network || wait === null || stopped) throw e;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  async function kick(): Promise<void> {
    if (working) return;
    working = true;
    try {
      while (active()) {
        const deviceId = deps.deviceId();
        if (!deviceId) return;
        const { task } = await deps.api.claimChatReply(deviceId, deps.pcTasks(), deps.pcPast());
        if (!task) return;
        const reply = await write(task.messages);
        if (stopped || reply === null) return;
        await finish(
          task.id,
          typeof reply === 'string'
            ? { outcome: 'failed', deviceId, reason: reply === 'limit' ? 'limit' : 'unavailable' }
            : {
                outcome: 'answer',
                deviceId,
                model: reply.model,
                text: reply.text.slice(0, CHAT_REPLY_MAX_CHARS),
              },
        );
      }
    } catch {
      /* The message stays open: the next hint or poll of the chat tries again. */
    } finally {
      working = false;
    }
  }

  return {
    kick,
    stop: () => {
      stopped = true;
    },
  };
}
