import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_TABLES, SYSTEM_TABLES, USER_DATA_TABLES } from './index';

const migrationsDir = join(import.meta.dirname, '../../../supabase/migrations');
const sql = readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(migrationsDir, f), 'utf8'))
  .join('\n');

function columnsOf(table: string): string[] {
  const m = new RegExp(`create table public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(sql);
  if (!m?.[1]) throw new Error(`table ${table} not found in migrations`);
  return m[1]
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-z_]+ /.test(l) && !/^(primary|unique|check|constraint)\b/.test(l))
    .map((l) => l.split(' ')[0]!)
    .sort();
}

// Expected columns mirror src/types.ts; update both together. Only `create table`
// columns are parsed: columns added later by `alter table` are listed in types.ts only.
const expected: Record<string, string[]> = {
  profiles: ['birth_year', 'created_at', 'display_name', 'id', 'locale', 'updated_at'],
  privacy_preferences: ['granted', 'id', 'purpose', 'updated_at', 'user_id', 'version'],
  audit_logs: ['action', 'created_at', 'id', 'metadata', 'target_id', 'target_type', 'user_id'],
  command_requests: [
    'command',
    'created_at',
    'expires_at',
    'idempotency_key',
    'request_hash',
    'response',
    'user_id',
  ],
  pet_species: ['asset_version', 'created_at', 'enabled', 'id', 'name_de', 'name_en'],
  pets: [
    'created_at',
    'hatched_at',
    'id',
    'last_interaction_at',
    'level',
    'name',
    'rules_version',
    'species_id',
    'stage',
    'state_version',
    'updated_at',
    'user_id',
    'xp',
  ],
  pet_states: [
    'pet_id',
    'rules_version',
    'simulated_until',
    'state',
    'state_version',
    'updated_at',
    'user_id',
  ],
  pet_activities: [
    'created_at',
    'ended_at',
    'id',
    'kind',
    'pet_id',
    'source',
    'started_at',
    'user_id',
  ],
  pet_experience: ['amount', 'created_at', 'id', 'pet_id', 'reason', 'user_id'],
  events: [
    'correlation_id',
    'device_id',
    'id',
    'idempotency_key',
    'occurred_at',
    'payload',
    'pet_id',
    'processed_at',
    'runtime_id',
    'schema_version',
    'sensitivity',
    'source',
    'state_version',
    'type',
    'user_id',
  ],
  devices: [
    'auth_session_id',
    'client_version',
    'created_at',
    'foreground',
    'id',
    'last_activity_at',
    'last_seen_at',
    'last_seq',
    'name',
    'platform',
    'priority',
    'protocol_version',
    'status',
    'token_hash',
    'updated_at',
    'user_id',
  ],
  device_capabilities: ['capability', 'device_id', 'user_id'],
  device_permissions: ['device_id', 'granted', 'permission', 'updated_at', 'user_id'],
  presence_sessions: [
    'last_transition',
    'manual_device_id',
    'pet_id',
    'primary_device_id',
    'reason',
    'since',
    'updated_at',
    'user_id',
    'version',
  ],
  ai_settings: [
    'ai_consents',
    'byok_connection_id',
    'daily_limit_micro_usd',
    'kill_agent',
    'kill_autonomous',
    'kill_runner',
    'kill_sensors',
    'monthly_limit_micro_usd',
    'proactive_enabled',
    'proactive_max_per_day',
    'provider_mode',
    'quiet_end',
    'quiet_start',
    'timezone',
    'updated_at',
    'user_id',
  ],
  system_kill_switches: ['enabled', 'reason', 'scope', 'updated_at'],
  system_disabled_providers: ['created_at', 'provider', 'reason'],
  provider_connections: [
    'auth_type',
    'consents',
    'created_at',
    'id',
    'key_hint',
    'label',
    'last_used_at',
    'provider',
    'status',
    'user_id',
  ],
  provider_credentials: [
    'ciphertext',
    'connection_id',
    'created_at',
    'key_id',
    'nonce',
    'user_id',
    'wrapped_key',
  ],
  pet_personalities: ['baseline', 'pet_id', 'traits', 'updated_at', 'user_id', 'version'],
  personality_changes: [
    'cause',
    'created_at',
    'delta',
    'id',
    'pet_id',
    'source',
    'trait',
    'user_id',
  ],
  pet_memories: [
    'content',
    'created_at',
    'expires_at',
    'id',
    'kind',
    'origin_task_id',
    'pet_id',
    'relevance',
    'sensitivity',
    'source',
    'trust',
    'updated_at',
    'user_id',
  ],
  memory_history: ['action', 'actor', 'created_at', 'id', 'memory_id', 'user_id'],
  chat_messages: [
    'ai_generated',
    'content',
    'created_at',
    'id',
    'kind',
    'pet_id',
    'role',
    'task_id',
    'user_id',
  ],
  agent_tasks: [
    'attempt',
    'created_at',
    'dedupe_key',
    'error',
    'id',
    'lease_expires_at',
    'lease_owner',
    'max_attempts',
    'payload',
    'pet_id',
    'result',
    'run_after',
    'state',
    'type',
    'updated_at',
    'user_id',
  ],
  agent_runs: [
    'auth_type',
    'cost_micro_usd',
    'error',
    'finished_at',
    'id',
    'input_tokens',
    'model',
    'outcome',
    'output_tokens',
    'provider',
    'runtime_mode',
    'started_at',
    'task_id',
    'task_type',
    'tools',
    'user_id',
  ],
  agent_approvals: [
    'action',
    'created_at',
    'decided_at',
    'expires_at',
    'id',
    'pet_id',
    'state',
    'summary',
    'task_id',
    'user_id',
  ],
  runtimes: [
    'client_version',
    'created_at',
    'id',
    'last_seen_at',
    'last_seq',
    'name',
    'paused',
    'providers',
    'public_key',
    'revoked_at',
    'runtime_mode',
    'status',
    'user_id',
  ],
  installed_skills: [
    'enabled',
    'installed',
    'installed_at',
    'permissions',
    'skill_id',
    'updated_at',
    'user_id',
    'version',
  ],
  reminders: [
    'created_at',
    'delivered_at',
    'due_at',
    'id',
    'local_time',
    'pet_id',
    'recurrence',
    'source',
    'state',
    'task_id',
    'text',
    'timezone',
    'updated_at',
    'user_id',
  ],
  schedules: [
    'created_at',
    'enabled',
    'id',
    'kind',
    'last_run_at',
    'local_time',
    'next_run_at',
    'pet_id',
    'timezone',
    'updated_at',
    'user_id',
    'weekdays',
  ],
  integrations: [
    'account_hint',
    'created_at',
    'error',
    'id',
    'last_used_at',
    'provider',
    'scopes',
    'status',
    'updated_at',
    'user_id',
  ],
  integration_credentials: [
    'access_expires_at',
    'ciphertext',
    'integration_id',
    'key_id',
    'nonce',
    'updated_at',
    'user_id',
    'wrapped_key',
  ],
  oauth_states: [
    'code_verifier',
    'created_at',
    'expires_at',
    'provider',
    'return_to',
    'state_hash',
    'user_id',
  ],
  item_definitions: ['created_at', 'enabled', 'id', 'kind', 'rarity', 'slot'],
  inventory_items: ['acquired_at', 'id', 'item_id', 'pet_id', 'slot', 'source', 'user_id'],
  adventures: [
    'adventure_id',
    'claimed_at',
    'ends_at',
    'id',
    'outcome',
    'pet_id',
    'started_at',
    'user_id',
  ],
  achievements: ['achievement_id', 'pet_id', 'unlocked_at', 'user_id'],
  runtime_pairing_codes: [
    'code_hash',
    'created_at',
    'expires_at',
    'runtime_id',
    'used_at',
    'user_id',
  ],
};

describe('database types match migrations', () => {
  for (const [table, cols] of Object.entries(expected)) {
    it(`${table} columns`, () => {
      expect(columnsOf(table)).toEqual(cols);
    });
  }

  it('every table has RLS enabled', () => {
    for (const table of Object.keys(expected)) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`);
    }
  });

  it('every user table is covered by export or deletion', () => {
    const covered = new Set<string>([
      ...USER_DATA_TABLES.exported,
      ...USER_DATA_TABLES.deletedByCascade,
      ...USER_DATA_TABLES.anonymisedOnDeletion,
      ...CATALOGUE_TABLES,
      ...SYSTEM_TABLES,
    ]);
    for (const table of Object.keys(expected)) expect(covered.has(table), table).toBe(true);
  });

  it('no client write policies on authoritative tables (ADR 0010)', () => {
    expect(sql).not.toMatch(
      /create policy [a-z_]+ on public\.[a-z_]+\s+for (insert|update|delete|all)/,
    );
  });
});
