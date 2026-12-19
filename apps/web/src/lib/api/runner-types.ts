import type { RunnerRuntimeMode } from '@pet-agent/protocol';

/** A runtime as the user reads it under RLS (`last_seq` is not readable). */
export interface RuntimeRow {
  id: string;
  name: string;
  runtime_mode: RunnerRuntimeMode;
  public_key: string;
  status: 'active' | 'revoked';
  client_version: string | null;
  providers: unknown;
  last_seen_at: string | null;
  created_at: string;
}
