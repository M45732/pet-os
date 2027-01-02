import {
  LeaseLostError,
  prepareMessages,
  TASK_NOTICES,
  type AgentDb,
  type CompleteArgs,
  type RunRecord,
  type TaskContext,
} from '@pet-agent/agent';
import {
  finalizeModelReply,
  isPcTask,
  pastOfCommand,
  pcCommandView,
  reviewMemory,
} from '@pet-agent/core';
import {
  CHAT_REPLY_MAX_CHARS,
  ClaimChatReplyCommandSchema,
  DESKTOP_REPLY_CONSENTS,
  FinishChatReplyCommandSchema,
  PC_TASK_TOOL,
  UuidSchema,
  type DeploymentEnvironment,
  type PcPast,
} from '@pet-agent/protocol';
import { desktopRepliesAllowed } from './ai-handlers';
import { authenticate, type HandlerDeps, type UserDb } from './handlers';
import { apiError, json, readJson, validationError } from './http';

/**
 * Chat replies written on the user's PC with the user's ChatGPT plan (ADR 0034).
 * The server builds the prompt and checks and stores the answer; the PC only
 * asks ChatGPT. No ChatGPT token ever reaches the server.
 */

export type DesktopClaim =
  | { ok: true; enabled: boolean; task: { id: string; expiresAt: string } | null }
  | { ok: false; reason: 'not_found' | 'error' };

export interface ReplyDb {
  claim(userId: string, deviceId: string, leaseSeconds: number): Promise<DesktopClaim>;
  agent: Pick<AgentDb, 'context' | 'complete' | 'ensurePersonality'>;
}

export interface ChatReplyHandlerDeps extends HandlerDeps {
  replies(): ReplyDb | null;
  environment: DeploymentEnvironment;
}

/** Longer than the desktop app waits for ChatGPT. */
const LEASE_SECONDS = 180;
/** The longest answer with every character escaped as \uXXXX, plus the other fields. */
const MAX_BODY = CHAT_REPLY_MAX_CHARS * 6 + 1_000;
const workerOf = (deviceId: string) => `desktop:${deviceId}`;
const localeOf = (ctx: TaskContext) =>
  (ctx.task.payload.locale ?? ctx.locale) === 'en' ? ('en' as const) : ('de' as const);

async function setup(deps: ChatReplyHandlerDeps, request: Request) {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return { response };
  if (!deps.allow(`chat-reply:${auth.user.id}`))
    return { response: apiError('rate_limited', 'too many requests') };
  const db = deps.replies();
  if (!db) return { response: apiError('unavailable', 'backend not configured') };
  const body = await readJson(request, MAX_BODY);
  if (body === undefined) return { response: apiError('bad_request', 'invalid JSON body') };
  return { db, body, userId: auth.user.id, read: auth.db };
}

/** Runs `work`; a task that is no longer ours (kill switch, expired lease) becomes null. */
async function whileLeased<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof LeaseLostError) return null;
    throw e;
  }
}

const finish = (args: Partial<CompleteArgs>): CompleteArgs => ({
  result: {},
  reply: null,
  memories: [],
  proposals: [],
  run: null,
  ...args,
});

/** The user's tasks sent from the web; a reply without them is better than none. */
async function pastCommands(read: UserDb, now: Date): Promise<PcPast[]> {
  try {
    return ((await read.pc?.list()) ?? []).map((row) => pastOfCommand(pcCommandView(row, now)));
  } catch (e) {
    console.error('pc commands for a chat reply failed', (e as Error).message);
    return [];
  }
}

/** POST /api/v1/chat/replies/claim */
export async function claimChatReply(
  deps: ChatReplyHandlerDeps,
  request: Request,
): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.db) return s.response;
  const parsed = ClaimChatReplyCommandSchema.safeParse(s.body);
  if (!parsed.success) return validationError(parsed.error);
  if (!desktopRepliesAllowed(deps.environment)) return json({ enabled: false, task: null });
  const { deviceId, pcTasks, pcPast } = parsed.data;
  const claim = await s.db.claim(s.userId, deviceId, LEASE_SECONDS);
  if (!claim.ok) {
    return claim.reason === 'not_found'
      ? apiError('not_found', 'device not found')
      : apiError('internal', 'could not claim a reply');
  }
  const nothing = json({ enabled: claim.enabled, task: null });
  const task = claim.task;
  if (!task) return nothing;

  const { agent } = s.db;
  const worker = workerOf(deviceId);
  const messages = await whileLeased(async () => {
    const ctx = await agent.context(task.id, worker);
    const t = TASK_NOTICES[localeOf(ctx)];
    const notice = DESKTOP_REPLY_CONSENTS.some((c) => !ctx.settings.ai_consents.includes(c))
      ? t.consent
      : ctx.disabled_providers.includes('openai_siwc')
        ? t.unavailable
        : null;
    const prompt = notice
      ? null
      : await prepareMessages(
          ctx,
          { db: agent as AgentDb, now: () => deps.clock.now() },
          localeOf(ctx),
          false,
          {
            tasks: pcTasks,
            past: [...pcPast, ...(await pastCommands(s.read, deps.clock.now()))],
          },
        );
    if (prompt) return prompt;
    await agent.complete(
      task.id,
      worker,
      finish({
        result: { blocked: true },
        reply: notice ? { kind: 'notice', content: notice } : null,
      }),
    );
    return null;
  });
  if (!messages) return nothing;
  return json({
    enabled: true,
    task: { id: task.id, expiresAt: new Date(task.expiresAt).toISOString(), messages },
  });
}

/** POST /api/v1/chat/replies/<taskId>: the same output filter as in the worker (plan 25). */
export async function finishChatReply(
  deps: ChatReplyHandlerDeps,
  request: Request,
  params: { id: string },
): Promise<Response> {
  const id = UuidSchema.safeParse(params.id);
  if (!id.success) return apiError('not_found', 'task not found');
  const s = await setup(deps, request);
  if (!s.db) return s.response;
  const parsed = FinishChatReplyCommandSchema.safeParse(s.body);
  if (!parsed.success) return validationError(parsed.error);
  const r = parsed.data;
  const { agent } = s.db;
  const worker = workerOf(r.deviceId);
  const done = await whileLeased(async () => {
    const ctx = await agent.context(id.data, worker);
    // Device ids are no secrets: the session decides whose task it is.
    if (ctx.task.user_id !== s.userId) return null;
    const locale = localeOf(ctx);
    const run: RunRecord = {
      provider: 'openai_siwc',
      model: r.outcome === 'answer' ? r.model : 'n/a',
      runtime_mode: 'personal_local',
      auth_type: 'official_subscription_oauth',
      input_tokens: 0,
      output_tokens: 0,
      cost_micro_usd: 0,
      tools: [],
      outcome: r.outcome === 'answer' ? 'ok' : 'error',
      error: r.outcome === 'answer' ? null : r.reason,
      started_at: deps.clock.now().toISOString(),
    };
    if (r.outcome === 'failed') {
      const t = TASK_NOTICES[locale];
      const content = r.reason === 'limit' ? t.planLimit : t.unavailable;
      await agent.complete(
        id.data,
        worker,
        finish({ result: { error: r.reason }, reply: { kind: 'notice', content }, run }),
      );
      return true;
    }
    if (isPcTask(r.text)) {
      // Nothing of the model's text is used: the PC gets the user's own words.
      await agent.complete(
        id.data,
        worker,
        finish({
          result: { pcTask: true },
          reply: { kind: 'notice', content: TASK_NOTICES[locale].pcTask },
          run: { ...run, tools: [PC_TASK_TOOL] },
        }),
      );
      return true;
    }
    const final = finalizeModelReply(r.text, locale, ctx.pet?.name ?? '');
    await agent.complete(
      id.data,
      worker,
      finish({
        result: { filtered: final.filtered },
        reply: { kind: 'chat', content: final.text, suggestion: final.suggestion },
        proposals: final.remember
          .map((content) => ({ kind: 'semantic' as const, content }))
          .filter((p) => reviewMemory({ ...p, source: 'model', allowSensitive: false }).ok),
        run,
      }),
    );
    return true;
  });
  return done ? json({ accepted: true }) : apiError('conflict', 'lease_lost');
}
