import { DB_ERROR, type Json } from '@pet-agent/database';
import type { RpcClient } from './device-db';
import type {
  ClaimedRunnerTask,
  RunnerAdminDb,
  RunnerTaskInfo,
  RuntimeAuthRow,
} from './runner-handlers';

/** Runner writes through the phase 5b SQL functions (service role). */
export function createRunnerDb(db: RpcClient): RunnerAdminDb {
  const authReason = (code: string) => {
    if (code === DB_ERROR.deviceUnauthorised) return 'unauthorised' as const;
    if (code === DB_ERROR.replayed) return 'replayed' as const;
    console.error('runner function failed', code);
    return 'error' as const;
  };
  return {
    async createPairingCode(userId, codeHash, expiresAt) {
      const { error } = await db.rpc('app_create_pairing_code', {
        p_user_id: userId,
        p_code_hash: codeHash,
        p_expires_at: expiresAt,
      });
      if (!error) return { ok: true };
      if (error.code === 'P0429') return { ok: false, reason: 'limit' };
      console.error('app_create_pairing_code failed', error.code);
      return { ok: false, reason: 'error' };
    },
    async pair(a) {
      const { error } = await db.rpc('app_runner_pair', {
        p_code_hash: a.codeHash,
        p_runtime_id: a.runtimeId,
        p_public_key: a.publicKey,
        p_name: a.name,
        p_runtime_mode: a.runtimeMode,
        p_client_version: a.clientVersion,
      });
      if (!error) return { ok: true };
      if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'invalid_code' };
      if (error.code === 'P0429') return { ok: false, reason: 'limit' };
      if (error.code === DB_ERROR.uniqueViolation) return { ok: false, reason: 'key_in_use' };
      console.error('app_runner_pair failed', error.code);
      return { ok: false, reason: 'error' };
    },
    async lookup(runtimeId) {
      const { data, error } = await db.rpc('app_runner_lookup', { p_runtime_id: runtimeId });
      if (error) {
        console.error('app_runner_lookup failed', error.code);
        return null;
      }
      return (data as unknown as RuntimeAuthRow | null) ?? null;
    },
    async heartbeat(runtimeId, seq, beat, leaseSeconds) {
      const { data, error } = await db.rpc('app_runner_heartbeat', {
        p_runtime_id: runtimeId,
        p_seq: seq,
        p_client_version: beat.clientVersion,
        p_providers: beat.providers as Json,
        p_paused: beat.paused,
        p_active_task_ids: beat.activeTaskIds,
        p_lease_seconds: leaseSeconds,
      });
      if (error) return { ok: false, reason: authReason(error.code) };
      const r = data as unknown as { killed: boolean; renewed: string[] };
      return { ok: true, killed: r.killed, renewed: r.renewed };
    },
    async claim(runtimeId, seq, leaseSeconds) {
      const { data, error } = await db.rpc('app_runner_claim', {
        p_runtime_id: runtimeId,
        p_seq: seq,
        p_lease_seconds: leaseSeconds,
      });
      if (error) return { ok: false, reason: authReason(error.code) };
      const r = data as unknown as { killed: boolean; task: ClaimedRunnerTask | null };
      return { ok: true, killed: r.killed, task: r.task };
    },
    async release(runtimeId, taskId) {
      const { data, error } = await db.rpc('app_runner_release', {
        p_runtime_id: runtimeId,
        p_task_id: taskId,
      });
      return !error && data === true;
    },
    async task(runtimeId, seq, taskId, nonce) {
      const { data, error } = await db.rpc('app_runner_task', {
        p_runtime_id: runtimeId,
        p_seq: seq,
        p_task_id: taskId,
        p_nonce: nonce,
      });
      if (error) {
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        if (error.code === DB_ERROR.staleVersion) return { ok: false, reason: 'lease_lost' };
        return { ok: false, reason: authReason(error.code) };
      }
      return { ok: true, task: data as unknown as RunnerTaskInfo };
    },
    async complete(taskId, worker, c) {
      const { error } = await db.rpc('app_complete_task', {
        p_task_id: taskId,
        p_worker: worker,
        p_result: c.result as Json,
        p_reply: c.reply as Json,
        p_memories: [],
        p_memory_proposals: c.proposals as Json,
        p_run: c.run as unknown as Json,
      });
      if (error) {
        if (error.code !== DB_ERROR.staleVersion) {
          console.error('app_complete_task (runner) failed', error.code);
        }
        return false;
      }
      return true;
    },
    async fail(taskId, worker, message, run) {
      const { error } = await db.rpc('app_fail_task', {
        p_task_id: taskId,
        p_worker: worker,
        p_error: message,
        p_retryable: true,
        p_run: run as unknown as Json,
      });
      if (error) {
        if (error.code !== DB_ERROR.staleVersion) {
          console.error('app_fail_task (runner) failed', error.code);
        }
        return false;
      }
      return true;
    },
    async revoke(userId, runtimeId) {
      const { error } = await db.rpc('app_revoke_runtime', {
        p_user_id: userId,
        p_runtime_id: runtimeId,
      });
      if (!error) return 'ok';
      if (error.code === DB_ERROR.notFound) return 'not_found';
      console.error('app_revoke_runtime failed', error.code);
      return 'error';
    },
  };
}
