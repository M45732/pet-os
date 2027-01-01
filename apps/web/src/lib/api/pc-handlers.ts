import {
  browserCode,
  parseDeviceToken,
  pastOfCommand,
  pcCommandView,
  pcContext,
  pcPlan,
  planFromText,
  stableStringify,
  tasksOf,
  type PcCommandRow,
} from '@pet-agent/core';
import {
  AnswerPcCommandSchema,
  CreatePcCommandSchema,
  DESKTOP_REPLY_CONSENTS,
  DEVICE_TOKEN_HEADER,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  PcReportSchema,
  UuidSchema,
} from '@pet-agent/protocol';
import type { DeviceHandlerDeps } from './device-handlers';
import { authenticate, type UserDb } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import type { PcAdminDb, PcFailureReason } from './pc-types';

export interface PcHandlerDeps extends DeviceHandlerDeps {
  pc(): PcAdminDb | null;
}

const unconfigured = () => apiError('unavailable', 'backend not configured');

function refused(reason: PcFailureReason, closed: string): Response {
  switch (reason) {
    case 'conflict':
      return apiError('conflict', 'idempotency key was used for a different request');
    case 'not_found':
      return apiError('not_found', 'not found');
    case 'own_session':
      return apiError('forbidden', 'pc_own_session');
    case 'other_browser':
      return apiError('forbidden', 'pc_other_browser');
    case 'off':
      return apiError('forbidden', 'pc_remote_off');
    case 'closed':
      return apiError('conflict', closed);
    case 'busy':
      return apiError('conflict', 'pc_busy');
    case 'paused':
      return apiError('forbidden', 'agent_paused');
    default:
      return apiError('internal', 'pc command failed');
  }
}

/** GET /api/v1/pc-commands — the newest commands of the user. */
export async function listPcCommands(deps: PcHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const rows = (await auth.db.pc?.list()) ?? [];
  const now = deps.clock.now();
  return json({
    commands: rows.map((r) => pcCommandView(r, now)),
    browser: auth.user.sessionId ? browserCode(auth.user.sessionId) : null,
  });
}

/** POST /api/v1/pc-commands — command `pc.command.create`. */
export async function createPcCommand(deps: PcHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`);
  }
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const cmd = CreatePcCommandSchema.safeParse(body);
  if (!cmd.success) return validationError(cmd.error);
  const admin = deps.pc();
  if (!admin) return unconfigured();

  const plan = planFromText(cmd.data.text);
  const result = await admin.create(
    auth.user.id,
    key.data,
    await deps.sha256(stableStringify({ command: 'pc.command.create', body: cmd.data })),
    {
      id: deps.randomUuid(),
      deviceId: cmd.data.deviceId,
      text: cmd.data.text,
      plan: plan.ok ? plan.steps : null,
      conversationId: cmd.data.conversationId ?? null,
    },
    auth.user.sessionId ?? null,
  );
  if (!result.ok) return refused(result.reason, 'pc_offline');
  return json({ command: pcCommandView(result.value, deps.clock.now()) }, 201);
}

/** POST /api/v1/pc-commands/<id>/answer — command `pc.command.answer`; the first answer counts. */
export async function answerPcCommand(
  deps: PcHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'not found');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const cmd = AnswerPcCommandSchema.safeParse(body);
  if (!cmd.success) return validationError(cmd.error);
  const admin = deps.pc();
  if (!admin) return unconfigured();
  const result = await admin.answer(
    auth.user.id,
    id.data,
    cmd.data.questionId,
    cmd.data.approve,
    auth.user.sessionId ?? null,
  );
  if (!result.ok) return refused(result.reason, 'pc_question_closed');
  return json({ command: pcCommandView(result.value, deps.clock.now()) });
}

/** POST /api/v1/pc-commands/<id>/cancel — command `pc.command.cancel`; safe to repeat. */
export async function cancelPcCommand(
  deps: PcHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'not found');
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const admin = deps.pc();
  if (!admin) return unconfigured();
  const result = await admin.cancel(auth.user.id, id.data);
  if (!result.ok) return refused(result.reason, 'pc_question_closed');
  return json({ command: pcCommandView(result.value, deps.clock.now()) });
}

/** The PC proves itself twice, like a heartbeat: the user's session and the device token. */
async function authenticatePc(deps: PcHandlerDeps, request: Request) {
  const auth = await deps.auth(request);
  if (auth.status === 'unconfigured') return { response: unconfigured() };
  if (auth.status === 'unauthenticated') {
    return { response: apiError('unauthorized', 'sign in required') };
  }
  const token = parseDeviceToken(request.headers.get(DEVICE_TOKEN_HEADER));
  if (!token) return { response: apiError('forbidden', 'device_unknown') };
  // Own budget per PC: one waiting for an answer reports often and must block neither
  // the web page nor the user's other PCs.
  if (!deps.allow(`pc:${auth.user.id}:${token.deviceId}`)) {
    return { response: apiError('rate_limited', 'too many requests') };
  }
  const admin = deps.pc();
  if (!admin) return { response: unconfigured() };
  return {
    pc: {
      admin,
      read: auth.db,
      userId: auth.user.id,
      deviceId: token.deviceId,
      tokenHash: await deps.sha256(token.secret),
    },
  };
}

const pcRefused = (reason: PcFailureReason) =>
  reason === 'own_session' ? apiError('forbidden', 'device_unknown') : refused(reason, 'closed');

const CONTEXT_MESSAGES = 30;

/**
 * What was said and done before a command (ADR 0037). ChatGPT gets the chat only if the
 * user lets ChatGPT write the chat replies; a command without context still runs.
 */
async function contextOf(read: UserDb, row: PcCommandRow, now: Date): Promise<string | null> {
  try {
    const [commands, settings, pet] = await Promise.all([
      read.pc?.list(),
      read.ai?.getSettings(),
      read.ai?.getPet(),
    ]);
    const conversations = pet ? await read.ai!.listConversations(pet.id, 200) : [];
    // That of the command, also if another one is open by now.
    const conversation = row.conversation_id
      ? conversations.find((c) => c.id === row.conversation_id)
      : conversations[0];
    const placeId = row.conversation_id ?? conversation?.id;
    const consents = (settings?.ai_consents ?? []) as string[];
    const chat =
      conversation &&
      settings?.provider_mode === 'desktop' &&
      DESKTOP_REPLY_CONSENTS.every((c) => consents.includes(c))
        ? await read.ai!.listChat(conversation.id, CONTEXT_MESSAGES)
        : [];
    return pcContext(
      { text: row.text, at: row.created_at },
      chat
        .map((m) => ({
          role: m.role as 'user' | 'pet',
          kind: m.kind,
          content: m.content,
          createdAt: m.created_at,
        }))
        .reverse(),
      tasksOf(
        (commands ?? [])
          .filter((c) => c.id !== row.id)
          .map((c) => pastOfCommand(pcCommandView(c, now))),
        placeId ? { id: placeId, startedAt: conversation?.created_at ?? row.created_at } : null,
      ),
    );
  } catch (e) {
    console.error('context of a pc command failed', (e as Error).message);
    return null;
  }
}

/** POST /api/v1/devices/pc-commands/claim — the PC takes its waiting command, once. */
export async function claimPcCommand(deps: PcHandlerDeps, request: Request): Promise<Response> {
  const { pc, response } = await authenticatePc(deps, request);
  if (!pc) return response;
  const result = await pc.admin.claim(pc.userId, pc.deviceId, pc.tokenHash);
  if (!result.ok) return pcRefused(result.reason);
  const row = result.value;
  return json({
    command: row
      ? {
          id: row.id,
          browser: row.session_id,
          text: row.text,
          plan: pcPlan(row.plan),
          context: await contextOf(pc.read, row, deps.clock.now()),
        }
      : null,
  });
}

/** POST /api/v1/devices/pc-commands/<id>/report — progress; answers stop and the user's answer. */
export async function reportPcCommand(
  deps: PcHandlerDeps,
  request: Request,
  idParam: string,
): Promise<Response> {
  const id = UuidSchema.safeParse(idParam);
  if (!id.success) return apiError('not_found', 'not found');
  const { pc, response } = await authenticatePc(deps, request);
  if (!pc) return response;
  const body = await readJson(request, 65_536);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const report = PcReportSchema.safeParse(body);
  if (!report.success) return validationError(report.error);
  const result = await pc.admin.report(pc.userId, pc.deviceId, pc.tokenHash, id.data, report.data);
  if (!result.ok) return pcRefused(result.reason);
  return json(result.value);
}
