import type { UpdateProfileCommand } from '@pet-agent/protocol';
import type { Clock } from '../shared/clock';
import { checkMinimumAge } from './age';
import { err, ok, type Result } from '../shared/result';

/** Column changes for `profiles` derived from a validated command. */
export interface ProfilePatch {
  display_name?: string;
  locale?: 'de' | 'en';
  birth_year?: number;
}

export function planProfileUpdate(cmd: UpdateProfileCommand, clock: Clock): Result<ProfilePatch> {
  const patch: ProfilePatch = {};
  if (cmd.displayName !== undefined) patch.display_name = cmd.displayName;
  if (cmd.locale !== undefined) patch.locale = cmd.locale;
  if (cmd.birthYear !== undefined) {
    const age = checkMinimumAge(cmd.birthYear, clock.now());
    if (!age.ok) return err(age.error);
    patch.birth_year = cmd.birthYear;
  }
  return ok(patch);
}
