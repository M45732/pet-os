import {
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
  moodOf,
  personalitySummary,
  PROVIDER_REGISTRY,
  reviewMemory,
  RUN_TIMEOUT_MS,
  selectMemories,
  worstCaseCost,
  type ModelPricing,
  type PromptMessage,
} from '@pet-agent/core';
import {
  ProviderIdSchema,
  TraitValuesSchema,
  type AuthType,
  type DeploymentEnvironment,
  type MemoryKind,
  type ProviderConsent,
  type ProviderId,
} from '@pet-agent/protocol';
import { credentialAad, decryptSecret, type Kek } from './crypto';
import type { AgentDb, CompleteArgs, RunRecord, TaskContext, TaskRow } from './db';
import {
  createAdapter,
  ProviderError,
  type AdapterConfig,
  type ProviderAdapter,
} from './providers';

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
}

export type TaskOutcome = 'completed' | 'failed' | 'retry' | 'lease_lost' | 'handed_off';

export const TASK_NOTICES = {
  de: {
    budget:
      'Mein KI-Kontingent für heute ist aufgebraucht. Morgen plaudern wir weiter, bis dahin bin ich trotzdem da!',
    unavailable:
      'Meine KI-Stimme ist gerade nicht verfügbar. Ich bin aber da und freue mich über Gesellschaft.',
    consent: 'Bevor ich mit KI antworten kann, brauche ich deine Zustimmung im Chat.',
    noRunner:
      'Du hast deinen Personal Runner als KI gewählt, aber es ist keiner gekoppelt. Kopple einen Runner oder wechsle in den Einstellungen zur enthaltenen KI.',
  },
  en: {
    budget: 'My AI allowance for today is used up. We can chat again tomorrow, I am still here!',
    unavailable:
      'My AI voice is not available right now. I am still here and happy for the company.',
    consent: 'Before I can answer with AI, I need your consent in the chat.',
    noRunner:
      'You chose your personal runner for AI, but none is paired. Pair a runner or switch to the included AI in the settings.',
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
  const proactive = task.type === 'proactive.checkin';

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

  // ------------------------------------------------ model call with timeout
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
  try {
    const out = await adapter.generate({
      messages,
      maxOutputTokens: maxOut,
      signal: controller.signal,
    });
    const computed = costMicroUsd(adapter.pricing, out.inputTokens, out.outputTokens);
    const reported = out.reportedCostUsd !== null ? Math.ceil(out.reportedCostUsd * 1_000_000) : 0;
    const cost = sel.authType === 'managed_api' ? Math.max(computed, reported) : 0;
    const final = finalizeModelReply(out.text, locale, ctx.pet.name);
    const proposals = final.remember
      .map((content) => ({ kind: 'semantic' as const, content }))
      .filter((p) => reviewMemory({ ...p, source: 'model', allowSensitive: false }).ok);
    const run: RunRecord = {
      ...baseRun,
      input_tokens: out.inputTokens,
      output_tokens: out.outputTokens,
      cost_micro_usd: cost,
      outcome: 'ok',
    };
    try {
      return await complete({
        result: { filtered: final.filtered },
        reply: { kind: proactive ? 'proactive' : 'chat', content: final.text },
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
      // Saving failed for another reason: keep the paid call's usage on the task
      // (the run is recorded) and let the queue retry.
      await db.fail(task.id, workerId, 'saving the reply failed', true, run);
      return 'retry';
    }
  } catch (e) {
    if ((e as Error).name === 'LeaseLostError') return 'lease_lost';
    const retryable = e instanceof ProviderError ? e.retryable : false;
    const message = e instanceof ProviderError ? e.message : 'internal error';
    const run: RunRecord = {
      ...baseRun,
      input_tokens: 0,
      output_tokens: 0,
      cost_micro_usd: 0,
      outcome: 'error',
      error: message,
    };
    const last = task.attempt + 1 >= task.max_attempts;
    if (retryable && !last) {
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

/** Personality, memories and history into the prompt (shared by worker and runner paths). */
async function prepareMessages(
  ctx: TaskContext,
  deps: RunDeps,
  locale: 'de' | 'en',
  proactive: boolean,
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
  const earlier = (idx >= 0 ? ctx.history.slice(0, idx) : ctx.history)
    .filter((m) => m.kind === 'chat' || m.kind === 'proactive')
    .map((m) => ({ role: m.role, content: m.content }));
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
  });
}
