import type { ExportAiRows } from '@pet-agent/core';
import type { Row } from '@pet-agent/database';

/** Row shapes and the RLS read interface of the phase 5 API. */

export type ChatRow = Row<'chat_messages'>;
export type ConversationRow = Row<'chat_conversations'>;
export type MemoryRow = Row<'pet_memories'>;
export type SettingsRow = Row<'ai_settings'>;
export type ConnectionRow = Omit<Row<'provider_connections'>, 'user_id'>;
export type RunRow = Row<'agent_runs'>;
export type TaskRow = Pick<
  Row<'agent_tasks'>,
  | 'id'
  | 'pet_id'
  | 'type'
  | 'state'
  | 'attempt'
  | 'max_attempts'
  | 'error'
  | 'created_at'
  | 'updated_at'
>;
export type ApprovalRow = Row<'agent_approvals'>;
export type PersonalityRow = Row<'pet_personalities'>;
export type ChangeRow = Row<'personality_changes'>;

/** RLS reads as the signed-in user. */
export interface AiReadDb {
  getPet(): Promise<{ id: string; name: string; stage: string } | null>;
  getSettings(): Promise<SettingsRow | null>;
  /** The one opened last comes first: that is the active one (ADR 0038). */
  listConversations(petId: string, limit: number): Promise<ConversationRow[]>;
  /** Newest first. */
  listChat(conversationId: string, limit: number): Promise<ChatRow[]>;
  /** Reply tasks that are not finished, with the conversation of their message. */
  listOpenChatTasks(petId: string): Promise<{ id: string; conversationId: string | null }[]>;
  /** Newest tasks whose message the pet handed over to the PC (ADR 0036). */
  listPcTasks(): Promise<string[]>;
  listMemories(): Promise<MemoryRow[]>;
  getMemory(id: string): Promise<MemoryRow | null>;
  getPersonality(petId: string): Promise<{ row: PersonalityRow; changes: ChangeRow[] } | null>;
  listConnections(): Promise<ConnectionRow[]>;
  listRunsSince(iso: string): Promise<RunRow[]>;
  listTasks(limit: number): Promise<TaskRow[]>;
  /** All open approvals (up to 200), then the `limit` most recent decided ones. */
  listApprovals(limit: number): Promise<ApprovalRow[]>;
  /** Everything of phase 5 for the data export (paged, complete). */
  exportAll(): Promise<ExportAiRows>;
}
