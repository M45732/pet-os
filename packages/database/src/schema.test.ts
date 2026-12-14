import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { USER_DATA_TABLES } from './index';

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

// Expected columns mirror src/types.ts; update both together.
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
    ]);
    for (const table of Object.keys(expected)) expect(covered.has(table), table).toBe(true);
  });

  it('no client write policies on authoritative tables (ADR 0010)', () => {
    expect(sql).not.toMatch(
      /create policy [a-z_]+ on public\.[a-z_]+\s+for (insert|update|delete|all)/,
    );
  });
});
