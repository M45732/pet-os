import { LEASE_MS, LEASE_RENEW_MS } from '@pet-agent/core';
import type { TaskRow } from './db';
import { processTask, type RunDeps, type TaskOutcome } from './run-task';

/**
 * Worker loop (ADR 0005, 0017): claim, renew leases while a task runs,
 * process, repeat. A crash simply lets the leases expire; the next claim by
 * any worker recovers the task. Proactive check-ins are scheduled here too.
 */

const PROACTIVE_PAGE = 200;
/** Upper bound per scheduling round (100,000 users); the rest follow in the next round. */
const PROACTIVE_MAX_PAGES = 500;

export interface WorkerOptions extends RunDeps {
  concurrency?: number;
  pollIntervalMs?: number;
  proactiveEveryMs?: number;
  /** How often due reminders and schedules are processed (phase 7). */
  dueEveryMs?: number;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

export interface Worker {
  /** One claim-and-process round; returns the outcomes (used by tests). */
  tick(): Promise<TaskOutcome[]>;
  scheduleProactive(): Promise<number>;
  /** Delivers due reminders and enqueues due schedules (phase 7). */
  processDue(): Promise<{ reminders: number; schedules: number }>;
  /** Retention sweeps: expired memories and social data (phase 10). */
  purge(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
}

export function createWorker(opts: WorkerOptions): Worker {
  const leaseSeconds = Math.round(LEASE_MS / 1000);
  const log = opts.log ?? (() => {});
  let running = false;
  let loop: Promise<void> | null = null;
  let lastProactive = 0;
  let lastRunnerExpiry = 0;
  let lastDue = 0;

  async function runOne(task: TaskRow): Promise<TaskOutcome> {
    const renew = setInterval(() => {
      opts.db.renew(task.id, opts.workerId, leaseSeconds).catch(() => {});
    }, LEASE_RENEW_MS);
    try {
      const outcome = await processTask(task, opts);
      log('task', { id: task.id, type: task.type, outcome });
      return outcome;
    } catch (e) {
      log('task error', { id: task.id, error: (e as Error).message });
      await opts.db.fail(task.id, opts.workerId, 'internal error', true, null).catch(() => {});
      return 'retry';
    } finally {
      clearInterval(renew);
    }
  }

  async function tick(): Promise<TaskOutcome[]> {
    const tasks = await opts.db.claim(opts.workerId, opts.concurrency ?? 4, leaseSeconds);
    return Promise.all(tasks.map(runOne));
  }

  async function scheduleProactive(): Promise<number> {
    const hour = opts.now().toISOString().slice(0, 13);
    let n = 0;
    let after: string | null = null;
    // Walk all opted-in users page by page, so users beyond the first page are reached too.
    for (let page = 0; page < PROACTIVE_MAX_PAGES; page++) {
      const candidates = await opts.db.proactiveCandidates(PROACTIVE_PAGE, after);
      for (const c of candidates) {
        if (!c.pet_id) continue;
        // One check-in task per pet and hour at most; the task re-checks every limit when it runs.
        if (await opts.db.enqueue(c.user_id, c.pet_id, 'proactive.checkin', `proactive:${hour}`))
          n++;
      }
      if (candidates.length < PROACTIVE_PAGE) break;
      after = candidates[candidates.length - 1]!.user_id;
    }
    return n;
  }

  async function processDue() {
    const reminders = await opts.db.deliverDueReminders(200);
    const schedules = await opts.db.fireDueSchedules(200);
    return { reminders, schedules };
  }

  /** Retention sweeps (docs/PRIVACY.md); idempotent, cheap with nothing to do. */
  async function purge(): Promise<void> {
    await opts.db.purgeExpiredMemories();
    await opts.db.purgeSocial?.();
  }

  return {
    tick,
    scheduleProactive,
    processDue,
    purge,
    start() {
      if (running) return;
      running = true;
      loop = (async () => {
        while (running) {
          try {
            const now = Date.now();
            if (now - lastProactive >= (opts.proactiveEveryMs ?? 15 * 60_000)) {
              lastProactive = now;
              await scheduleProactive();
              await purge();
            }
            if (now - lastRunnerExpiry >= 60_000) {
              lastRunnerExpiry = now;
              // Tasks handed to a personal runner that never picked them up (phase 5b).
              const expired = await opts.db.expireRunnerTasks();
              if (expired > 0) log('runner tasks expired', { count: expired });
            }
            if (now - lastDue >= (opts.dueEveryMs ?? 30_000)) {
              lastDue = now;
              const due = await processDue();
              if (due.reminders + due.schedules > 0) log('due', due);
            }
            const done = await tick();
            if (done.length > 0) continue;
          } catch (e) {
            log('loop error', { error: (e as Error).message });
          }
          await new Promise((r) => setTimeout(r, opts.pollIntervalMs ?? 1000));
        }
      })();
    },
    async stop() {
      running = false;
      await loop;
    },
  };
}
