import { newestCommands, type PcCommandRow } from '@pet-agent/core';
import { DB_ERROR, type Json } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@pet-agent/database';
import type { RpcClient } from './device-db';
import type { PcAdminDb, PcFailureReason, PcReadDb } from './pc-types';

const REASONS: Record<string, PcFailureReason> = {
  [DB_ERROR.idempotencyConflict]: 'conflict',
  [DB_ERROR.notFound]: 'not_found',
  [DB_ERROR.deviceUnauthorised]: 'own_session',
  [DB_ERROR.otherSession]: 'other_browser',
  [DB_ERROR.insufficientPrivilege]: 'off',
  [DB_ERROR.staleVersion]: 'closed',
  [DB_ERROR.uniqueViolation]: 'busy',
  P0503: 'paused',
};

/** PC commands through the SQL functions of ADR 0031 (service role). */
export function createPcAdminDb(db: RpcClient): PcAdminDb {
  const fail = (what: string, code: string) => {
    const reason = REASONS[code] ?? 'error';
    if (reason === 'error') console.error(`${what} failed`, code);
    return { ok: false as const, reason };
  };
  return {
    async create(userId, key, requestHash, command, sessionId) {
      const { data, error } = await db.rpc('app_pc_command_create', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: requestHash,
        p_command_id: command.id,
        p_device_id: command.deviceId,
        p_text: command.text,
        p_plan: command.plan as unknown as Json,
        p_session_id: sessionId,
        p_conversation_id: command.conversationId,
      });
      if (error) return fail('app_pc_command_create', error.code);
      return { ok: true, value: (data as unknown as { command: PcCommandRow }).command };
    },
    async answer(userId, commandId, questionId, approve, sessionId) {
      const { data, error } = await db.rpc('app_pc_command_answer', {
        p_user_id: userId,
        p_command_id: commandId,
        p_question_id: questionId,
        p_approve: approve,
        p_session_id: sessionId,
      });
      if (error) return fail('app_pc_command_answer', error.code);
      return { ok: true, value: data as unknown as PcCommandRow };
    },
    async cancel(userId, commandId) {
      const { data, error } = await db.rpc('app_pc_command_cancel', {
        p_user_id: userId,
        p_command_id: commandId,
      });
      if (error) return fail('app_pc_command_cancel', error.code);
      return { ok: true, value: data as unknown as PcCommandRow };
    },
    async claim(userId, deviceId, tokenHash) {
      const { data, error } = await db.rpc('app_pc_command_claim', {
        p_user_id: userId,
        p_device_id: deviceId,
        p_token_hash: tokenHash,
      });
      if (error) return fail('app_pc_command_claim', error.code);
      return { ok: true, value: data as unknown as PcCommandRow | null };
    },
    async report(userId, deviceId, tokenHash, commandId, report) {
      const { data, error } = await db.rpc('app_pc_command_report', {
        p_user_id: userId,
        p_device_id: deviceId,
        p_token_hash: tokenHash,
        p_command_id: commandId,
        p_status: report.status,
        p_steps: report.steps as unknown as Json,
        p_question_id: report.question?.id ?? null,
        p_question: report.question?.text ?? null,
        p_message: report.message,
        p_failure: report.failure,
      });
      if (error) return fail('app_pc_command_report', error.code);
      return { ok: true, value: data as unknown as { stop: boolean; answer: boolean | null } };
    },
  };
}

const LIST_LIMIT = 20;

/** Reads under RLS (own rows only). */
export function createPcReadDb(client: SupabaseClient<Database>): PcReadDb {
  return {
    async list() {
      const newest = () =>
        client.from('pc_commands').select('*').order('created_at', { ascending: false });
      // Active ones separately (at most one per PC): commands to other PCs must
      // not push a running one, its question and Stop out of the list.
      const [active, recent] = await Promise.all([
        newest().in('status', ['pending', 'running']),
        newest().limit(LIST_LIMIT),
      ]);
      const error = active.error ?? recent.error;
      if (error) throw new Error(`pc commands read failed: ${error.code}`);
      return newestCommands(active.data ?? [], recent.data ?? []);
    },
    async exportAll() {
      const rows: Record<string, unknown>[] = [];
      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await client
          .from('pc_commands')
          .select('*')
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, from + pageSize - 1);
        if (error) throw new Error(`pc commands export failed: ${error.code}`);
        rows.push(...data);
        if (data.length < pageSize) return rows;
      }
    },
  };
}
