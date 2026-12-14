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
      pet_species: {
        Row: {
          id: string;
          name_de: string;
          name_en: string;
          asset_version: number;
          enabled: boolean;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pets: {
        Row: {
          id: string;
          user_id: string;
          species_id: string;
          name: string;
          stage: 'egg' | 'baby';
          xp: number;
          level: number;
          state_version: number;
          rules_version: number;
          hatched_at: string | null;
          last_interaction_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pet_states: {
        Row: {
          pet_id: string;
          user_id: string;
          state_version: number;
          rules_version: number;
          state: Json;
          simulated_until: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pet_activities: {
        Row: {
          id: string;
          pet_id: string;
          user_id: string;
          kind: string;
          source: 'simulated' | 'user' | 'agent_action';
          started_at: string;
          ended_at: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pet_experience: {
        Row: {
          id: string;
          pet_id: string;
          user_id: string;
          amount: number;
          reason: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      events: {
        Row: {
          id: string;
          type: string;
          schema_version: number;
          occurred_at: string;
          user_id: string;
          pet_id: string | null;
          device_id: string | null;
          runtime_id: string | null;
          source: 'server' | 'worker' | 'runner' | 'client';
          payload: Json;
          correlation_id: string;
          idempotency_key: string | null;
          sensitivity: 'low' | 'medium' | 'high';
          state_version: number | null;
          processed_at: string | null;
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
      app_purge_old_events: { Args: Record<string, never>; Returns: number };
      app_lookup_command: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_command: string;
        };
        Returns: Json;
      };
      app_commit_pet_command: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_command: string;
          p_pet_id: string;
          p_expected_version: number | null;
          p_create: Json | null;
          p_pet_patch: Json;
          p_state: Json;
          p_activities: Json;
          p_xp: Json;
          p_events: Json;
        };
        Returns: Json;
      };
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
  staleVersion: 'P0410',
  uniqueViolation: '23505',
  checkViolation: '23514',
  insufficientPrivilege: '42501',
} as const;
