import {
  parseDeviceToken,
  pcCommandView,
  pcPlan,
  planFromText,
  stableStringify,
  type PcCommandRow,
} from '@pet-agent/core';
import {
  AnswerPcCommandSchema,
  CreatePcCommandSchema,
  DEVICE_TOKEN_HEADER,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  PcReportSchema,
  UuidSchema,
  type PcAction,
  type PcReport,
} from '@pet-agent/protocol';
import type { DeviceHandlerDeps } from './device-handlers';
import { authenticate } from './handlers';
import { apiError, json, readJson, validationError } from './http';

export type PcFailureReason =
  | 'conflict'
  | 'not_found'
  /** The PC's own session, or an unknown device or token. */
  | 'own_session'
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
    command: { id: string; deviceId: string; text: string; plan: PcAction[] | null },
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
  return json({ commands: rows.map((r) => pcCommandView(r, now)) });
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
  // Own budget: a PC waiting for an answer polls often and must not block the web page.
  if (!deps.allow(`pc:${auth.user.id}`)) {
    return { response: apiError('rate_limited', 'too many requests') };
  }
  const token = parseDeviceToken(request.headers.get(DEVICE_TOKEN_HEADER));
  if (!token) return { response: apiError('forbidden', 'device_unknown') };
  const admin = deps.pc();
  if (!admin) return { response: unconfigured() };
  return {
    pc: {
      admin,
      userId: auth.user.id,
      deviceId: token.deviceId,
      tokenHash: await deps.sha256(token.secret),
    },
  };
}

const pcRefused = (reason: PcFailureReason) =>
  reason === 'own_session' ? apiError('forbidden', 'device_unknown') : refused(reason, 'closed');

/** POST /api/v1/devices/pc-commands/claim — the PC takes its waiting command, once. */
export async function claimPcCommand(deps: PcHandlerDeps, request: Request): Promise<Response> {
  const { pc, response } = await authenticatePc(deps, request);
  if (!pc) return response;
  const result = await pc.admin.claim(pc.userId, pc.deviceId, pc.tokenHash);
  if (!result.ok) return pcRefused(result.reason);
  const row = result.value;
  return json({ command: row ? { id: row.id, text: row.text, plan: pcPlan(row.plan) } : null });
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
