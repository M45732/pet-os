import type { PcCommandRow } from '@pet-agent/core';
import type { PcAction, PcReport } from '@pet-agent/protocol';

export type PcFailureReason =
  | 'conflict'
  | 'not_found'
  /** The PC's own session, or an unknown device or token. */
  | 'own_session'
  /** Only the browser that sent the command may answer. */
  | 'other_browser'
  /** Web control is not switched on at that PC. */
  | 'off'
  /** The PC is offline, or the question is no longer open. */
  | 'closed'
  | 'busy'
  | 'paused'
  | 'error';

type Outcome<T> = Promise<{ ok: true; value: T } | { ok: false; reason: PcFailureReason }>;

/** Privileged writes for PC commands (service role, ADR 0031). */
export interface PcAdminDb {
  create(
    userId: string,
    key: string,
    requestHash: string,
    command: {
      id: string;
      deviceId: string;
      text: string;
      plan: PcAction[] | null;
      conversationId: string | null;
    },
    sessionId: string | null,
  ): Outcome<PcCommandRow>;
  answer(
    userId: string,
    commandId: string,
    questionId: string,
    approve: boolean,
    sessionId: string | null,
  ): Outcome<PcCommandRow>;
  cancel(userId: string, commandId: string): Outcome<PcCommandRow>;
  claim(userId: string, deviceId: string, tokenHash: string): Outcome<PcCommandRow | null>;
  report(
    userId: string,
    deviceId: string,
    tokenHash: string,
    commandId: string,
    report: PcReport,
  ): Outcome<{ stop: boolean; answer: boolean | null }>;
}

export interface PcReadDb {
  list(): Promise<PcCommandRow[]>;
  exportAll(): Promise<Record<string, unknown>[]>;
}
