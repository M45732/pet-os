import {
  FRIEND_CODE_ALPHABET,
  type PetView,
  type SocialRefusal,
  type VisitKind,
} from '@pet-agent/protocol';

/**
 * Social rules that need the evaluated pet (ADR 0024). Everything that needs
 * both users' data is checked in SQL (app_social_command); this is the part the
 * API can decide from the visitor's own pet before writing.
 */
export function visitRefusal(
  pet: PetView | null,
  awayOnAdventure: boolean,
  kind: VisitKind,
): SocialRefusal | null {
  if (!pet || pet.stage === 'egg') return 'no_pet';
  if (awayOnAdventure) return 'pet_away';
  // A sleeping pet can still send a greeting card, but it does not go out to play.
  if (kind === 'play' && pet.state.mode === 'asleep') return 'pet_asleep';
  return null;
}

/**
 * Turns random bytes into a code from the friend-code alphabet (32 symbols, so
 * every byte maps without bias). Used for device pairing codes (ADR 0025).
 */
export function codeFromBytes(bytes: Uint8Array, length: number): string {
  if (bytes.length < length) throw new Error('not enough random bytes');
  let out = '';
  for (let i = 0; i < length; i++) out += FRIEND_CODE_ALPHABET[bytes[i]! % 32];
  return out;
}

/** XXXXX-XXXXX for display; the server accepts it with or without the dash. */
export function formatPairingCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}
