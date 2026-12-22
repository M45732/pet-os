import {
  achievementViews,
  adventureInfos,
  adventureRefusal,
  adventureView,
  evaluatePet,
  evolutionView,
  levelForXp,
  newlyReached,
  petRecordFromRows,
  planAdventure,
  slotRefusal,
  stableStringify,
  type AdventureRow,
  type PetRecord,
  type ProgressFacts,
} from '@pet-agent/core';
import {
  ClaimAdventureCommandSchema,
  EquipItemCommandSchema,
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  itemDefinition,
  StartAdventureCommandSchema,
  TraitValuesSchema,
  type InventoryItemView,
  type ItemId,
  type ProgressResponse,
  type ProgressStats,
  type TraitValues,
} from '@pet-agent/protocol';
import { authenticate, type HandlerDeps } from './handlers';
import { apiError, json, readJson, validationError } from './http';
import type {
  AchievementRow,
  InventoryRow,
  ProgressAdminDb,
  ProgressCommandName,
  ProgressCommandOutcome,
  ProgressReadDb,
  StatsRow,
} from './progress-types';

/** Phase 8: evolution, inventory, adventures, achievements (ADR 0021). */
export interface ProgressHandlerDeps extends HandlerDeps {
  progressAdmin(): ProgressAdminDb | null;
}

type Authed = NonNullable<Awaited<ReturnType<typeof authenticate>>['auth']>;
type FoundPet = NonNullable<Awaited<ReturnType<Authed['db']['getPet']>>>;

const RECENT_ADVENTURES = 10;
const iso = (s: string) => new Date(s).toISOString();

const EMPTY_STATS: ProgressStats = {
  feeds: 0,
  plays: 0,
  adventures: 0,
  items: 0,
  decorationsPlaced: 0,
};

function statsOf(row: StatsRow | null): ProgressStats {
  if (!row) return EMPTY_STATS;
  return {
    feeds: Number(row.feeds),
    plays: Number(row.plays),
    adventures: Number(row.adventures),
    items: Number(row.items),
    decorationsPlaced: Number(row.decorations_placed),
  };
}

/** Outcome seed: lifetime started adventures, so pruned history cannot repeat a seed. */
function adventureSeed(row: StatsRow | null): number | null {
  if (!row || row.adventures_started === undefined) return null;
  return Number(row.adventures_started);
}

function inventoryViews(rows: InventoryRow[]): InventoryItemView[] {
  return rows.flatMap((r) => {
    const def = itemDefinition(r.item_id);
    if (!def) return [];
    return [
      {
        itemId: def.id as ItemId,
        kind: def.kind,
        rarity: def.rarity,
        slot: r.slot as InventoryItemView['slot'],
        source: r.source,
        acquiredAt: iso(r.acquired_at),
      },
    ];
  });
}

async function traitsOf(auth: Authed, petId: string): Promise<TraitValues | null> {
  const p = await auth.db.ai?.getPersonality(petId).catch(() => null);
  const parsed = TraitValuesSchema.safeParse(p?.row.traits);
  return parsed.success ? parsed.data : null;
}

function factsOf(record: PetRecord, stats: ProgressStats): ProgressFacts {
  return {
    stage: record.stage,
    level: levelForXp(record.xp),
    feeds: stats.feeds,
    plays: stats.plays,
    adventures: stats.adventures,
    items: stats.items,
    decorationsPlaced: stats.decorationsPlaced,
  };
}

/**
 * Unlocks achievements the pet has reached (idempotent, server-side facts only).
 * Called after every write and on read, so the list heals itself. Best effort:
 * a failure never fails the command that triggered it.
 */
export async function syncAchievements(
  admin: ProgressAdminDb | null,
  read: ProgressReadDb | undefined,
  userId: string,
  record: PetRecord,
): Promise<string[]> {
  if (!admin || !read || record.stage === 'egg') return [];
  try {
    const [stats, unlocked] = await Promise.all([
      admin.stats(userId, record.id),
      read.listAchievements(record.id),
    ]);
    const reached = newlyReached(
      factsOf(record, statsOf(stats)),
      new Set(unlocked.map((a) => a.achievement_id)),
    );
    if (reached.length === 0) return [];
    return (await admin.unlockAchievements(userId, record.id, reached)) ?? [];
  } catch (e) {
    console.error('achievement sync failed', e instanceof Error ? e.message : e);
    return [];
  }
}

function emptyProgress(): ProgressResponse {
  return {
    petId: null,
    stateVersion: 0,
    inventory: [],
    adventures: { available: adventureInfos(), active: null, recent: [] },
    achievements: [],
    evolution: null,
    stats: EMPTY_STATS,
  };
}

async function buildProgress(
  deps: ProgressHandlerDeps,
  auth: Authed,
  record: PetRecord,
  now: Date,
): Promise<ProgressResponse> {
  const read = auth.db.progress;
  if (!read) return { ...emptyProgress(), petId: record.id, stateVersion: record.stateVersion };
  const admin = deps.progressAdmin();
  const [inventory, adventures, achievements, statsRow, traits] = await Promise.all([
    read.listInventory(record.id),
    read.listAdventures(record.id, RECENT_ADVENTURES + 1),
    read.listAchievements(record.id),
    admin ? admin.stats(auth.user.id, record.id) : Promise.resolve(null),
    traitsOf(auth, record.id),
  ]);
  const stats = statsOf(statsRow);
  const open = adventures.find((a) => a.claimed_at === null) ?? null;
  return {
    petId: record.id,
    stateVersion: record.stateVersion,
    inventory: inventoryViews(inventory),
    adventures: {
      available: adventureInfos(),
      active: open ? adventureView(open, now) : null,
      recent: adventures
        .filter((a) => a.claimed_at !== null)
        .slice(0, RECENT_ADVENTURES)
        .map((a) => adventureView(a, now)),
    },
    achievements: achievementViews(
      factsOf(record, stats),
      new Map(achievements.map((a: AchievementRow) => [a.achievement_id, a.unlocked_at])),
    ),
    evolution: record.stage === 'egg' ? null : evolutionView(record, traits, now),
    stats,
  };
}

async function setup(deps: ProgressHandlerDeps, request: Request) {
  const { auth, response } = await authenticate(deps, request);
  if (!auth) return { response };
  if (!auth.db.progress) return { response: apiError('unavailable', 'backend not configured') };
  return { auth, read: auth.db.progress };
}

async function readCommand(request: Request) {
  const key = IdempotencyKeySchema.safeParse(request.headers.get(IDEMPOTENCY_HEADER));
  if (!key.success) {
    return { error: apiError('bad_request', `${IDEMPOTENCY_HEADER} header (UUID) is required`) };
  }
  const body = await readJson(request);
  if (body === undefined) return { error: apiError('bad_request', 'invalid JSON body') };
  return { key: key.data, body };
}

function outcomeError(o: Exclude<ProgressCommandOutcome, { ok: true }>): Response {
  switch (o.reason) {
    case 'refused':
      return apiError('conflict', o.code);
    case 'conflict':
      return apiError('conflict', 'idempotency key was used for a different request');
    case 'not_found':
      return apiError('not_found', 'pet not found');
    case 'invalid':
      return apiError('bad_request', 'invalid values');
    default:
      return apiError('internal', 'could not save');
  }
}

/** Shared tail of every progress command: pet view, fresh progress, new achievements. */
async function respond(
  deps: ProgressHandlerDeps,
  auth: Authed,
  found: FoundPet,
  outcome: Extract<ProgressCommandOutcome, { ok: true }>,
): Promise<Response> {
  const now = deps.clock.now();
  let record = petRecordFromRows(outcome.pet, outcome.state, found.activities);
  const unlocked = outcome.replayed
    ? []
    : await syncAchievements(deps.progressAdmin(), auth.db.progress, auth.user.id, record);
  // Rewards changed the inventory and the state version: read both after the sync.
  if (unlocked.length > 0) record = (await reread(auth, record)) ?? record;
  const progress = await buildProgress(deps, auth, record, now);
  return json({
    pet: evaluatePet(record, now),
    progress,
    unlocked,
    replayed: outcome.replayed,
  });
}

async function runCommand(
  deps: ProgressHandlerDeps,
  name: ProgressCommandName,
  body: { petId: string } & Record<string, unknown>,
  key: string,
  auth: Authed,
  found: FoundPet,
  payload: Record<string, unknown>,
): Promise<Response> {
  const admin = deps.progressAdmin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  const hash = await deps.sha256(stableStringify({ command: name, body }));
  const outcome = await admin.command(auth.user.id, key, hash, name, body.petId, payload);
  if (!outcome.ok) return outcomeError(outcome);
  return respond(deps, auth, found, outcome);
}

/** The pet again (after an achievement sync bumped its state version). */
async function reread(auth: Authed, record: PetRecord): Promise<PetRecord | null> {
  const found = await auth.db.getPet();
  if (!found || found.pet.id !== record.id) return null;
  return petRecordFromRows(found.pet, found.state, found.activities);
}

async function ownPet(auth: Authed, petId: string) {
  const found = await auth.db.getPet();
  return found && found.pet.id === petId ? found : null;
}

// ------------------------------------------------------------------ handlers

/** GET /api/v1/progress — inventory, adventures, achievements, evolution. */
export async function getProgress(deps: ProgressHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.auth) return s.response;
  const found = await s.auth.db.getPet();
  if (!found) return json(emptyProgress());
  let record = petRecordFromRows(found.pet, found.state, found.activities);
  const unlocked = await syncAchievements(deps.progressAdmin(), s.read, s.auth.user.id, record);
  // Rewards changed the inventory and the state version: label the view with the new one.
  if (unlocked.length > 0) record = (await reread(s.auth, record)) ?? record;
  return json(await buildProgress(deps, s.auth, record, deps.clock.now()));
}

/** POST /api/v1/inventory/equip — command `item.equip` (wear, theme the home, place, put away). */
export async function equipItem(deps: ProgressHandlerDeps, request: Request): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.auth) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = EquipItemCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const refusal = slotRefusal(parsed.data.itemId, parsed.data.slot);
  if (refusal) return apiError('conflict', refusal);
  const found = await ownPet(s.auth, parsed.data.petId);
  if (!found) return apiError('not_found', 'pet not found');
  return runCommand(deps, 'item.equip', parsed.data, cmd.key, s.auth, found, {
    item_id: parsed.data.itemId,
    slot: parsed.data.slot,
  });
}

/** POST /api/v1/adventures — command `adventure.start`; the outcome is fixed now (seeded). */
export async function startAdventure(
  deps: ProgressHandlerDeps,
  request: Request,
): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.auth) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = StartAdventureCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const admin = deps.progressAdmin();
  if (!admin) return apiError('unavailable', 'backend not configured');
  const hash = await deps.sha256(
    stableStringify({ command: 'adventure.start', body: parsed.data }),
  );
  // Eligibility is checked on a snapshot; the database refuses with `state_changed`
  // when the pet changed since (it slept, played), and then we check again.
  for (let attempt = 0; ; attempt++) {
    const found = await ownPet(s.auth, parsed.data.petId);
    if (!found) return apiError('not_found', 'pet not found');
    const now = deps.clock.now();
    const record = petRecordFromRows(found.pet, found.state, found.activities);
    const [adventures, inventory, stats] = await Promise.all([
      s.read.listAdventures(record.id, 1),
      s.read.listInventory(record.id),
      admin.stats(s.auth.user.id, record.id),
    ]);
    const open = adventures.some((a: AdventureRow) => a.claimed_at === null);
    const refusal = adventureRefusal(evaluatePet(record, now), parsed.data.adventureId, open);
    if (refusal && refusal !== 'already_away') {
      // A retry of a start that went through earlier is replayed, not refused because
      // the pet has changed since (back home, asleep). `already_away` goes on to the
      // command, which replays or refuses.
      const stored = await deps
        .admin()
        ?.lookupCommand(s.auth.user.id, cmd.key, hash, 'adventure.start');
      if (stored?.status === 'replay') {
        return respond(deps, s.auth, found, {
          ok: true,
          pet: stored.pet,
          state: stored.state,
          result: {},
          replayed: true,
        });
      }
      if (stored?.status === 'conflict') {
        return apiError('conflict', 'idempotency key was used for a different request');
      }
      return apiError('conflict', refusal);
    }
    // Without the lifetime counter the outcome would be seeded wrongly for good: refuse.
    const seed = adventureSeed(stats);
    if (seed === null) return apiError('internal', 'could not read progress');
    const plan = planAdventure(
      record.id,
      parsed.data.adventureId,
      seed,
      new Set(inventory.map((i) => i.item_id)),
      now,
    );
    const outcome = await admin.command(
      s.auth.user.id,
      cmd.key,
      hash,
      'adventure.start',
      parsed.data.petId,
      {
        adventure_id: plan.adventureId,
        started_at: plan.startedAt,
        ends_at: plan.endsAt,
        outcome: plan.outcome,
        expected_version: found.pet.state_version,
      },
    );
    if (outcome.ok) return respond(deps, s.auth, found, outcome);
    if (outcome.reason === 'refused' && outcome.code === 'state_changed' && attempt < 2) continue;
    return outcomeError(outcome);
  }
}

/** POST /api/v1/adventures/claim — command `adventure.claim` (XP and the find). */
export async function claimAdventure(
  deps: ProgressHandlerDeps,
  request: Request,
): Promise<Response> {
  const s = await setup(deps, request);
  if (!s.auth) return s.response;
  const cmd = await readCommand(request);
  if (cmd.error) return cmd.error;
  const parsed = ClaimAdventureCommandSchema.safeParse(cmd.body);
  if (!parsed.success) return validationError(parsed.error);
  const found = await ownPet(s.auth, parsed.data.petId);
  if (!found) return apiError('not_found', 'pet not found');
  return runCommand(deps, 'adventure.claim', parsed.data, cmd.key, s.auth, found, {});
}

/** Whether the pet is out on an adventure now (life actions wait until it is back). */
export async function isAwayOnAdventure(
  read: ProgressReadDb | undefined,
  petId: string,
  now: Date,
): Promise<boolean> {
  if (!read) return false;
  const [latest] = await read.listAdventures(petId, 1);
  return !!latest && latest.claimed_at === null && now.getTime() < Date.parse(latest.ends_at);
}
