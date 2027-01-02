import type { Database, Json } from '@pet-agent/database';
import { PC_TASK_TOOL } from '@pet-agent/protocol';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiAdminDb } from './ai-handlers';
import type {
  AiReadDb,
  ApprovalRow,
  ChatRow,
  ConnectionRow,
  MemoryRow,
  PersonalityRow,
  SettingsRow,
} from './ai-types';

export type AiRpcClient = Pick<SupabaseClient<Database>, 'rpc'>;

function reason<R extends string>(code: string, map: Record<string, R>, fn: string): R | 'error' {
  const r = map[code];
  if (r) return r;
  console.error(`${fn} failed`, code);
  return 'error';
}

const COMMON = { P0409: 'conflict', P0404: 'not_found' } as const;

/** Phase 5 commands through the SQL functions (service role). */
export function createAiAdminDb(db: AiRpcClient): AiAdminDb {
  return {
    async chatSend(userId, key, hash, petId, text, locale, reply, place) {
      const { data, error } = await db.rpc('app_chat_send', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_pet_id: petId,
        p_text: text,
        p_locale: locale,
        p_reply: reply as Json,
        p_conversation_id: place.conversationId,
        p_replaces: place.replaces,
      });
      if (error) {
        return {
          ok: false,
          reason: reason(error.code, { ...COMMON, P0503: 'paused' } as const, 'app_chat_send'),
        };
      }
      const r = data as unknown as {
        message: ChatRow;
        reply: ChatRow | null;
        taskId: string | null;
        replayed: boolean;
      };
      return {
        ok: true,
        message: r.message,
        reply: r.reply,
        taskId: r.taskId,
        replayed: r.replayed,
      };
    },
    async chatRegenerate(userId, key, hash, messageId, locale) {
      const { data, error } = await db.rpc('app_chat_regenerate', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_message_id: messageId,
        p_locale: locale,
      });
      if (error) {
        return {
          ok: false,
          reason: reason(
            error.code,
            { ...COMMON, P0410: 'stale', P0503: 'paused' } as const,
            'app_chat_regenerate',
          ),
        };
      }
      return { ok: true, taskId: (data as unknown as { taskId: string }).taskId };
    },
    async chatOpen(userId, petId, conversationId) {
      const { error } = await db.rpc('app_chat_open', {
        p_user_id: userId,
        p_pet_id: petId,
        p_conversation_id: conversationId,
      });
      if (!error) return { ok: true };
      return {
        ok: false,
        reason: reason(error.code, { P0404: 'not_found' } as const, 'app_chat_open'),
      };
    },
    async chatDelete(userId, conversationId) {
      const { error } = await db.rpc('app_chat_delete', {
        p_user_id: userId,
        p_conversation_id: conversationId,
      });
      if (!error) return { ok: true };
      return {
        ok: false,
        reason: reason(error.code, { P0404: 'not_found' } as const, 'app_chat_delete'),
      };
    },
    async updateSettings(userId, patch) {
      const { data, error } = await db.rpc('app_update_ai_settings', {
        p_user_id: userId,
        p_patch: patch as Json,
      });
      if (error) {
        return {
          ok: false,
          reason: reason(
            error.code,
            { '22023': 'invalid', '23514': 'invalid' } as const,
            'app_update_ai_settings',
          ),
        };
      }
      return { ok: true, settings: data as unknown as SettingsRow };
    },
    async memoryCreate(userId, key, hash, memory) {
      const { data, error } = await db.rpc('app_memory_create', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_memory: memory as Json,
      });
      if (error)
        return {
          ok: false,
          reason: reason(error.code, { ...COMMON, P0429: 'limit' } as const, 'app_memory_create'),
        };
      const r = data as unknown as { memory: MemoryRow; replayed: boolean };
      return { ok: true, memory: r.memory, replayed: r.replayed };
    },
    async memoryUpdate(userId, id, content, sensitivity) {
      const { data, error } = await db.rpc('app_memory_update', {
        p_user_id: userId,
        p_memory_id: id,
        p_content: content,
        p_sensitivity: sensitivity,
      });
      if (error)
        return {
          ok: false,
          reason: reason(error.code, { P0404: 'not_found' } as const, 'app_memory_update'),
        };
      return { ok: true, memory: (data as unknown as { memory: MemoryRow }).memory };
    },
    async memoryDelete(userId, id) {
      const { error } = await db.rpc('app_memory_delete', { p_user_id: userId, p_memory_id: id });
      if (error)
        return {
          ok: false,
          reason: reason(error.code, { P0404: 'not_found' } as const, 'app_memory_delete'),
        };
      return { ok: true };
    },
    async personalityEnsure(userId, petId, traits) {
      const { data, error } = await db.rpc('app_personality_ensure', {
        p_user_id: userId,
        p_pet_id: petId,
        p_traits: traits as unknown as Json,
      });
      if (error) throw new Error(`app_personality_ensure failed: ${error.code}`);
      return data as unknown as PersonalityRow;
    },
    async personalityCommit(userId, petId, expectedVersion, traits, changes) {
      const { data, error } = await db.rpc('app_personality_commit', {
        p_user_id: userId,
        p_pet_id: petId,
        p_expected_version: expectedVersion,
        p_traits: traits as unknown as Json,
        p_changes: changes as unknown as Json,
      });
      if (error) {
        return {
          ok: false,
          reason: reason(
            error.code,
            { P0410: 'stale', P0404: 'not_found' } as const,
            'app_personality_commit',
          ),
        };
      }
      return { ok: true, row: data as unknown as PersonalityRow };
    },
    async providerConnect(userId, key, hash, connection, credential) {
      const { data, error } = await db.rpc('app_provider_connect', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_connection: connection as Json,
        p_credential: {
          key_id: credential.keyId,
          wrapped_key: credential.wrappedKey,
          nonce: credential.nonce,
          ciphertext: credential.ciphertext,
        },
      });
      if (error) {
        return {
          ok: false,
          reason: reason(
            error.code,
            { P0409: 'conflict', P0429: 'limit' } as const,
            'app_provider_connect',
          ),
        };
      }
      const r = data as unknown as { connection: ConnectionRow; replayed: boolean };
      return { ok: true, connection: r.connection, replayed: r.replayed };
    },
    async providerRevoke(userId, id) {
      const { error } = await db.rpc('app_provider_revoke', {
        p_user_id: userId,
        p_connection_id: id,
      });
      if (error)
        return {
          ok: false,
          reason: reason(error.code, { P0404: 'not_found' } as const, 'app_provider_revoke'),
        };
      return { ok: true };
    },
    async decideApproval(userId, key, hash, id, decision) {
      const { data, error } = await db.rpc('app_decide_approval', {
        p_user_id: userId,
        p_idempotency_key: key,
        p_request_hash: hash,
        p_approval_id: id,
        p_decision: decision,
      });
      if (error) {
        return {
          ok: false,
          reason: reason(error.code, { ...COMMON, P0410: 'stale' } as const, 'app_decide_approval'),
        };
      }
      const r = data as unknown as { approval: ApprovalRow; replayed: boolean };
      return { ok: true, approval: r.approval, replayed: r.replayed };
    },
    async cancelTask(userId, id) {
      const { error } = await db.rpc('app_cancel_task', { p_user_id: userId, p_task_id: id });
      if (error) {
        return {
          ok: false,
          reason: reason(
            error.code,
            { P0404: 'not_found', P0410: 'stale' } as const,
            'app_cancel_task',
          ),
        };
      }
      return { ok: true };
    },
  };
}

type ReadClient = Pick<SupabaseClient<Database>, 'from'>;
type ExportTable =
  | 'chat_conversations'
  | 'chat_messages'
  | 'pet_memories'
  | 'memory_history'
  | 'pet_personalities'
  | 'personality_changes'
  | 'agent_runs'
  | 'agent_approvals';

/** Reads every row of a table the user may see, 1000 at a time. */
async function readAllRows(
  client: ReadClient,
  table: ExportTable | 'agent_tasks' | 'provider_connections' | 'runtimes',
  columns = '*',
  orderBy = 'created_at',
) {
  // Primary key as tie-breaker: rows with the same timestamp keep one order across pages.
  const key = table === 'pet_personalities' ? 'pet_id' : 'id';
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    let query = client
      .from(table)
      .select(columns)
      .order(orderBy as never);
    if (orderBy !== key) query = query.order(key as never);
    const { data, error } = await query.range(from, from + 999);
    if (error) throw new Error(`${table} export failed: ${error.code}`);
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

function must<T>(res: { data: T | null; error: { code: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what} read failed: ${res.error.code}`);
  return res.data as T;
}

/** RLS reads as the signed-in user (PostgREST). */
export function createAiReadDb(client: ReadClient, userId: string): AiReadDb {
  return {
    async getPet() {
      const res = await client
        .from('pets')
        .select('id, name, stage')
        .eq('user_id', userId)
        .order('created_at')
        .limit(1)
        .maybeSingle();
      return must(res, 'pet');
    },
    async getSettings() {
      return must(
        await client.from('ai_settings').select('*').eq('user_id', userId).maybeSingle(),
        'settings',
      );
    },
    async listConversations(petId, limit) {
      return must(
        await client
          .from('chat_conversations')
          .select('*')
          .eq('pet_id', petId)
          .order('opened_at', { ascending: false })
          .order('id')
          .limit(limit),
        'conversations',
      );
    },
    async listChat(conversationId, limit) {
      return must(
        await client
          .from('chat_messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(limit),
        'chat',
      );
    },
    async listOpenChatTasks(petId) {
      const res = await client
        .from('agent_tasks')
        .select('id')
        .eq('pet_id', petId)
        .eq('type', 'chat.reply')
        .in('state', ['pending', 'running'])
        .limit(200);
      const ids = must(res, 'tasks').map((t) => t.id);
      const conversationOf = new Map<string, string>();
      // In parts: the ids travel in the address of the request.
      for (let i = 0; i < ids.length; i += 50) {
        const messages = await client
          .from('chat_messages')
          .select('task_id, conversation_id')
          .eq('role', 'user')
          .in('task_id', ids.slice(i, i + 50));
        for (const m of must(messages, 'messages of tasks')) {
          if (m.task_id) conversationOf.set(m.task_id, m.conversation_id);
        }
      }
      return ids.map((id) => ({ id, conversationId: conversationOf.get(id) ?? null }));
    },
    async listPcTasks() {
      const res = await client
        .from('agent_runs')
        .select('task_id')
        // As a string, because `tools` is jsonb and not a Postgres array.
        .contains('tools', JSON.stringify([PC_TASK_TOOL]))
        .order('started_at', { ascending: false })
        .limit(20);
      return must(res, 'runs').flatMap((r) => r.task_id ?? []);
    },
    async listMemories() {
      // The whole supported collection (capped at 2,000), in pages within the
      // PostgREST row cap of 1,000.
      const rows = [];
      for (let from = 0; from < 2000; from += 1000) {
        const page = must(
          await client
            .from('pet_memories')
            .select('*')
            .order('updated_at', { ascending: false })
            .order('id')
            .range(from, from + 999),
          'memories',
        );
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return rows;
    },
    async getMemory(id) {
      return must(
        await client.from('pet_memories').select('*').eq('id', id).maybeSingle(),
        'memory',
      );
    },
    async getPersonality(petId) {
      const row = must(
        await client.from('pet_personalities').select('*').eq('pet_id', petId).maybeSingle(),
        'personality',
      );
      if (!row) return null;
      const changes = must(
        await client
          .from('personality_changes')
          .select('*')
          .eq('pet_id', petId)
          .order('created_at', { ascending: false })
          .limit(30),
        'personality changes',
      );
      return { row, changes };
    },
    async listConnections() {
      return must(
        await client
          .from('provider_connections')
          .select(
            'id, provider, auth_type, label, key_hint, consents, status, created_at, last_used_at',
          )
          .order('created_at', { ascending: false }),
        'connections',
      ) as ConnectionRow[];
    },
    async listRunsSince(iso) {
      return must(
        await client
          .from('agent_runs')
          .select('*')
          .gte('started_at', iso)
          .order('started_at', { ascending: false })
          .limit(1000),
        'runs',
      );
    },
    async listTasks(limit) {
      return must(
        await client
          .from('agent_tasks')
          .select('id, pet_id, type, state, attempt, max_attempts, error, created_at, updated_at')
          .order('created_at', { ascending: false })
          .limit(limit),
        'tasks',
      );
    },
    async listApprovals(limit) {
      // Open requests first and never cut off by newer decided ones; then recent history.
      const [pending, decided] = await Promise.all([
        client
          .from('agent_approvals')
          .select('*')
          .eq('state', 'pending')
          .order('created_at', { ascending: false })
          .limit(200),
        client
          .from('agent_approvals')
          .select('*')
          .neq('state', 'pending')
          .order('created_at', { ascending: false })
          .limit(limit),
      ]);
      return [...must(pending, 'approvals'), ...must(decided, 'approvals')];
    },
    async exportAll() {
      const [
        settings,
        conversations,
        chatMessages,
        memories,
        memoryHistory,
        personalities,
        personalityChanges,
        tasks,
        runs,
        approvals,
        providerConnections,
        runtimes,
      ] = await Promise.all([
        client.from('ai_settings').select('*').eq('user_id', userId).maybeSingle(),
        readAllRows(client, 'chat_conversations'),
        readAllRows(client, 'chat_messages'),
        readAllRows(client, 'pet_memories'),
        readAllRows(client, 'memory_history'),
        readAllRows(client, 'pet_personalities', '*', 'pet_id'),
        readAllRows(client, 'personality_changes'),
        readAllRows(
          client,
          'agent_tasks',
          'id, pet_id, type, state, attempt, max_attempts, error, executor, runtime_id, handed_off_at, created_at, updated_at',
        ),
        readAllRows(client, 'agent_runs', '*', 'started_at'),
        readAllRows(client, 'agent_approvals'),
        readAllRows(
          client,
          'provider_connections',
          'id, provider, auth_type, label, key_hint, consents, status, created_at, last_used_at',
        ),
        readAllRows(
          client,
          'runtimes',
          'id, name, runtime_mode, public_key, status, client_version, providers, paused, last_seen_at, created_at, revoked_at',
        ),
      ]);
      return {
        settings: must(settings, 'settings') as Record<string, unknown> | null,
        conversations,
        chatMessages,
        memories,
        memoryHistory,
        personalities,
        personalityChanges,
        tasks,
        runs,
        approvals,
        providerConnections,
        runtimes,
      };
    },
  };
}
