import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';
import { PetAppearanceSchema, PetFormSchema, PetStageSchema, SpeciesIdSchema } from './pet';
import { ItemIdSchema } from './progression';

/**
 * Social ecosystem (phase 10, ADR 0024): friends by code, visits, play dates,
 * gifts between friends, blocking and reports. Social features are opt-in
 * (plan section 21). Friends only ever see a pet card (name, species, stage,
 * look, level); memories, chat, personality and agent context never cross
 * between users. Pets greet each other with preset greetings only (no free text).
 */

/** 8 characters without 0/O/1/I; shared by the user, rotatable. */
export const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const FriendCodeSchema = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/, 'invalid friend code');

/** Friend codes as people type them: lower case, spaces and dashes allowed. */
export function normalizeFriendCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

export const SOCIAL_LIMITS = {
  maxFriends: 200,
  /** Friend requests a user may send in 24 hours (also slows down code guessing). */
  requestsPerDay: 20,
  maxPendingOutgoing: 50,
  visitsPerDay: 30,
  reportsPerDay: 10,
  /** XP both pets get from a play date; one play date per pair and UTC day. */
  playXp: 15,
  /** Open name reports from different people that hide a pet name until reviewed. */
  autoHideNameReports: 3,
} as const;

export const GREETINGS = ['wave', 'hug', 'dance', 'snack', 'song'] as const;
export const GreetingSchema = z.enum(GREETINGS);
export type Greeting = z.infer<typeof GreetingSchema>;

export const VISIT_KINDS = ['visit', 'play'] as const;
export const VisitKindSchema = z.enum(VISIT_KINDS);
export type VisitKind = z.infer<typeof VisitKindSchema>;

export const REPORT_REASONS = ['inappropriate_name', 'harassment', 'spam', 'other'] as const;
export const ReportReasonSchema = z.enum(REPORT_REASONS);
export type ReportReason = z.infer<typeof ReportReasonSchema>;

/** What a friend sees of a pet. `name` is null while moderation hides it. */
export const SocialPetCardSchema = z.object({
  name: z.string().nullable(),
  speciesId: SpeciesIdSchema,
  stage: PetStageSchema,
  form: PetFormSchema.nullable(),
  appearance: PetAppearanceSchema,
  level: z.int().min(1),
});
export type SocialPetCard = z.infer<typeof SocialPetCardSchema>;

export const SocialPersonSchema = z.object({
  userId: UuidSchema,
  since: IsoDateTimeSchema,
  /** null when the person has no hatched pet (or left the social features). */
  pet: SocialPetCardSchema.nullable(),
});
export type SocialPerson = z.infer<typeof SocialPersonSchema>;

export const SocialVisitViewSchema = z.object({
  id: UuidSchema,
  direction: z.enum(['sent', 'received']),
  /** The other person; their card only while you are friends. */
  userId: UuidSchema.nullable(),
  pet: SocialPetCardSchema.nullable(),
  kind: VisitKindSchema,
  greeting: GreetingSchema,
  giftItemId: ItemIdSchema.nullable(),
  xp: z.int().min(0),
  createdAt: IsoDateTimeSchema,
  seen: z.boolean(),
});
export type SocialVisitView = z.infer<typeof SocialVisitViewSchema>;

export const SocialOverviewSchema = z.object({
  /** null = social features are off for this user (the default). */
  profile: z.object({ friendCode: FriendCodeSchema, enabledAt: IsoDateTimeSchema }).nullable(),
  /** Moderation state of the user's own account. */
  restrictions: z.object({
    nameHidden: z.boolean(),
    suspendedUntil: IsoDateTimeSchema.nullable(),
  }),
  /** The operator paused social features for everyone. */
  paused: z.boolean(),
  friends: z.array(SocialPersonSchema),
  incoming: z.array(SocialPersonSchema),
  outgoing: z.array(SocialPersonSchema),
  blocked: z.array(z.object({ userId: UuidSchema, since: IsoDateTimeSchema })),
  visits: z.array(SocialVisitViewSchema),
  /** Visits received since the last look (marked seen by this read). */
  unseen: z.int().min(0),
  /** Friends this pet already played with today (UTC day). */
  playedToday: z.array(UuidSchema),
});
export type SocialOverview = z.infer<typeof SocialOverviewSchema>;

// ---------------------------------------------------------------- commands (ADR 0010)

const UserRef = z.object({ userId: UuidSchema });

/** POST /api/v1/social — one endpoint, the command type in `type`. */
export const SocialCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('social.enable') }).strict(),
  z.object({ type: z.literal('social.disable') }).strict(),
  z.object({ type: z.literal('social.rotate_code') }).strict(),
  z
    .object({
      type: z.literal('friend.request'),
      code: z.string().max(20).transform(normalizeFriendCode).pipe(FriendCodeSchema),
    })
    .strict(),
  UserRef.extend({ type: z.literal('friend.accept') }).strict(),
  /** Declines an incoming request or withdraws an own one. */
  UserRef.extend({ type: z.literal('friend.decline') }).strict(),
  UserRef.extend({ type: z.literal('friend.remove') }).strict(),
  UserRef.extend({ type: z.literal('user.block') }).strict(),
  UserRef.extend({ type: z.literal('user.unblock') }).strict(),
  UserRef.extend({
    type: z.literal('user.report'),
    reason: ReportReasonSchema,
    note: z.string().trim().max(500).optional(),
  }).strict(),
  UserRef.extend({
    type: z.literal('pet.visit'),
    kind: VisitKindSchema,
    greeting: GreetingSchema,
    giftItemId: ItemIdSchema.nullable().default(null),
  }).strict(),
]);
export type SocialCommand = z.infer<typeof SocialCommandSchema>;
export type SocialCommandType = SocialCommand['type'];

export const SocialCommandResponseSchema = z.object({
  overview: SocialOverviewSchema,
  replayed: z.boolean(),
});
export type SocialCommandResponse = z.infer<typeof SocialCommandResponseSchema>;

/** Expected domain refusals; the API maps them to 409 with this code in `message`. */
export const SocialRefusalSchema = z.enum([
  'social_off',
  'social_paused',
  'suspended',
  /** Unknown code, own code, blocked either way, or the other person is not social. */
  'code_not_found',
  'already_friends',
  'request_pending',
  'friend_limit',
  'too_many_requests',
  'no_request',
  'not_friends',
  'not_found',
  'no_pet',
  'friend_no_pet',
  'pet_away',
  'pet_asleep',
  'already_played_today',
  'too_many_visits',
  'gift_not_owned',
  'gift_equipped',
  'already_owned',
  'too_many_reports',
  /** The visitor's pet changed while the visit was checked (the API checks again). */
  'state_changed',
]);
export type SocialRefusal = z.infer<typeof SocialRefusalSchema>;
