import {
  applyPlanToSettings,
  buildPrompt,
  canActivate,
  canSendProactive,
  checkBudget,
  costMicroUsd,
  defaultScores,
  ENVIRONMENT_PROVIDER_CONFIGS,
  maxPromptTokens,
  expiryFor,
  finalizeModelReply,
  initialTraits,
  joinTalk,
  MAX_TOOL_CALLS,
  moodOf,
  personalitySummary,
  PROVIDER_REGISTRY,
  reviewMemory,
  RUN_TIMEOUT_MS,
  selectMemories,
  tasksOf,
  authorizeToolCall,
  describeNow,
  findTool,
  skillStateFromRows,
  toolsForModel,
  UNTRUSTED_NOTE,
  worstCaseCost,
  type ModelPricing,
  type PromptMessage,
  type ToolPolicyContext,
} from '@pet-agent/core';
import {
  ProviderIdSchema,
  TraitValuesSchema,
  type AuthType,
  type DeploymentEnvironment,
  type MemoryKind,
  type PcPast,
  type ProviderConsent,
  type IntegrationProvider,
  type ProviderId,
  type ToolName,
} from '@pet-agent/protocol';
import { credentialAad, decryptSecret, type Kek } from './crypto';
import type { AgentDb, CompleteArgs, RunRecord, SkillContext, TaskContext, TaskRow } from './db';
import {
  IntegrationError,
  listCalendarEvents,
  listRecentMail,
  type IntegrationConfig,
  type IntegrationDeps,
} from './integrations';
import {
  createAdapter,
  fromWireName,
  ProviderError,
  toWireName,
  type AdapterConfig,
  type FetchLike,
  type ProviderAdapter,
  type ToolTurn,
} from './providers';
import { executeTool, toolSummary, type ToolEnv } from './tools';

/** How one claimed task is executed (ADR 0017). Pure orchestration over injected deps. */

export interface ManagedProviderConfig {
  provider: ProviderId;
  apiKey: string | null;
  model?: string;
  pricing?: ModelPricing | null;
}

export interface RunDeps {
  db: AgentDb;
  workerId: string;
  environment: DeploymentEnvironment;
  managed: ManagedProviderConfig;
  keks: readonly Kek[];
  now: () => Date;
  randomUuid: () => string;
  adapterFactory?: (cfg: AdapterConfig) => ProviderAdapter;
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** OAuth clients for the read-only integrations (phase 7); null = none configured. */
  integrations?: IntegrationConfig | null;
  /** fetch for integration calls (tests). */
  integrationFetch?: FetchLike;
}

export type TaskOutcome = 'completed' | 'failed' | 'retry' | 'lease_lost' | 'handed_off';

export const TASK_NOTICES = {
  de: {
    budget:
      'Mein KI-Kontingent für heute ist aufgebraucht. Morgen plaudern wir weiter, bis dahin bin ich trotzdem da!',
    unavailable:
      'Meine KI-Stimme ist gerade nicht verfügbar. Ich bin aber da und freue mich über Gesellschaft.',
    consent: 'Bevor ich mit KI antworten kann, brauche ich deine Zustimmung im Chat.',
    planLimit:
      'Die Nutzungsgrenze deines ChatGPT-Plans ist erreicht. Sobald sie zurückgesetzt ist, plaudern wir weiter!',
    noRunner:
      'Du hast deinen Personal Runner als KI gewählt, aber es ist keiner gekoppelt. Kopple einen Runner oder wechsle in den Einstellungen zur enthaltenen KI.',
    pcTask: 'Das ist etwas für deinen PC.',
    toolDone: 'Erledigt: {summary}.',
    toolFailed: 'Das hat leider nicht geklappt: {summary}.',
    briefingHello: 'Guten Morgen! Heute ist {date}.',
    briefingReminders: 'Deine Erinnerungen heute: {list}.',
    briefingNoReminders: 'Für heute stehen keine Erinnerungen an.',
    briefingEvents: 'In deinem Kalender: {list}.',
    briefingNoEvents: 'Dein Kalender ist heute frei.',
    briefingMail: 'Ungelesene E-Mails: {count}{important}.',
    briefingImportant: ', davon {count} wichtig',
    briefingUnavailable: '{source} konnte ich gerade nicht abrufen.',
    calendar: 'Den Kalender',
    mail: 'Die E-Mails',
  },
  en: {
    budget: 'My AI allowance for today is used up. We can chat again tomorrow, I am still here!',
    unavailable:
      'My AI voice is not available right now. I am still here and happy for the company.',
    consent: 'Before I can answer with AI, I need your consent in the chat.',
    planLimit: 'The usage limit of your ChatGPT plan is reached. We can chat again once it resets!',
    noRunner:
      'You chose your personal runner for AI, but none is paired. Pair a runner or switch to the included AI in the settings.',
    pcTask: 'That is something for your PC.',
    toolDone: 'Done: {summary}.',
    toolFailed: 'That did not work, sorry: {summary}.',
    briefingHello: 'Good morning! Today is {date}.',
    briefingReminders: 'Your reminders today: {list}.',
    briefingNoReminders: 'No reminders for today.',
    briefingEvents: 'In your calendar: {list}.',
    briefingNoEvents: 'Your calendar is free today.',
    briefingMail: 'Unread e-mails: {count}{important}.',
    briefingImportant: ', {count} of them important',
    briefingUnavailable: 'I could not fetch {source} just now.',
    calendar: 'the calendar',
    mail: 'the e-mails',
  },
} as const;

function localeOf(task: TaskRow, profileLocale?: 'de' | 'en' | null): 'de' | 'en' {
  const locale = task.payload.locale ?? profileLocale;
  return locale === 'en' ? 'en' : 'de';
}

interface Selection {
  provider: ProviderId;
  authType: AuthType;
  apiKey: string | null;
  consents: ProviderConsent[];
  connectionId: string | null;
  model?: string;
  pricing?: ModelPricing | null;
}

/** Consents the user gives (and withdraws) once in the AI settings, for every provider. */
const ACCOUNT_CONSENTS: readonly ProviderConsent[] = ['ai_processing', 'third_country_transfer'];

function select(ctx: TaskContext, deps: RunDeps): Selection {
  const cred = ctx.credential;
  const account = new Set((ctx.settings.ai_consents ?? []) as ProviderConsent[]);
  if (ctx.settings.provider_mode === 'byok' && cred) {
    const provider = ProviderIdSchema.parse(cred.provider);
    const apiKey = decryptSecret(
      deps.keks,
      {
        keyId: cred.key_id,
        wrappedKey: cred.wrapped_key,
        nonce: cred.nonce,
        ciphertext: cred.ciphertext,
      },
      credentialAad(ctx.task.user_id, provider, cred.connection_id),
    );
    return {
      provider,
      authType: 'user_api_key',
      apiKey,
      // A withdrawal in the AI settings also stops BYOK runs.
      consents: (cred.consents as ProviderConsent[]).filter(
        (c) => !ACCOUNT_CONSENTS.includes(c) || account.has(c),
      ),
      connectionId: cred.connection_id,
    };
  }
  return {
    provider: deps.managed.provider,
    authType: 'managed_api',
    apiKey: deps.managed.apiKey,
    consents: (ctx.settings.ai_consents ?? []) as ProviderConsent[],
    connectionId: null,
    ...(deps.managed.model ? { model: deps.managed.model } : {}),
    ...(deps.managed.pricing !== undefined ? { pricing: deps.managed.pricing } : {}),
  };
}

export async function processTask(task: TaskRow, deps: RunDeps): Promise<TaskOutcome> {
  const { db, workerId } = deps;
  const startedAt = deps.now();
  let ctx: TaskContext;
  try {
    ctx = await db.context(task.id, workerId);
  } catch (e) {
    if ((e as Error).name === 'LeaseLostError') return 'lease_lost';
    throw e;
  }
  // Phase 9 (ADR 0023): plan caps and features; a no-op while billing is not enforced.
  const billing = db.billingState ? await db.billingState(ctx.task.user_id) : null;
  const planned = applyPlanToSettings(ctx.settings, billing, deps.now());
  ctx = { ...ctx, settings: planned.settings };
  const complete = async (args: Partial<CompleteArgs>): Promise<TaskOutcome> => {
    await db.complete(task.id, workerId, {
      result: args.result ?? {},
      reply: args.reply ?? null,
      memories: args.memories ?? [],
      proposals: args.proposals ?? [],
      run: args.run ?? null,
    });
    return 'completed';
  };

  // ------------------------------------------------ memory.save (approved by the user)
  if (task.type === 'memory.save') {
    const kind = (ctx.task.payload.kind as MemoryKind | undefined) ?? 'semantic';
    const content = String(ctx.task.payload.content ?? '');
    const review = reviewMemory({ kind, content, source: 'model', allowSensitive: false });
    if (!review.ok) return complete({ result: { skipped: review.reason } });
    const scores = defaultScores('model');
    return complete({
      result: { saved: true },
      memories: [
        {
          id: deps.randomUuid(),
          kind,
          content: content.trim(),
          source: 'model',
          relevance: scores.relevance,
          trust: 60, // the user approved it
          sensitivity: review.sensitivity,
          expires_at: expiryFor(kind, deps.now())?.toISOString() ?? null,
        },
      ],
    });
  }

  if (!ctx.pet) return complete({ result: { skipped: 'pet_missing' } });
  const locale = localeOf(ctx.task, ctx.locale);

  // ------------------------------------------------ phase 7: approved tool call, schedules
  if (task.type === 'tool.execute') return runApprovedTool(ctx, deps, locale, complete);
  if (task.type === 'schedule.run') {
    if (!planned.allows.schedules) return complete({ result: { skipped: 'plan' } });
    return runSchedule(ctx, deps, locale, complete);
  }
  const proactive = task.type === 'proactive.checkin';
  if (proactive && !planned.allows.proactive) return complete({ result: { skipped: 'plan' } });

  if (proactive) {
    const decision = canSendProactive(
      {
        enabled: ctx.settings.proactive_enabled,
        maxPerDay: ctx.settings.proactive_max_per_day,
        quietStart: ctx.settings.quiet_start,
        quietEnd: ctx.settings.quiet_end,
        timezone: ctx.settings.timezone,
        killAgent: ctx.settings.kill_agent,
        killAutonomous: ctx.settings.kill_autonomous,
      },
      deps.now(),
      ctx.proactive_sent.map((s) => new Date(s)),
      ctx.last_user_message_at ? new Date(ctx.last_user_message_at) : null,
    );
    if (!decision.ok) return complete({ result: { skipped: decision.reason } });
  }

  // ------------------------------------------------ replies on the user's PC (ADR 0034)
  if (ctx.settings.provider_mode === 'desktop') {
    // The consent covers OpenAI only, so nothing may go to the managed provider.
    if (proactive) return complete({ result: { skipped: 'desktop' } });
    // Claimed just before the user switched over: leave it to the PC.
    await db.fail(task.id, workerId, 'left to the desktop', true, null);
    return 'retry';
  }

  // ------------------------------------------------ personal runner (phase 5b)
  if (ctx.settings.provider_mode === 'runner') {
    const prepared = await prepareMessages(ctx, deps, locale, proactive);
    if (!prepared) return complete({ result: { skipped: 'message_missing' } });
    const handedOff = await deps.db.handoff(task.id, workerId, {
      locale,
      petName: ctx.pet.name,
      maxOutputTokens: deps.maxOutputTokens ?? 220,
      messages: prepared,
    });
    if (handedOff) return 'handed_off';
    return complete({
      result: { blocked: 'no_runtime' },
      reply: proactive ? null : { kind: 'notice', content: TASK_NOTICES[locale].noRunner },
    });
  }

  // ------------------------------------------------ provider policy (default deny)
  let sel: Selection;
  try {
    sel = select(ctx, deps);
  } catch {
    return complete({
      result: { blocked: 'credential' },
      reply: proactive ? null : { kind: 'notice', content: TASK_NOTICES[locale].unavailable },
    });
  }
  const envConfig = ENVIRONMENT_PROVIDER_CONFIGS[deps.environment];
  const activation = canActivate(
    PROVIDER_REGISTRY,
    envConfig,
    ctx.disabled_providers as ProviderId[],
    {
      provider: sel.provider,
      runtimeMode: 'managed_cloud',
      authType: sel.authType,
      background: true,
      consents: sel.consents,
    },
  );
  const blockedRun = (reason: string): RunRecord => ({
    provider: sel.provider,
    model: sel.model ?? 'n/a',
    runtime_mode: 'managed_cloud',
    auth_type: sel.authType,
    input_tokens: 0,
    output_tokens: 0,
    cost_micro_usd: 0,
    tools: [],
    outcome: 'blocked',
    error: reason,
    started_at: startedAt.toISOString(),
    connection_id: sel.connectionId,
  });
  if (!activation.ok) {
    const consent = activation.error.code === 'consent_missing';
    return complete({
      result: { blocked: activation.error.code },
      reply: proactive
        ? null
        : {
            kind: 'notice',
            content: consent ? TASK_NOTICES[locale].consent : TASK_NOTICES[locale].unavailable,
          },
      run: blockedRun(activation.error.code),
    });
  }

  let adapter: ProviderAdapter;
  try {
    adapter = (deps.adapterFactory ?? createAdapter)({
      provider: sel.provider,
      apiKey: sel.apiKey,
      ...(sel.model ? { model: sel.model } : {}),
      ...(sel.pricing !== undefined ? { pricing: sel.pricing } : {}),
    });
  } catch {
    return complete({
      result: { blocked: 'adapter' },
      reply: proactive ? null : { kind: 'notice', content: TASK_NOTICES[locale].unavailable },
      run: blockedRun('adapter'),
    });
  }
  if (sel.authType === 'managed_api' && !adapter.pricing) {
    // Managed runs without known prices could overshoot the hard limit: refuse.
    return complete({ result: { blocked: 'pricing' }, run: blockedRun('pricing') });
  }

  const messages = await prepareMessages(ctx, deps, locale, proactive);
  if (!messages) return complete({ result: { skipped: 'message_missing' } });

  // ------------------------------------------------ budget (hard limit, plan 26)
  const maxOut = deps.maxOutputTokens ?? 220;
  // Admission uses an upper bound (UTF-8 bytes plus message overhead), not the
  // rough estimate: actual input usage is charged after the call.
  const promptTokens = maxPromptTokens(messages);
  const budget = checkBudget(
    {
      spentTodayMicroUsd: ctx.usage.today,
      spentMonthMicroUsd: ctx.usage.month,
      dailyLimitMicroUsd: ctx.settings.daily_limit_micro_usd,
      monthlyLimitMicroUsd: ctx.settings.monthly_limit_micro_usd,
    },
    sel.authType,
    worstCaseCost(adapter.pricing, promptTokens, maxOut),
  );
  if (!budget.ok) {
    return complete({
      result: { blocked: budget.reason },
      reply: proactive ? null : { kind: 'notice', content: TASK_NOTICES[locale].budget },
      run: { ...blockedRun(budget.reason), model: adapter.model },
    });
  }

  // ------------------------------------------------ skills and tools (phase 7)
  let policy: ToolPolicyContext | null = null;
  let skills: SkillContext | null = null;
  if (!proactive && adapter.capabilities.toolCalling) {
    skills = await db.skillContext(task.id, workerId);
    policy = {
      skills: skillStateFromRows(skills.skills),
      integrations: skills.integrations as IntegrationProvider[],
      killAgent: ctx.settings.kill_agent,
      killAutonomous: ctx.settings.kill_autonomous,
      toolCalling: true,
      userInitiated: task.type === 'chat.reply',
      callsSoFar: 0,
    };
  }
  const offered = policy ? toolsForModel(policy) : [];
  const toolSpecs = offered.map((t) => ({
    name: toWireName(t.name),
    description: t.description,
    parameters: t.parameters,
  }));
  if (toolSpecs.length > 0) {
    messages.splice(1, 0, {
      role: 'system',
      content: `${UNTRUSTED_NOTE} Use a tool only when it clearly helps with what the user just asked. Times are in the user's time zone (${ctx.settings.timezone}).`,
    });
  }

  // ------------------------------------------------ model call(s) with timeout
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? RUN_TIMEOUT_MS);
  const baseRun = {
    provider: adapter.id,
    model: adapter.model,
    runtime_mode: 'managed_cloud',
    auth_type: sel.authType,
    tools: [] as string[],
    started_at: startedAt.toISOString(),
    connection_id: sel.connectionId,
  };
  const used = { input: 0, output: 0, cost: 0 };
  const toolTurns: ToolTurn[] = [];
  const toolsUsed: string[] = [];
  try {
    let text = '';
    for (let round = 0; ; round++) {
      const allowTools =
        policy !== null && toolSpecs.length > 0 && policy.callsSoFar < MAX_TOOL_CALLS;
      if (round > 0) {
        // Every further round is checked against the hard limit with what was spent so far.
        // Worst case like the first round: earlier model text, call arguments and results.
        const turnTokens = maxPromptTokens(
          toolTurns.flatMap((t) => [
            { content: t.text },
            ...t.calls.map((c) => ({ content: JSON.stringify(c.arguments ?? null) })),
            ...t.results,
          ]),
        );
        const again = checkBudget(
          {
            spentTodayMicroUsd: ctx.usage.today + used.cost,
            spentMonthMicroUsd: ctx.usage.month + used.cost,
            dailyLimitMicroUsd: ctx.settings.daily_limit_micro_usd,
            monthlyLimitMicroUsd: ctx.settings.monthly_limit_micro_usd,
          },
          sel.authType,
          worstCaseCost(adapter.pricing, promptTokens + turnTokens, maxOut),
        );
        if (!again.ok) {
          text = TASK_NOTICES[locale].budget;
          break;
        }
      }
      const out = await adapter.generate({
        messages,
        maxOutputTokens: maxOut,
        signal: controller.signal,
        ...(allowTools ? { tools: toolSpecs } : {}),
        ...(toolTurns.length > 0 ? { toolTurns } : {}),
      });
      const computed = costMicroUsd(adapter.pricing, out.inputTokens, out.outputTokens);
      const reported =
        out.reportedCostUsd !== null ? Math.ceil(out.reportedCostUsd * 1_000_000) : 0;
      used.input += out.inputTokens;
      used.output += out.outputTokens;
      used.cost += sel.authType === 'managed_api' ? Math.max(computed, reported) : 0;
      const calls = allowTools ? (out.toolCalls ?? []) : [];
      if (calls.length === 0 || !policy || !skills) {
        text = out.text;
        break;
      }
      const results: { id: string; content: string }[] = [];
      for (const call of calls) {
        const name = fromWireName(call.name);
        // The user may have revoked a permission or disabled a skill while the model
        // was answering: authorize each call against the current state.
        skills = await db.skillContext(task.id, workerId);
        policy.skills = skillStateFromRows(skills.skills);
        policy.integrations = skills.integrations as IntegrationProvider[];
        const decision = authorizeToolCall(name, call.arguments, policy);
        policy.callsSoFar++;
        let content: string;
        let outcome: string;
        if (decision.decision === 'deny') {
          content = JSON.stringify({ error: decision.reason });
          outcome = `denied:${decision.reason}`;
        } else if (decision.decision === 'approve') {
          await db.requestToolApproval(
            task.id,
            workerId,
            name,
            decision.args,
            toolSummary(name as ToolName, decision.args, locale),
          );
          content = JSON.stringify({ pending_user_approval: true });
          outcome = 'approval_requested';
        } else {
          const r = await executeTool(
            name as ToolName,
            decision.args,
            toolEnv(ctx, skills, deps, locale, controller.signal),
          );
          content = r.content;
          outcome = r.ok ? 'ok' : `error:${r.error}`;
        }
        if (findTool(name)) toolsUsed.push(name);
        await db.toolAudit(task.id, workerId, findTool(name) ? name : 'unknown', {
          decision: decision.decision,
          outcome,
        });
        results.push({ id: call.id, content });
      }
      toolTurns.push({ text: out.text, calls, results });
    }
    const final = finalizeModelReply(text, locale, ctx.pet.name);
    const proposals = final.remember
      .map((content) => ({ kind: 'semantic' as const, content }))
      .filter((p) => reviewMemory({ ...p, source: 'model', allowSensitive: false }).ok);
    const run: RunRecord = {
      ...baseRun,
      tools: [...new Set(toolsUsed)],
      input_tokens: used.input,
      output_tokens: used.output,
      cost_micro_usd: used.cost,
      outcome: 'ok',
    };
    try {
      return await complete({
        result: { filtered: final.filtered, toolCalls: toolsUsed.length },
        reply: {
          kind: proactive ? 'proactive' : 'chat',
          content: final.text,
          suggestion: final.suggestion,
        },
        proposals,
        run,
      });
    } catch (e) {
      // Cancelled (user, kill switch) or taken over while the call was in flight:
      // the reply is dropped, but the spend still counts (plan 26 hard limits).
      if ((e as Error).name === 'LeaseLostError') {
        await db.recordLostRun(task.id, workerId, run);
        return 'lease_lost';
      }
      // Saving failed for another reason: keep the paid calls' usage on the task (the
      // run is recorded). Retry only when no tool wrote anything, so nothing repeats.
      const wrote = toolsUsed.some((n) => findTool(n)?.tool.risk !== 'read');
      await db.fail(task.id, workerId, 'saving the reply failed', !wrote, run);
      return wrote ? 'failed' : 'retry';
    }
  } catch (e) {
    const lost = (e as Error).name === 'LeaseLostError';
    const retryable = e instanceof ProviderError ? e.retryable : false;
    const message = lost ? 'lease lost' : e instanceof ProviderError ? e.message : 'internal error';
    const run: RunRecord = {
      ...baseRun,
      tools: [...new Set(toolsUsed)],
      input_tokens: used.input,
      output_tokens: used.output,
      cost_micro_usd: used.cost,
      outcome: 'error',
      error: message,
    };
    if (lost) {
      // Lost during a tool round: earlier model calls were paid and still count.
      if (used.input > 0 || used.output > 0) await db.recordLostRun(task.id, workerId, run);
      return 'lease_lost';
    }
    const last = task.attempt + 1 >= task.max_attempts;
    // A retry after a tool already wrote something could repeat the write: finish instead.
    const wrote = toolsUsed.some((n) => findTool(n)?.tool.risk !== 'read');
    if (retryable && !last && !wrote) {
      await db.fail(task.id, workerId, message, true, run);
      return 'retry';
    }
    // Final failure: tell the user instead of leaving the chat hanging.
    await db.complete(task.id, workerId, {
      result: { error: message },
      reply: proactive ? null : { kind: 'notice', content: TASK_NOTICES[locale].unavailable },
      memories: [],
      proposals: [],
      run,
    });
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

function integrationDeps(deps: RunDeps, signal?: AbortSignal): IntegrationDeps | null {
  if (!deps.integrations) return null;
  return {
    db: deps.db,
    config: deps.integrations,
    keks: deps.keks,
    now: deps.now,
    ...(deps.integrationFetch ? { fetchImpl: deps.integrationFetch } : {}),
    ...(signal ? { signal } : {}),
  };
}

function toolEnv(
  ctx: TaskContext,
  skills: SkillContext,
  deps: RunDeps,
  locale: 'de' | 'en',
  signal?: AbortSignal,
): ToolEnv {
  return {
    db: deps.db,
    workerId: deps.workerId,
    ctx,
    skills,
    locale,
    now: deps.now,
    integrations: integrationDeps(deps, signal),
  };
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_m, k: string) => values[k] ?? '');

type Complete = (args: Partial<CompleteArgs>) => Promise<TaskOutcome>;

/** tool.execute: the user approved exactly this call; no model involved. */
async function runApprovedTool(
  ctx: TaskContext,
  deps: RunDeps,
  locale: 'de' | 'en',
  complete: Complete,
): Promise<TaskOutcome> {
  const name = String(ctx.task.payload.tool ?? '');
  const rawArgs = ctx.task.payload.args;
  const skills = await deps.db.skillContext(ctx.task.id, deps.workerId);
  // Re-check the policy at execution time: the skill may have been switched off since.
  const decision = authorizeToolCall(name, rawArgs, {
    skills: skillStateFromRows(skills.skills),
    integrations: skills.integrations as IntegrationProvider[],
    killAgent: ctx.settings.kill_agent,
    killAutonomous: false,
    toolCalling: true,
    userInitiated: true,
    callsSoFar: 0,
  });
  if (decision.decision === 'deny') {
    await deps.db.toolAudit(ctx.task.id, deps.workerId, findTool(name) ? name : 'unknown', {
      decision: 'deny',
      outcome: `denied:${decision.reason}`,
      approved: true,
    });
    return complete({ result: { denied: decision.reason } });
  }
  const summary = toolSummary(name as ToolName, decision.args, locale);
  const r = await executeTool(name as ToolName, decision.args, toolEnv(ctx, skills, deps, locale));
  await deps.db.toolAudit(ctx.task.id, deps.workerId, name, {
    decision: 'allow',
    outcome: r.ok ? 'ok' : `error:${r.error}`,
    approved: true,
  });
  return complete({
    result: { ok: r.ok, ...(r.error ? { error: r.error } : {}) },
    reply: {
      kind: 'notice',
      content: fill(r.ok ? TASK_NOTICES[locale].toolDone : TASK_NOTICES[locale].toolFailed, {
        summary,
      }),
      ai_generated: false,
    },
  });
}

const BRIEFING_MAX_CHARS = 4000;
const BRIEFING_ITEM_CHARS = 120;
const BRIEFING_ITEMS = 8;

/** Cuts text to `max` characters (code points), marking the cut. */
function clip(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/** The first items of a briefing list, with the rest counted. */
function briefingList(items: string[]): string {
  const shown = items.slice(0, BRIEFING_ITEMS).join(', ');
  return items.length > BRIEFING_ITEMS ? `${shown} (+${items.length - BRIEFING_ITEMS})` : shown;
}

/**
 * schedule.run (daily briefing): a template message from reminders and, when
 * the skills are on and connected, today's calendar and unread mail. Works
 * without any AI provider and costs nothing.
 */
async function runSchedule(
  ctx: TaskContext,
  deps: RunDeps,
  locale: 'de' | 'en',
  complete: Complete,
): Promise<TaskOutcome> {
  if (ctx.settings.kill_agent || ctx.settings.kill_autonomous) {
    return complete({ result: { skipped: 'kill_switch' } });
  }
  const tz =
    typeof ctx.task.payload.timezone === 'string'
      ? ctx.task.payload.timezone
      : ctx.settings.timezone;
  const t = TASK_NOTICES[locale];
  const skills = await deps.db.skillContext(ctx.task.id, deps.workerId);
  if (skills.autonomous_killed) return complete({ result: { skipped: 'kill_switch' } });
  let state = skillStateFromRows(skills.skills);
  const now = deps.now();
  const today = describeNow(now, tz, locale);
  const dayKey = today.local.slice(0, 10);
  const lines = [fill(t.briefingHello, { date: today.text.replace(/,? \d{1,2}:\d{2}$/, '') })];

  const todays = skills.reminders.filter(
    (r) => describeNow(new Date(r.due_at), r.timezone, locale).local.slice(0, 10) === dayKey,
  );
  lines.push(
    todays.length
      ? fill(t.briefingReminders, {
          list: briefingList(
            todays.map(
              (r) =>
                `${describeNow(new Date(r.due_at), tz, locale).local.slice(11)} ${clip(r.text, BRIEFING_ITEM_CHARS)}`,
            ),
          ),
        })
      : t.briefingNoReminders,
  );

  const integ = integrationDeps(deps);
  const connected = new Set(skills.integrations);
  const toolsUsed: string[] = [];
  const canUse = (skill: 'calendar_reader' | 'mail_guardian', perm: string, provider: string) => {
    const s = state[skill];
    return (
      !!integ && !!s?.enabled && s.permissions[perm as never] === true && connected.has(provider)
    );
  };
  if (canUse('calendar_reader', 'calendar.read', 'google_calendar') && integ) {
    try {
      const events = await listCalendarEvents(integ, ctx.task.user_id, 1);
      // Timed events compare by their start in the briefing's time zone, not by the
      // provider's offset; all-day events carry a plain date.
      const todayEvents = events.flatMap((e) => {
        if (e.allDay) return e.start.slice(0, 10) <= dayKey ? [{ e, time: '' }] : [];
        const start = new Date(e.start);
        if (Number.isNaN(start.getTime())) return [];
        const local = describeNow(start, tz, locale).local;
        return local.slice(0, 10) <= dayKey ? [{ e, time: `${local.slice(11)} ` }] : [];
      });
      lines.push(
        todayEvents.length
          ? fill(t.briefingEvents, {
              list: briefingList(
                todayEvents.map(({ e, time }) => `${time}${clip(e.title, BRIEFING_ITEM_CHARS)}`),
              ),
            })
          : t.briefingNoEvents,
      );
      toolsUsed.push('calendar_reader.list_events');
    } catch (e) {
      if (!(e instanceof IntegrationError)) throw e;
      lines.push(fill(t.briefingUnavailable, { source: t.calendar }));
    }
  }
  // The calendar read may have taken a while: a permission revoked meanwhile is honoured.
  state = skillStateFromRows((await deps.db.skillContext(ctx.task.id, deps.workerId)).skills);
  if (canUse('mail_guardian', 'mail.read_metadata', 'microsoft_mail') && integ) {
    try {
      const mail = await listRecentMail(integ, ctx.task.user_id, 20, true);
      const important = mail.filter((m) => m.important).length;
      lines.push(
        fill(t.briefingMail, {
          count: mail.length >= 20 ? '20+' : String(mail.length),
          important: important ? fill(t.briefingImportant, { count: String(important) }) : '',
        }),
      );
      toolsUsed.push('mail_guardian.recent');
    } catch (e) {
      if (!(e instanceof IntegrationError)) throw e;
      lines.push(fill(t.briefingUnavailable, { source: t.mail }));
    }
  }
  for (const name of toolsUsed) {
    await deps.db.toolAudit(ctx.task.id, deps.workerId, name, {
      decision: 'allow',
      outcome: 'ok',
      schedule: ctx.task.payload.kind ?? 'daily_briefing',
    });
  }
  return complete({
    result: { briefing: true, sources: toolsUsed },
    reply: {
      kind: 'briefing',
      // chat_messages.content holds at most 4,000 characters.
      content: clip(lines.join('\n'), BRIEFING_MAX_CHARS),
      ai_generated: false,
    },
  });
}

/** Personality, memories and history into the prompt (shared by worker, runner and desktop paths). */
export async function prepareMessages(
  ctx: TaskContext,
  deps: Pick<RunDeps, 'db' | 'now'>,
  locale: 'de' | 'en',
  proactive: boolean,
  /** For replies written on the user's PC (ADR 0036, 0037). */
  pc: { tasks: boolean; past: readonly PcPast[] } = { tasks: false, past: [] },
): Promise<PromptMessage[] | null> {
  const pet = ctx.pet;
  if (!pet) return null;
  const { db } = deps;
  // ------------------------------------------------ personality and memories
  let personality = ctx.personality;
  if (!personality) {
    personality = await db.ensurePersonality(ctx.task.user_id, pet.id, initialTraits(pet.id));
  }
  const traits = TraitValuesSchema.safeParse(personality.traits);
  const summary = traits.success
    ? personalitySummary(traits.data, locale)
    : locale === 'de'
      ? 'ausgeglichen'
      : 'balanced';

  const messageId =
    typeof ctx.task.payload.messageId === 'string' ? ctx.task.payload.messageId : null;
  const idx = messageId ? ctx.history.findIndex((m) => m.id === messageId) : -1;
  const userMessage = idx >= 0 ? ctx.history[idx]!.content : '';
  if (!proactive && !userMessage) return null;
  const earlier = joinTalk(
    (idx >= 0 ? ctx.history.slice(0, idx) : ctx.history).map((m) => ({
      ...m,
      createdAt: m.created_at,
    })),
    tasksOf(
      pc.past,
      ctx.conversation_id && ctx.conversation_started_at
        ? { id: ctx.conversation_id, startedAt: ctx.conversation_started_at }
        : null,
    ),
    // A reply can wait while the user already gives the PC the next task.
    ctx.history[idx]?.created_at,
  );
  const now = deps.now();
  const memories = selectMemories(
    ctx.memories.map((m) => ({
      ...m,
      kind: m.kind as MemoryKind,
      expiresAt: m.expires_at ? new Date(m.expires_at) : null,
      updatedAt: new Date(m.updated_at),
    })),
    userMessage || earlier.at(-1)?.content || '',
    now,
  );
  const state = pet.state as Parameters<typeof moodOf>[0] | null;
  let mood = 'content';
  try {
    if (state && typeof state === 'object' && 'needs' in state) mood = moodOf(state);
  } catch {
    // older or partial state: keep the neutral mood
  }
  return buildPrompt({
    locale,
    pet: {
      name: pet.name,
      speciesName: pet.species_id,
      stage: pet.stage,
      mood,
      personality: summary,
    },
    memories: memories.map((m) => ({ kind: m.kind, content: m.content })),
    history: earlier,
    userMessage,
    proactive,
    pcTasks: pc.tasks,
  });
}
