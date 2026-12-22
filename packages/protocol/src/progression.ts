import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';
import { PetFormSchema, PetStageSchema, PetViewSchema } from './pet';

/**
 * Evolution and content (phase 8, ADR 0021): items, inventory, homes,
 * adventures and achievements. Everything here is cosmetic or narrative and is
 * earned by playing; nothing is sold or drawn at random for money (plan section 20).
 */

// ---------------------------------------------------------------- items

export const ITEM_KINDS = ['accessory', 'decoration', 'home'] as const;
export const ItemKindSchema = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const ITEM_RARITIES = ['common', 'uncommon', 'rare'] as const;
export const ItemRaritySchema = z.enum(ITEM_RARITIES);
export type ItemRarity = z.infer<typeof ItemRaritySchema>;

export interface ItemDefinition {
  id: string;
  kind: ItemKind;
  /** Accessories only: where it is worn. */
  slot?: 'head' | 'neck';
  rarity: ItemRarity;
}

/** Catalogue; art in assets/items (generated), seeded in item_definitions. */
export const ITEM_CATALOGUE = [
  { id: 'party_hat', kind: 'accessory', slot: 'head', rarity: 'common' },
  { id: 'beanie', kind: 'accessory', slot: 'head', rarity: 'common' },
  { id: 'flower_crown', kind: 'accessory', slot: 'head', rarity: 'uncommon' },
  { id: 'scarf', kind: 'accessory', slot: 'neck', rarity: 'common' },
  { id: 'bell_collar', kind: 'accessory', slot: 'neck', rarity: 'uncommon' },
  { id: 'bow_tie', kind: 'accessory', slot: 'neck', rarity: 'rare' },
  { id: 'home_nest', kind: 'home', rarity: 'common' },
  { id: 'home_burrow', kind: 'home', rarity: 'uncommon' },
  { id: 'home_treehouse', kind: 'home', rarity: 'rare' },
  { id: 'home_cloud', kind: 'home', rarity: 'rare' },
  { id: 'deco_lamp', kind: 'decoration', rarity: 'common' },
  { id: 'deco_plant', kind: 'decoration', rarity: 'common' },
  { id: 'deco_rug', kind: 'decoration', rarity: 'common' },
  { id: 'deco_books', kind: 'decoration', rarity: 'uncommon' },
  { id: 'deco_ball', kind: 'decoration', rarity: 'common' },
  { id: 'deco_picture', kind: 'decoration', rarity: 'uncommon' },
] as const satisfies readonly ItemDefinition[];

export type ItemId = (typeof ITEM_CATALOGUE)[number]['id'];
export const ITEM_IDS = ITEM_CATALOGUE.map((i) => i.id) as [ItemId, ...ItemId[]];
export const ItemIdSchema = z.enum(ITEM_IDS);

export function itemDefinition(id: string): ItemDefinition | null {
  return ITEM_CATALOGUE.find((i) => i.id === id) ?? null;
}

/** Where an owned item can be: worn (head, neck), the home theme, or a decoration spot. */
export const DECORATION_SLOTS = [
  'deco_1',
  'deco_2',
  'deco_3',
  'deco_4',
  'deco_5',
  'deco_6',
] as const;
export const INVENTORY_SLOTS = ['head', 'neck', 'home', ...DECORATION_SLOTS] as const;
export const InventorySlotSchema = z.enum(INVENTORY_SLOTS);
export type InventorySlot = z.infer<typeof InventorySlotSchema>;

/** `gift`: given by a friend on a visit (phase 10, ADR 0024). */
export const ITEM_SOURCES = ['starter', 'achievement', 'adventure', 'gift'] as const;
export const ItemSourceSchema = z.enum(ITEM_SOURCES);

export const InventoryItemViewSchema = z.object({
  itemId: ItemIdSchema,
  kind: ItemKindSchema,
  rarity: ItemRaritySchema,
  slot: InventorySlotSchema.nullable(),
  source: ItemSourceSchema,
  acquiredAt: IsoDateTimeSchema,
});
export type InventoryItemView = z.infer<typeof InventoryItemViewSchema>;

// ---------------------------------------------------------------- adventures

export const ADVENTURE_IDS = ['meadow_walk', 'creek', 'hilltop', 'old_forest'] as const;
export const AdventureIdSchema = z.enum(ADVENTURE_IDS);
export type AdventureId = z.infer<typeof AdventureIdSchema>;

export const AdventureOutcomeSchema = z.object({
  xp: z.int().min(0),
  /** Found item; null if nothing was found or it was already owned (then `duplicate`). */
  itemId: ItemIdSchema.nullable(),
  duplicate: z.boolean(),
  /** i18n key suffix for the little story (`adventures.stories.<story>`). */
  story: z.string().regex(/^[a-z_]{2,40}$/),
});
export type AdventureOutcome = z.infer<typeof AdventureOutcomeSchema>;

export const AdventureViewSchema = z.object({
  id: UuidSchema,
  adventureId: AdventureIdSchema,
  startedAt: IsoDateTimeSchema,
  endsAt: IsoDateTimeSchema,
  claimedAt: IsoDateTimeSchema.nullable(),
  /** Hidden until the pet is back (no spoilers). */
  outcome: AdventureOutcomeSchema.nullable(),
});
export type AdventureView = z.infer<typeof AdventureViewSchema>;

/** Public facts about an adventure, shown before starting (all possible finds are listed). */
export const AdventureInfoSchema = z.object({
  id: AdventureIdSchema,
  durationMinutes: z.int().min(1),
  minLevel: z.int().min(1),
  minStage: PetStageSchema,
  xp: z.int().min(0),
  finds: z.array(ItemIdSchema),
});
export type AdventureInfo = z.infer<typeof AdventureInfoSchema>;

// ---------------------------------------------------------------- achievements

/** No streaks, no daily attendance, no time pressure (plan sections 20 and 25). */
export const ACHIEVEMENT_IDS = [
  'first_steps',
  'good_appetite',
  'playmate',
  'growing_up',
  'all_grown_up',
  'level_five',
  'level_ten',
  'first_adventure',
  'seasoned_explorer',
  'collector',
  'home_maker',
] as const;
export const AchievementIdSchema = z.enum(ACHIEVEMENT_IDS);
export type AchievementId = z.infer<typeof AchievementIdSchema>;

export const AchievementViewSchema = z.object({
  id: AchievementIdSchema,
  unlockedAt: IsoDateTimeSchema.nullable(),
  /** Progress towards the goal, e.g. 4 of 10 feeds. */
  progress: z.int().min(0),
  goal: z.int().min(1),
  reward: ItemIdSchema.nullable(),
});
export type AchievementView = z.infer<typeof AchievementViewSchema>;

// ---------------------------------------------------------------- evolution

export const EvolutionViewSchema = z.object({
  /** null when fully grown (or still an egg: hatching comes first). */
  nextStage: PetStageSchema.nullable(),
  ready: z.boolean(),
  needsLevel: z.int().min(1).nullable(),
  needsAgeDays: z.int().min(0).nullable(),
  ageDays: z.int().min(0),
  /** For the step to adult: the form the pet's personality points to now. */
  formPreview: PetFormSchema.nullable(),
});
export type EvolutionView = z.infer<typeof EvolutionViewSchema>;

// ---------------------------------------------------------------- API

export const ProgressStatsSchema = z.object({
  feeds: z.int().min(0),
  plays: z.int().min(0),
  adventures: z.int().min(0),
  items: z.int().min(0),
  decorationsPlaced: z.int().min(0),
});
export type ProgressStats = z.infer<typeof ProgressStatsSchema>;

/** GET /api/v1/progress */
export const ProgressResponseSchema = z.object({
  petId: UuidSchema.nullable(),
  /** Pet state version this view was built for (0 without a pet); clients keep the newest. */
  stateVersion: z.int().min(0),
  inventory: z.array(InventoryItemViewSchema),
  adventures: z.object({
    available: z.array(AdventureInfoSchema),
    active: AdventureViewSchema.nullable(),
    recent: z.array(AdventureViewSchema),
  }),
  achievements: z.array(AchievementViewSchema),
  evolution: EvolutionViewSchema.nullable(),
  stats: ProgressStatsSchema,
});
export type ProgressResponse = z.infer<typeof ProgressResponseSchema>;

/** POST /api/v1/inventory/equip — `slot: null` takes the item off or out of the home. */
export const EquipItemCommandSchema = z
  .object({ petId: UuidSchema, itemId: ItemIdSchema, slot: InventorySlotSchema.nullable() })
  .strict();
export type EquipItemCommand = z.infer<typeof EquipItemCommandSchema>;

/** POST /api/v1/adventures */
export const StartAdventureCommandSchema = z
  .object({ petId: UuidSchema, adventureId: AdventureIdSchema })
  .strict();
export type StartAdventureCommand = z.infer<typeof StartAdventureCommandSchema>;

/** POST /api/v1/adventures/claim — collects the finished adventure. */
export const ClaimAdventureCommandSchema = z.object({ petId: UuidSchema }).strict();
export type ClaimAdventureCommand = z.infer<typeof ClaimAdventureCommandSchema>;

export const ProgressRefusalSchema = z.enum([
  'not_hatched',
  'level_too_low',
  'stage_too_low',
  'pet_asleep',
  'too_tired',
  'already_away',
  'not_back_yet',
  'nothing_to_claim',
  'not_owned',
  'wrong_slot',
  'on_adventure',
  'state_changed',
]);
export type ProgressRefusal = z.infer<typeof ProgressRefusalSchema>;

export const ProgressCommandResponseSchema = z.object({
  pet: PetViewSchema,
  progress: ProgressResponseSchema,
  /** New achievements unlocked by this command (show a small, quiet note). */
  unlocked: z.array(AchievementIdSchema),
  replayed: z.boolean(),
});
export type ProgressCommandResponse = z.infer<typeof ProgressCommandResponseSchema>;
