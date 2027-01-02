import {
  CHAT_MAX_CHARS,
  PcPastSchema,
  PetActionSchema,
  PetViewSchema,
  PresenceRoleSchema,
  UuidSchema,
} from '@pet-agent/protocol';
import { z } from 'zod';
import { ChatStateSchema } from '@pet-agent/chat-ui/sync';
import { PcRunStateSchema } from './pc-run';
import { REMOTE_OFF, RemoteStatusSchema } from './remote';

/**
 * Messages between the two windows (ADR 0015). The pet window is the hub: it
 * owns the only Supabase client (one token refresher, one realtime channel)
 * and talks to the API. The panel is a view that renders hub state and sends
 * requests. Both directions are validated because events cross a process
 * boundary inside the app.
 */
export const HUB_STATE_EVENT = 'pet-agent://hub-state';
export const HUB_REQUEST_EVENT = 'pet-agent://hub-request';
export const SETTINGS_CHANGED_EVENT = 'pet-agent://settings-changed';
/** Tray and pet menu: show the panel's settings. */
export const OPEN_SETTINGS_EVENT = 'pet-agent://open-settings';

/** A translatable status line: i18n key plus parameters. */
export const StatusSchema = z.object({
  key: z.string().max(100),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
export type Status = z.infer<typeof StatusSchema>;

export const HubStateSchema = z.object({
  configured: z.boolean(),
  demo: z.boolean(),
  auth: z.enum(['loading', 'signedOut', 'codeSent', 'signedIn']),
  email: z.string().nullable(),
  /** In `codeSent`: we sent the code by e-mail; false when the user already has one. */
  codeMailed: z.boolean(),
  pet: PetViewSchema.nullable(),
  /** True once the first pet request after sign-in has answered. */
  loaded: z.boolean(),
  live: z.boolean(),
  busy: z.boolean(),
  status: StatusSchema.nullable(),
  /** Null while signed out or without a pet. */
  chat: ChatStateSchema.nullable(),
  /** The shared input for chat and PC tasks (ADR 0036). */
  say: z.object({
    /** Id of the last text that went to the PC: the input clears itself. */
    sent: UuidSchema.nullable(),
    /** Id of the last text that went nowhere: the input gives it back. */
    failed: UuidSchema.nullable(),
    /** i18n key: why the last text went nowhere. */
    error: z.string().max(100).nullable(),
  }),
  /** What is being read aloud: a message, or the sample of the settings (ADR 0040). */
  reading: z.string().max(100).nullable(),
  /** The PC task that runs or ran last. */
  pc: PcRunStateSchema.nullable(),
  /** Earlier tasks from the web, for the context of a new one (ADR 0037). */
  webPast: z.array(PcPastSchema),
  /** Commands from the web (ADR 0031). */
  remote: RemoteStatusSchema,
  /** Presence of the pet as this desktop sees it (phase 4). */
  presence: z.object({
    deviceId: UuidSchema.nullable(),
    session: z.enum(['idle', 'registering', 'online', 'offline', 'revoked', 'unsupported']),
    role: PresenceRoleSchema.nullable(),
    /** Another device is primary (known even before its name is loaded). */
    otherPrimary: z.boolean(),
    /** Name of the device the pet is on, when it is not here and the name is known. */
    elsewhere: z.string().max(50).nullable(),
    /** The user still allows `render.pet` and `render.overlay` on this desktop (device overview). */
    overlayAllowed: z.boolean(),
    /** This desktop was primary but went offline past the lease: the pet may be elsewhere now. */
    lostLease: z.boolean(),
    mode: z.enum(['auto', 'manual']),
    travel: z.enum(['arrive', 'depart']).nullable(),
  }),
});
export type HubState = z.infer<typeof HubStateSchema>;

export const HubRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('sync') }),
  z.object({ type: z.literal('sendCode'), email: z.email().max(320) }),
  /** A code shown by the signed-in web app; sending a mail would make it invalid. */
  z.object({ type: z.literal('haveCode'), email: z.email().max(320) }),
  z.object({ type: z.literal('verify'), code: z.string().regex(/^\d{6}$/) }),
  z.object({ type: z.literal('changeEmail') }),
  z.object({ type: z.literal('signOut') }),
  z.object({ type: z.literal('create'), name: z.string().trim().min(1).max(30) }),
  z.object({ type: z.literal('action'), action: PetActionSchema }),
  z.object({ type: z.literal('callHere') }),
  z.object({ type: z.literal('presenceAuto') }),
  z.object({
    /** Chat message or PC task: the hub decides (ADR 0036). */
    type: z.literal('say'),
    id: UuidSchema,
    text: z.string().trim().min(1).max(CHAT_MAX_CHARS),
    /** An edited chat message: this one and everything after it go away. */
    replaces: UuidSchema.optional(),
  }),
  /** Conversations (ADR 0038). Without an id a new one is opened. */
  z.object({ type: z.literal('chatOpen'), id: UuidSchema.optional() }),
  z.object({ type: z.literal('chatDelete'), id: UuidSchema }),
  z.object({ type: z.literal('chatRegenerate'), messageId: UuidSchema }),
  z.object({ type: z.literal('chatStop') }),
  /** Reading aloud (ADR 0040); without an id a sample of the chosen voice. */
  z.object({ type: z.literal('read'), messageId: UuidSchema.optional() }),
  z.object({ type: z.literal('readStop') }),
  z.object({ type: z.literal('chatConsent') }),
  /** Chat replies with the ChatGPT plan on this PC (ADR 0034). */
  z.object({ type: z.literal('chatReplies'), on: z.boolean() }),
]);
export type HubRequest = z.infer<typeof HubRequestSchema>;

export const INITIAL_HUB_STATE: HubState = {
  configured: false,
  demo: false,
  auth: 'loading',
  email: null,
  codeMailed: false,
  pet: null,
  loaded: false,
  live: false,
  busy: false,
  status: null,
  chat: null,
  say: { sent: null, failed: null, error: null },
  reading: null,
  pc: null,
  webPast: [],
  remote: REMOTE_OFF,
  presence: {
    deviceId: null,
    session: 'idle',
    role: null,
    otherPrimary: false,
    elsewhere: null,
    overlayAllowed: true,
    lostLease: false,
    mode: 'auto',
    travel: null,
  },
};

/**
 * The pet is on another device (after the depart animation; its name may still be
 * loading), or this desktop lost its primary lease while offline.
 */
export function isAway(presence: HubState['presence']): boolean {
  if (presence.travel !== null) return false;
  return presence.lostLease || (presence.role === 'secondary' && presence.otherPrimary);
}

/**
 * Whether this desktop may draw the pet as an overlay: the device must be active
 * (not disabled in the device overview) and have both the general rendering
 * permission and the overlay permission (MASTER_PROMPT section 13).
 * Unknown (before the first heartbeat answers) keeps the pet visible.
 */
export function overlayAllowedFor(
  device: {
    status: 'active' | 'disabled';
    permissions: Readonly<Record<string, boolean>>;
  } | null,
): boolean {
  if (!device) return true;
  if (device.status !== 'active') return false;
  return device.permissions['render.pet'] === true && device.permissions['render.overlay'] === true;
}

/** The overlay hides while the pet is away or the user withdrew `render.pet` or `render.overlay`. */
export function isOverlayHidden(presence: HubState['presence']): boolean {
  return isAway(presence) || !presence.overlayAllowed;
}

/** Accept a pet unless it is older than what this client already showed (state_version, ARCHITECTURE 5.3). */
export function shouldAcceptPet(
  seenVersion: number,
  next: { stateVersion: number } | null,
): boolean {
  // A pet cannot disappear while signed in (account deletion signs out), so a
  // "no pet" answer after one was seen is stale.
  return next ? next.stateVersion >= seenVersion : seenVersion === 0;
}
