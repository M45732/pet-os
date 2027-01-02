import type { ChatKind, CrisisResource, Locale } from '@pet-agent/protocol';
import { containsSecret } from './memory';
import { extractRememberTags, extractSuggestion } from './prompt';
import {
  checkModelOutput,
  crisisReply,
  crisisResources,
  detectCrisis,
  disclosureReply,
  fallbackReply,
  isDisclosureQuestion,
} from './safety';

/**
 * One chat turn, before and after the model. Crisis and disclosure answers
 * are rule based and never wait for a model (plan 25).
 */

export type ChatPlan =
  | {
      kind: Exclude<ChatKind, 'chat' | 'proactive'>;
      reply: string;
      resources: CrisisResource[] | null;
    }
  | { kind: 'model' };

export interface ChatTurnInput {
  text: string;
  locale: Locale;
  petName: string;
  timezone: string | null;
  killAgent: boolean;
}

export function planChatTurn(input: ChatTurnInput): ChatPlan {
  const level = detectCrisis(input.text);
  if (level !== 'none') {
    return {
      kind: 'crisis',
      reply: crisisReply(input.locale, level),
      resources: crisisResources(input.timezone, input.locale),
    };
  }
  if (isDisclosureQuestion(input.text)) {
    return {
      kind: 'disclosure',
      reply: disclosureReply(input.locale, input.petName),
      resources: null,
    };
  }
  if (input.killAgent) {
    return {
      kind: 'notice',
      reply:
        input.locale === 'de'
          ? 'Meine KI-Funktionen sind gerade pausiert (Not-Aus in den Einstellungen). Ich bin trotzdem da!'
          : 'My AI features are paused right now (kill switch in settings). I am still here!',
      resources: null,
    };
  }
  return { kind: 'model' };
}

export interface FinalReply {
  text: string;
  remember: string[];
  /** What the user might say next (ADR 0042). */
  suggestion: string | null;
  filtered: boolean;
}

/** Post-model: strip memory tags, apply the output filter, fall back if needed. */
export function finalizeModelReply(raw: string, locale: Locale, petName: string): FinalReply {
  const { text: rest, suggestion } = extractSuggestion(raw);
  const { text, remember } = extractRememberTags(rest);
  const verdict = checkModelOutput(text);
  if (verdict.ok) {
    const usable =
      suggestion !== null &&
      checkModelOutput(suggestion).ok &&
      detectCrisis(suggestion) === 'none' &&
      !containsSecret(suggestion);
    return {
      text: verdict.text.slice(0, 2000),
      remember,
      suggestion: usable ? suggestion : null,
      filtered: false,
    };
  }
  const replacement =
    verdict.reason === 'human_claim' ? disclosureReply(locale, petName) : fallbackReply(locale);
  return { text: replacement, remember: [], suggestion: null, filtered: true };
}
