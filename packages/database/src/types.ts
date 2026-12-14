/**
 * Database types in the shape `supabase gen types typescript` produces.
 * Maintained by hand until the Supabase CLI runs in CI (ADR 0003); `schema.test.ts`
 * checks the table and column names against the migrations.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          display_name: string | null;
          locale: 'de' | 'en';
          birth_year: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      privacy_preferences: {
        Row: {
          id: string;
          user_id: string;
          purpose: string;
          granted: boolean;
          version: number;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          user_id: string | null;
          action: string;
          target_type: string | null;
          target_id: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      command_requests: {
        Row: {
          user_id: string;
          idempotency_key: string;
          command: string;
          request_hash: string;
          response: Json;
          created_at: string;
          expires_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      app_update_profile: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_patch: Json;
        };
        Returns: Json;
      };
      app_record_audit: {
        Args: {
          p_user_id: string;
          p_action: string;
          p_target_type: string | null;
          p_target_id: string | null;
          p_metadata: Json;
        };
        Returns: undefined;
      };
      app_purge_expired_command_requests: { Args: Record<string, never>; Returns: number };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
}

export type TableName = keyof Database['public']['Tables'];
export type Row<T extends TableName> = Database['public']['Tables'][T]['Row'];

/** SQLSTATE codes raised by our command functions. */
export const DB_ERROR = {
  idempotencyConflict: 'P0409',
  notFound: 'P0404',
  checkViolation: '23514',
  insufficientPrivilege: '42501',
} as const;
