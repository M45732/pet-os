import type { ExportSocialRows } from '@pet-agent/core';
import type { SocialCommandType } from '@pet-agent/protocol';

/** Database interfaces of the phase 10 social API (ADR 0024). */

export type SocialCommandOutcome =
  | { ok: true; result: Record<string, unknown>; replayed: boolean }
  | { ok: false; reason: 'refused'; code: string }
  | { ok: false; reason: 'conflict' | 'invalid' | 'error' };

/** Service-role functions of the phase 10 migration. */
export interface SocialAdminDb {
  /** Raw overview JSON (validated by the handler); null on error. */
  overview(userId: string): Promise<unknown>;
  command(
    userId: string,
    key: string,
    hash: string,
    command: SocialCommandType,
    payload: Record<string, unknown>,
  ): Promise<SocialCommandOutcome>;
  /** A stored response for this key: replay, key reused for another request, none or error. */
  lookup(
    userId: string,
    key: string,
    hash: string,
    command: SocialCommandType,
  ): Promise<'replay' | 'conflict' | 'none' | 'error'>;
}

/** RLS reads as the signed-in user, for the data export. */
export interface SocialReadDb {
  exportAll(): Promise<ExportSocialRows>;
}
