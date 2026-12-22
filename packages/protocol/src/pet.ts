import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';

/**
 * Pet schemas shared by server, clients and the life engine (docs/LIFE_ENGINE.md).
 * Needs are satisfaction levels: 0 = fully unmet, 100 = fully satisfied
 * (so `satiety` 100 means "not hungry at all").
 */
export const NEED_KEYS = ['satiety', 'energy', 'joy', 'curiosity', 'social', 'rest'] as const;
export type NeedKey = (typeof NEED_KEYS)[number];

const NeedValueSchema = z.number().min(0).max(100);
export const PetNeedsSchema = z.object({
  satiety: NeedValueSchema,
  energy: NeedValueSchema,
  joy: NeedValueSchema,
  curiosity: NeedValueSchema,
  social: NeedValueSchema,
  rest: NeedValueSchema,
});
export type PetNeeds = z.infer<typeof PetNeedsSchema>;

export const PetModeSchema = z.enum(['egg', 'awake', 'asleep']);
export type PetMode = z.infer<typeof PetModeSchema>;

export const PetActivityKindSchema = z.enum([
  'egg',
  'idle',
  'walk',
  'sit',
  'think',
  'explore',
  'snack',
  'sleep',
  'eat',
  'play',
]);
export type PetActivityKind = z.infer<typeof PetActivityKindSchema>;

/** `simulated` = virtual life during absence, `agent_action` = real agent work (phase 5). */
export const PetActivitySourceSchema = z.enum(['simulated', 'user', 'agent_action']);
export type PetActivitySource = z.infer<typeof PetActivitySourceSchema>;

export const PetActivitySchema = z.object({
  kind: PetActivityKindSchema,
  source: PetActivitySourceSchema,
  startedAt: IsoDateTimeSchema,
  endedAt: IsoDateTimeSchema.nullable(),
});
export type PetActivity = z.infer<typeof PetActivitySchema>;

/** Authoritative life state snapshot; the engine advances it lazily from `simulatedUntil`. */
export const PetLifeStateSchema = z.object({
  rulesVersion: z.int().min(1),
  mode: PetModeSchema,
  activity: PetActivityKindSchema,
  activitySince: IsoDateTimeSchema,
  needs: PetNeedsSchema,
  simulatedUntil: IsoDateTimeSchema,
  lastInteractionAt: IsoDateTimeSchema.nullable(),
  cooldowns: z.object({
    feed: IsoDateTimeSchema.nullable(),
    play: IsoDateTimeSchema.nullable(),
  }),
});
export type PetLifeState = z.infer<typeof PetLifeStateSchema>;

export const PetMoodSchema = z.enum([
  'happy',
  'content',
  'sleepy',
  'hungry',
  'tired',
  'bored',
  'lonely',
]);
export type PetMood = z.infer<typeof PetMoodSchema>;

/** Shared animation states (ADR 0007). */
export const PET_ANIMATION_STATES = [
  'egg',
  'hatching',
  'idle',
  'walk',
  'sit',
  'sleep',
  'eat',
  'happy',
  'curious',
  'thinking',
  'working',
  'talking',
  'greeting',
  'traveling',
] as const;
export const PetAnimationStateSchema = z.enum(PET_ANIMATION_STATES);
export type PetAnimationState = z.infer<typeof PetAnimationStateSchema>;

/** Life stages (plan section 20, ADR 0021): egg → baby → child → adult. */
export const PET_STAGES = ['egg', 'baby', 'child', 'adult'] as const;
export const PetStageSchema = z.enum(PET_STAGES);
export type PetStage = z.infer<typeof PetStageSchema>;

export const PET_NAME_MAX = 30;
export const PetNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(PET_NAME_MAX)
  // eslint-disable-next-line no-control-regex -- the point is to reject control characters
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'control characters are not allowed');

export const SpeciesIdSchema = z.string().regex(/^[a-z][a-z0-9_]{1,30}$/);
export const DEFAULT_SPECIES_ID = 'sprout';
/** Species with artwork in assets/pets (seeded in pet_species). */
export const SPECIES_IDS = ['sprout', 'pebble', 'puff'] as const;

/**
 * Adult forms (ADR 0021): chosen by the pet's personality when it grows up.
 * `bright` = outgoing (playful, sociable, funny, creative),
 * `wild` = explorer (curious, brave, independent, calm).
 */
export const PET_FORMS = ['bright', 'wild'] as const;
export const PetFormSchema = z.enum(PET_FORMS);
export type PetForm = z.infer<typeof PetFormSchema>;

const AppearanceItemSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,40}$/)
  .nullable();
/** Equipped cosmetics shown on every device (inventory slots head, neck, home). */
export const PetAppearanceSchema = z.object({
  head: AppearanceItemSchema,
  neck: AppearanceItemSchema,
  home: AppearanceItemSchema,
});
export type PetAppearance = z.infer<typeof PetAppearanceSchema>;
export const EMPTY_APPEARANCE: PetAppearance = { head: null, neck: null, home: null };

/** What clients render: identity + state evaluated at `evaluatedAt`. */
export const PetViewSchema = z.object({
  id: UuidSchema,
  speciesId: SpeciesIdSchema,
  name: z.string(),
  stage: PetStageSchema,
  /** Adult form, null before adulthood. */
  form: PetFormSchema.nullable(),
  appearance: PetAppearanceSchema,
  level: z.int().min(1),
  xp: z.int().min(0),
  xpForNextLevel: z.int().min(1),
  createdAt: IsoDateTimeSchema,
  hatchedAt: IsoDateTimeSchema.nullable(),
  stateVersion: z.int().min(0),
  evaluatedAt: IsoDateTimeSchema,
  state: PetLifeStateSchema,
  mood: PetMoodSchema,
  wellbeing: z.int().min(0).max(100),
  animation: PetAnimationStateSchema,
  /** True on the first visit after a long absence: greet, never blame. */
  welcomeBack: z.boolean(),
  recentActivities: z.array(PetActivitySchema),
});
export type PetView = z.infer<typeof PetViewSchema>;

export const PetResponseSchema = z.object({ pet: PetViewSchema.nullable() });
export type PetResponse = z.infer<typeof PetResponseSchema>;

// ---------------------------------------------------------------- commands (ADR 0010)

export const PET_ACTIONS = ['hatch', 'feed', 'play', 'sleep', 'wake', 'evolve'] as const;
export const PetActionSchema = z.enum(PET_ACTIONS);
export type PetAction = z.infer<typeof PetActionSchema>;

/** `pet.create` (POST /api/v1/pet). MVP: one pet per user. */
export const CreatePetCommandSchema = z
  .object({
    name: PetNameSchema,
    speciesId: SpeciesIdSchema.default(DEFAULT_SPECIES_ID),
  })
  .strict();
export type CreatePetCommand = z.infer<typeof CreatePetCommandSchema>;

/** `pet.<action>` (POST /api/v1/pet/actions/<action>). */
export const PetActionCommandSchema = z.object({ petId: UuidSchema }).strict();
export type PetActionCommand = z.infer<typeof PetActionCommandSchema>;

/** Expected domain refusals; the API maps them to 409 with this code in `message`. */
export const PetRefusalSchema = z.enum([
  'invalid_state',
  'pet_asleep',
  'pet_awake',
  'not_hungry',
  'too_tired',
  /** `evolve` before the next stage's level and age are reached. */
  'not_ready',
  /** Life actions while the pet is away on an adventure. */
  'on_adventure',
]);
export type PetRefusal = z.infer<typeof PetRefusalSchema>;

// ---------------------------------------------------------------- events

export const PET_EVENT_TYPES = [
  'pet.created',
  'pet.hatched',
  'pet.fed',
  'pet.played',
  'pet.slept',
  'pet.woke',
  'pet.greeted',
  'pet.level.up',
  'pet.mood.changed',
  'pet.evolved',
  'pet.adventure.started',
  'pet.adventure.returned',
  'pet.appearance.changed',
  'pet.achievement.unlocked',
] as const;
export const PetEventTypeSchema = z.enum(PET_EVENT_TYPES);
export type PetEventType = z.infer<typeof PetEventTypeSchema>;

/** Minimal realtime hint on topic `pet:<id>` (ADR 0004). */
export const PetBroadcastSchema = z.object({
  eventId: UuidSchema,
  type: z.string(),
  petId: UuidSchema,
  stateVersion: z.int().min(0),
});
export type PetBroadcast = z.infer<typeof PetBroadcastSchema>;
