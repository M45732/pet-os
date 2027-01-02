import { z } from 'zod';

/**
 * Local, non-secret desktop preferences. They are device settings, not pet
 * state, so they stay on this device (localStorage of the app's own origin,
 * shared by both windows; changes reach the other window via `storage` events).
 */
export const PERFORMANCE_MODES = ['off', 'reduced', 'hidden'] as const;
export type PerformanceMode = (typeof PERFORMANCE_MODES)[number];

export const PET_SIZES = { small: 0.75, medium: 1, large: 1.5 } as const;
export type PetSize = keyof typeof PET_SIZES;

export const THEMES = ['system', 'light', 'dark'] as const;
export const LANGUAGES = ['system', 'de', 'en'] as const;

/** `device` = the voice of Windows; the others are the local AI voices (ADR 0040). */
export const VOICES = ['caro_davy', 'estelle', 'marius', 'peter_yearsley'] as const;
export type VoiceChoice = 'device' | (typeof VOICES)[number];

export const SettingsSchema = z.object({
  /** Look and language of this app; `system` follows Windows. */
  theme: z.enum(THEMES).catch('system'),
  language: z.enum(LANGUAGES).catch('system'),
  alwaysOnTop: z.boolean().catch(true),
  clickThrough: z.boolean().catch(false),
  /** off = full animation, reduced = still frames, hidden = pet window hidden (gaming). */
  performance: z.enum(PERFORMANCE_MODES).catch('off'),
  size: z.enum(['small', 'medium', 'large']).catch('medium'),
  /** PC control prototype (ADR 0028): opt-in. */
  pcControl: z.boolean().catch(false),
  /** Chosen ChatGPT model; null = OpenAI's first (ADR 0029). */
  aiModel: z.string().nullable().catch(null),
  /** The note about using the ChatGPT plan was read. */
  aiWelcomed: z.boolean().catch(false),
  /** This PC writes the pet's chat replies with the ChatGPT plan (ADR 0034): opt-in. */
  chatReplies: z.boolean().catch(false),
  /** New replies are read aloud on this PC (ADR 0040): opt-in. */
  readAloud: z.boolean().catch(false),
  voice: z.enum(['device', ...VOICES]).catch('device'),
  /** Web control was just switched on; the device permission is still to be given (ADR 0031). */
  pcRemoteGrant: z.boolean().catch(false),
  /** Last pet window position in physical pixels; null = default corner. */
  position: z.object({ x: z.number().int(), y: z.number().int() }).nullable().catch(null),
});

export type DesktopSettings = z.infer<typeof SettingsSchema>;

export const SETTINGS_KEY = 'pet-agent.desktop.settings.v1';

export const DEFAULT_SETTINGS: DesktopSettings = SettingsSchema.parse({});

/** Tolerant parse: unknown or broken fields fall back to defaults one by one. */
export function parseSettings(raw: string | null): DesktopSettings {
  if (!raw) return DEFAULT_SETTINGS;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_SETTINGS;
  }
  const parsed = SettingsSchema.safeParse(typeof value === 'object' && value !== null ? value : {});
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadSettings(storage: SettingsStorage): DesktopSettings {
  return parseSettings(storage.getItem(SETTINGS_KEY));
}

export function saveSettings(
  storage: SettingsStorage,
  patch: Partial<DesktopSettings>,
): DesktopSettings {
  const next = { ...loadSettings(storage), ...patch };
  storage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

/** Base logical size of the pet window at size "medium". */
export const PET_WINDOW = { width: 200, height: 240 } as const;

/** Room around the pet for the text field and a longer answer (ADR 0036). */
export const TALK_ROOM = { minWidth: 300, height: 170 } as const;

export function petWindowSize(size: PetSize, talking = false): { width: number; height: number } {
  const f = PET_SIZES[size];
  const width = Math.round(PET_WINDOW.width * f);
  const height = Math.round(PET_WINDOW.height * f);
  return talking
    ? { width: Math.max(width, TALK_ROOM.minWidth), height: height + TALK_ROOM.height }
    : { width, height };
}
