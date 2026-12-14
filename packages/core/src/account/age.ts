import { MINIMUM_AGE } from '@pet-agent/protocol';
import { err, ok, type Result } from '../shared/result';

/**
 * Age gate from a birth year only (we do not store full birth dates: data minimisation).
 * A user born in year Y is treated as old enough from 1 January of Y + MINIMUM_AGE + 1
 * at the latest; in year Y + MINIMUM_AGE we cannot tell, so we ask them to wait (conservative).
 */
export function checkMinimumAge(birthYear: number, now: Date): Result<true> {
  const year = now.getUTCFullYear();
  if (birthYear > year)
    return err({ code: 'invalid_birth_year', message: 'birth year is in the future' });
  if (year - birthYear > MINIMUM_AGE) return ok(true);
  return err({ code: 'too_young', message: `minimum age is ${MINIMUM_AGE}` });
}
