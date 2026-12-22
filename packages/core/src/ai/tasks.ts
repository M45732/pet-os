import type { AgentTaskState } from '@pet-agent/protocol';

/**
 * Agent task state machine and tool policy (plan 10, ADR 0005, ADR 0017).
 * The SQL functions enforce the same transitions; this module is the
 * reference used by the worker and the tests.
 */

export type TaskEvent =
  | 'claim'
  | 'complete'
  | 'fail_retryable'
  | 'fail_final'
  | 'lease_expired'
  | 'request_approval'
  | 'approve'
  | 'reject'
  | 'cancel';

const TRANSITIONS: Record<AgentTaskState, Partial<Record<TaskEvent, AgentTaskState>>> = {
  pending: { claim: 'running', cancel: 'cancelled' },
  running: {
    complete: 'completed',
    fail_retryable: 'pending',
    fail_final: 'failed',
    lease_expired: 'pending',
    request_approval: 'waiting_for_approval',
    cancel: 'cancelled',
  },
  waiting_for_approval: { approve: 'pending', reject: 'cancelled', cancel: 'cancelled' },
  completed: {},
  failed: {},
  cancelled: {},
};

export function nextTaskState(state: AgentTaskState, event: TaskEvent): AgentTaskState | null {
  return TRANSITIONS[state][event] ?? null;
}

export const TERMINAL_STATES: readonly AgentTaskState[] = ['completed', 'failed', 'cancelled'];

/** Exponential backoff with a cap: 5 s, 10 s, 20 s … max 10 min. */
export function retryDelayMs(attempt: number): number {
  return Math.min(600_000, 5_000 * 2 ** Math.max(0, attempt - 1));
}

export const LEASE_MS = 60_000;
export const LEASE_RENEW_MS = 20_000;
export const MAX_ITERATIONS = 4;
export const RUN_TIMEOUT_MS = 45_000;

export interface ToolRequest {
  tool: string;
  /** Effects outside the app: messages, file changes, purchases, device control. */
  sideEffect: 'none' | 'internal' | 'external';
  skillInstalled: boolean;
  permissionGranted: boolean;
  capabilityAvailable: boolean;
  budgetOk: boolean;
  killSwitch: { agent: boolean; autonomous: boolean };
  /** Explicit, bounded autonomy grant for exactly this tool (scope, expiry, budget). */
  autonomyGrant: { tool: string; expiresAt: Date } | null;
  now: Date;
  /** Running without the user present (scheduled, proactive). */
  autonomous: boolean;
}

export type ToolDecision =
  { decision: 'allow' } | { decision: 'needs_approval' } | { decision: 'deny'; reason: string };

/**
 * Server-side tool authorization outside the LLM (plan 10, 24.2). External
 * side effects need the user's confirmation unless a bounded grant exists.
 */
export function authorizeTool(req: ToolRequest): ToolDecision {
  if (req.killSwitch.agent) return { decision: 'deny', reason: 'kill_switch' };
  if (req.autonomous && req.killSwitch.autonomous)
    return { decision: 'deny', reason: 'kill_switch_autonomous' };
  if (!req.skillInstalled) return { decision: 'deny', reason: 'skill_not_installed' };
  if (!req.permissionGranted) return { decision: 'deny', reason: 'permission_missing' };
  if (!req.capabilityAvailable) return { decision: 'deny', reason: 'capability_missing' };
  if (!req.budgetOk) return { decision: 'deny', reason: 'budget' };
  if (req.sideEffect === 'external') {
    const grant = req.autonomyGrant;
    if (grant && grant.tool === req.tool && grant.expiresAt.getTime() > req.now.getTime()) {
      return { decision: 'allow' };
    }
    return { decision: 'needs_approval' };
  }
  return { decision: 'allow' };
}
