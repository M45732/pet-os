import { describeNow, parseToolDateTime, selectMemories, wrapUntrusted } from '@pet-agent/core';
import type { MemoryKind, ToolName } from '@pet-agent/protocol';
import { ToolDbError, type AgentDb, type SkillContext, type TaskContext } from './db';
import {
  IntegrationError,
  listCalendarEvents,
  listRecentMail,
  type IntegrationDeps,
} from './integrations';

/**
 * Tool executors (docs/SKILL_SYSTEM.md). They run only after
 * `authorizeToolCall` allowed the call with validated arguments. Results are
 * short JSON strings for the model; anything from outside is wrapped as
 * untrusted data. Errors become `{ "error": code }` so the model can explain.
 */

export interface ToolEnv {
  db: AgentDb;
  workerId: string;
  ctx: TaskContext;
  skills: SkillContext;
  locale: 'de' | 'en';
  now: () => Date;
  integrations: IntegrationDeps | null;
}

export interface ToolResult {
  ok: boolean;
  content: string;
  error?: string;
}

const ok = (value: unknown): ToolResult => ({ ok: true, content: JSON.stringify(value) });
const fail = (error: string): ToolResult => ({
  ok: false,
  error,
  content: JSON.stringify({ error }),
});

function timeZoneOf(env: ToolEnv): string {
  return env.ctx.settings.timezone || 'Europe/Berlin';
}

export async function executeTool(
  name: ToolName,
  args: Record<string, unknown>,
  env: ToolEnv,
): Promise<ToolResult> {
  const tz = timeZoneOf(env);
  try {
    switch (name) {
      case 'timekeeper.now':
        return ok(describeNow(env.now(), tz, env.locale));

      case 'memory_keeper.search': {
        const now = env.now();
        const found = selectMemories(
          env.ctx.memories
            .filter((m) => m.sensitivity === 'normal')
            .map((m) => ({
              ...m,
              kind: m.kind as MemoryKind,
              expiresAt: m.expires_at ? new Date(m.expires_at) : null,
              updatedAt: new Date(m.updated_at),
            })),
          String(args.query),
          now,
          5,
        );
        return ok({ memories: found.map((m) => ({ kind: m.kind, content: m.content })) });
      }

      case 'reminder.list':
        return ok({
          reminders: env.skills.reminders.map((r) => ({
            id: r.id,
            text: r.text,
            due: describeNow(new Date(r.due_at), r.timezone, env.locale).local,
            recurrence: r.recurrence,
          })),
        });

      case 'reminder.create': {
        const due = parseToolDateTime(String(args.due_at), tz);
        if (!due) return fail('invalid_time');
        // The due time is checked by app_tool_reminder after its replay lookup, so a task
        // re-run after a crash gets the stored result even once the time has passed.
        let out: Record<string, unknown>;
        try {
          out = await env.db.toolReminder(env.ctx.task.id, env.workerId, 'create', {
            text: args.text,
            due_at: due.toISOString(),
            recurrence: args.recurrence ?? 'none',
            timezone: tz,
          });
        } catch (e) {
          if (
            e instanceof ToolDbError &&
            e.code === '22023' &&
            due.getTime() <= env.now().getTime()
          ) {
            return fail('time_in_past');
          }
          throw e;
        }
        const r = out.reminder as { id: string } | undefined;
        return ok({ created: true, id: r?.id ?? null, due: describeNow(due, tz, env.locale).text });
      }

      case 'reminder.cancel':
        await env.db.toolReminder(env.ctx.task.id, env.workerId, 'cancel', {
          reminder_id: args.reminder_id,
        });
        return ok({ cancelled: true });

      case 'calendar_reader.list_events': {
        if (!env.integrations) return fail('integration_unavailable');
        const events = await listCalendarEvents(
          env.integrations,
          env.ctx.task.user_id,
          Number(args.days ?? 1),
        );
        return {
          ok: true,
          content: wrapUntrusted('google_calendar', JSON.stringify({ timeZone: tz, events })),
        };
      }

      case 'mail_guardian.recent': {
        if (!env.integrations) return fail('integration_unavailable');
        const mail = await listRecentMail(
          env.integrations,
          env.ctx.task.user_id,
          Number(args.limit ?? 10),
          args.unread_only !== false,
        );
        return { ok: true, content: wrapUntrusted('outlook_mail', JSON.stringify({ mail })) };
      }
    }
  } catch (e) {
    if (e instanceof ToolDbError) {
      return fail(
        e.code === 'P0429'
          ? 'too_many_reminders'
          : e.code === 'P0404'
            ? 'not_found'
            : e.code === 'P0410'
              ? 'not_scheduled'
              : 'invalid',
      );
    }
    if (e instanceof IntegrationError) return fail(`integration_${e.code}`);
    throw e;
  }
  return fail('unknown_tool');
}

/** One-line summary for approvals and notices (never secrets; args are already validated). */
export function toolSummary(
  name: ToolName,
  args: Record<string, unknown>,
  locale: 'de' | 'en',
): string {
  const de = locale === 'de';
  switch (name) {
    case 'reminder.create':
      return de
        ? `Erinnerung anlegen: „${String(args.text)}“ am ${String(args.due_at).replace('T', ' ')}`
        : `Create reminder: "${String(args.text)}" at ${String(args.due_at).replace('T', ' ')}`;
    case 'reminder.cancel':
      return de ? 'Eine Erinnerung löschen' : 'Cancel a reminder';
    default:
      return name;
  }
}
