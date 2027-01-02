import {
  PC_NEEDS_INPUT,
  PC_REMOTE_CAPABILITY,
  PC_FAILURES,
  PRESENCE_TIMING,
  PcActionSchema,
  PcCommandStatusSchema,
  PcRemoteStepSchema,
  type DeviceView,
  type PcAction,
  type PcCommandView,
  type PcFailure,
  type PcRemoteStep,
} from '@pet-agent/protocol';

/** Row of `pc_commands` as clients may read it (ADR 0031). */
export interface PcCommandRow {
  id: string;
  device_id: string;
  /** The auth session of the browser that sent it. */
  session_id: string;
  text: string;
  plan: unknown;
  status: string;
  cancel_requested: boolean;
  steps: unknown;
  message: string | null;
  failure: string | null;
  question_id: string | null;
  question: string | null;
  question_expires_at: string | null;
  answer: boolean | null;
  created_at: string;
  expires_at: string;
  last_report_at: string | null;
  finished_at: string | null;
  conversation_id?: string | null;
}

/** A running PC reports every few seconds; after this silence it is gone (as in SQL). */
export const PC_SILENT_MS = 60_000;

const time = (v: string) => new Date(v).getTime();
const iso = (v: string) => new Date(v).toISOString();

/** The command as it is at `now`: nothing has to write when a PC falls silent. */
export function pcCommandView(row: PcCommandRow, now: Date): PcCommandView {
  let status = PcCommandStatusSchema.parse(row.status);
  let failure = row.failure;
  if (status === 'pending' && time(row.expires_at) <= now.getTime()) {
    status = 'expired';
    failure = 'pc_silent';
  } else if (
    status === 'running' &&
    row.last_report_at &&
    time(row.last_report_at) <= now.getTime() - PC_SILENT_MS
  ) {
    status = 'failed';
    failure = 'pc_lost';
  }
  const active = status === 'pending' || status === 'running';
  const open =
    status === 'running' &&
    !row.cancel_requested &&
    row.answer === null &&
    row.question_id !== null &&
    row.question !== null &&
    row.question_expires_at !== null &&
    time(row.question_expires_at) > now.getTime();
  return {
    id: row.id,
    deviceId: row.device_id,
    text: row.text,
    status,
    stopping: active && row.cancel_requested,
    steps: pcSteps(row.steps),
    message: row.message,
    failure,
    question: open
      ? { id: row.question_id!, text: row.question!, expiresAt: iso(row.question_expires_at!) }
      : null,
    createdAt: iso(row.created_at),
    finishedAt: row.finished_at ? iso(row.finished_at) : null,
    conversationId: row.conversation_id ?? null,
  };
}

/** The task ended with a question; the user's next words are the answer (ADR 0041). */
export const asksUser = (task: Pick<PcCommandView, 'failure'>): boolean =>
  task.failure === PC_NEEDS_INPUT;

/** After this time a message is more likely a new topic than the answer. */
const ANSWER_WITHIN_MS = 30 * 60_000;

/** Whether the next message is the answer to the newest task. */
export const waitsForAnswer = (task: { asks: boolean; at: string } | null, now: Date): boolean =>
  task !== null && task.asks && now.getTime() - time(task.at) <= ANSWER_WITHIN_MS;

/** Another wording cannot help here: it was the user's no, a lock, or the app itself. */
const FINAL = new Set<string>([
  'denied',
  'expired',
  'interrupted',
  'busy',
  'unsupported',
  'winapp_missing',
  'app_blocked',
  'password',
] satisfies PcFailure[]);

/** After this failed step the user can say what to do instead. */
export const canTryOtherwise = (failure: string | null): boolean =>
  failure !== null && (PC_FAILURES as readonly string[]).includes(failure) && !FINAL.has(failure);

function pcSteps(raw: unknown): PcRemoteStep[] {
  return Array.isArray(raw)
    ? raw.flatMap((s) => {
        const step = PcRemoteStepSchema.safeParse(s);
        return step.success ? [step.data] : [];
      })
    : [];
}

/**
 * Names a browser so that the user can compare it with the question at the PC
 * (`browser_code` in the desktop app's remote.rs). Not a secret.
 */
export function browserCode(sessionId: string): string {
  return `${sessionId.slice(0, 4)}-${sessionId.slice(4, 8)}`.toUpperCase();
}

/** The stored plan for the PC; anything unexpected counts as "no plan". */
export function pcPlan(raw: unknown): PcAction[] | null {
  const plan = PcActionSchema.array().min(1).safeParse(raw);
  return plan.success ? plan.data : null;
}

/** Whether a PC takes commands from the web now, or what is missing. */
export type PcReadiness = 'ready' | 'offline' | 'off';

export function pcReadiness(
  device: Pick<DeviceView, 'status' | 'capabilities' | 'permissions' | 'lastSeenAt'>,
  now: Date,
): PcReadiness {
  if (
    device.status !== 'active' ||
    !device.capabilities.includes(PC_REMOTE_CAPABILITY) ||
    device.permissions[PC_REMOTE_CAPABILITY] !== true
  ) {
    return 'off';
  }
  const seen = device.lastSeenAt ? time(device.lastSeenAt) : 0;
  return now.getTime() - seen <= PRESENCE_TIMING.onlineTtlMs ? 'ready' : 'offline';
}

/** Joins the running commands with the newest ones: each once, newest first. */
export function newestCommands<T extends { id: string; created_at: string }>(
  active: readonly T[],
  recent: readonly T[],
): T[] {
  const byId = new Map([...active, ...recent].map((c) => [c.id, c]));
  return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
