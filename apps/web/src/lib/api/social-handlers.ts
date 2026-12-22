import { evaluatePet, petRecordFromRows, stableStringify, visitRefusal } from '@pet-agent/core';
import {
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  SocialCommandSchema,
  SocialOverviewSchema,
  type SocialCommand,
  type SocialOverview,
} from '@pet-agent/protocol';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import { isAwayOnAdventure } from './progress-handlers';
import type { SocialAdminDb } from './social-types';

/** Phase 10: friends, visits, play dates, gifts, blocks and reports (ADR 0024). */
export interface SocialHandlerDeps extends HandlerDeps {
  socialAdmin(): SocialAdminDb | null;
}

async function loadOverview(admin: SocialAdminDb, userId: string): Promise<SocialOverview | null> {
  const raw = await admin.overview(userId);
  if (raw === null) return null;
  const parsed = SocialOverviewSchema.safeParse(raw);
  if (!parsed.success) {
    console.error('social overview has an unexpected shape', parsed.error.issues.slice(0, 3));
    return null;
  }
  return parsed.data;
}

/** GET /api/v1/social — the friends page (marks received visits as seen). */
export async function getSocial(deps: SocialHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const admin = deps.socialAdmin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  const overview = await loadOverview(admin, auth.user.id);
  if (!overview) return apiError('internal', 'could not read');
  return json(overview);
}

/** The command's payload for the SQL function (snake_case keys). */
function payloadOf(cmd: SocialCommand): Record<string, unknown> {
  switch (cmd.type) {
    case 'friend.request':
      return { code: cmd.code };
    case 'user.report':
      return { user_id: cmd.userId, reason: cmd.reason, note: cmd.note ?? null };
    case 'pet.visit':
      return {
        user_id: cmd.userId,
        kind: cmd.kind,
        greeting: cmd.greeting,
        gift_item_id: cmd.giftItemId,
      };
    case 'friend.accept':
    case 'friend.decline':
    case 'friend.remove':
    case 'user.block':
    case 'user.unblock':
      return { user_id: cmd.userId };
    default:
      return {};
  }
}

/** POST /api/v1/social — one command per request, `Idempotency-Key` required. */
export async function socialCommand(deps: SocialHandlerDeps, request: Request): Promise<Response> {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return response;
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`);
  }
  const body = await readJson(request);
  if (body === undefined) return apiError('bad_request', 'invalid JSON body');
  const parsed = SocialCommandSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const cmd = parsed.data;
  const admin = deps.socialAdmin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  // Code guessing is limited in SQL: 20 friend-request attempts per user and day.
  const hash = await deps.sha256(stableStringify({ command: cmd.type, body: cmd }));
  // Visits check sleep and adventures on a snapshot of the visitor's pet; the database
  // refuses with `state_changed` when the pet changed since, and then we check again.
  for (let attempt = 0; ; attempt++) {
    const payload = payloadOf(cmd);
    if (cmd.type === 'pet.visit') {
      const found = await auth.db.getPet();
      const now = deps.clock.now();
      const pet = found
        ? evaluatePet(petRecordFromRows(found.pet, found.state, found.activities), now)
        : null;
      const away = pet ? await isAwayOnAdventure(auth.db.progress, pet.id, now) : false;
      const refusal = visitRefusal(pet, away, cmd.kind);
      if (refusal) {
        // A retry of a visit that already went through replays it, even if the pet is
        // asleep or away by now (the SQL function returns the stored response).
        const stored = await admin.lookup(auth.user.id, key.data, hash, cmd.type);
        if (stored === 'conflict') {
          return apiError('conflict', 'idempotency key was used for a different request');
        }
        if (stored === 'error') return apiError('internal', 'could not read');
        if (stored === 'none') return apiError('conflict', refusal);
      }
      if (found) payload.expected_version = found.pet.state_version;
    }
    const outcome = await admin.command(auth.user.id, key.data, hash, cmd.type, payload);
    if (!outcome.ok) {
      if (outcome.reason === 'refused' && outcome.code === 'state_changed' && attempt < 2) {
        continue;
      }
      switch (outcome.reason) {
        case 'refused':
          return apiError('conflict', outcome.code);
        case 'conflict':
          return apiError('conflict', 'idempotency key was used for a different request');
        case 'invalid':
          return apiError('bad_request', 'invalid values');
        default:
          return apiError('internal', 'could not save');
      }
    }
    const overview = await loadOverview(admin, auth.user.id);
    if (!overview) return apiError('internal', 'could not read');
    return json({ overview, replayed: outcome.replayed });
  }
}
