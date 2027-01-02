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
      pc_commands: {
        Row: {
          id: string;
          user_id: string;
          device_id: string;
          session_id: string;
          text: string;
          plan: Json;
          status: string;
          cancel_requested: boolean;
          steps: Json;
          message: string | null;
          failure: string | null;
          question_id: string | null;
          question: string | null;
          question_expires_at: string | null;
          answer: boolean | null;
          created_at: string;
          expires_at: string;
          claimed_at: string | null;
          last_report_at: string | null;
          finished_at: string | null;
          conversation_id: string | null;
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
          stage: 'egg' | 'baby' | 'child' | 'adult';
          form: 'bright' | 'wild' | null;
          appearance: Json;
          adventures_started: number;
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
          /** Phase 10: the friend of a play date (cleared after 2 days). */
          partner_id: string | null;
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
      devices: {
        Row: {
          id: string;
          user_id: string;
          platform: 'web' | 'windows' | 'macos' | 'linux' | 'ios' | 'android' | 'embedded';
          name: string;
          client_version: string;
          protocol_version: number;
          status: 'active' | 'disabled';
          priority: number;
          /** Not readable by clients (column grant). */
          token_hash: string;
          /** Not readable by clients (column grant). */
          auth_session_id: string | null;
          /** Not readable by clients (column grant). */
          last_seq: number;
          foreground: boolean;
          last_seen_at: string | null;
          last_activity_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      device_capabilities: {
        Row: { device_id: string; user_id: string; capability: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      device_permissions: {
        Row: {
          device_id: string;
          user_id: string;
          permission: string;
          granted: boolean;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      presence_sessions: {
        Row: {
          pet_id: string;
          user_id: string;
          primary_device_id: string | null;
          manual_device_id: string | null;
          reason: string;
          since: string | null;
          version: number;
          last_transition: Json | null;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      ai_settings: {
        Row: {
          user_id: string;
          proactive_enabled: boolean;
          proactive_max_per_day: number;
          quiet_start: string;
          quiet_end: string;
          timezone: string;
          provider_mode: 'managed' | 'byok' | 'runner' | 'desktop';
          byok_connection_id: string | null;
          daily_limit_micro_usd: number;
          monthly_limit_micro_usd: number;
          kill_agent: boolean;
          kill_autonomous: boolean;
          kill_sensors: boolean;
          kill_runner: boolean;
          ai_consents: Json;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      system_kill_switches: {
        Row: {
          scope: string;
          enabled: boolean;
          reason: string | null;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      system_disabled_providers: {
        Row: {
          provider: string;
          reason: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      provider_connections: {
        Row: {
          id: string;
          user_id: string;
          provider: string;
          auth_type: string;
          label: string;
          key_hint: string;
          consents: Json;
          status: 'active' | 'revoked';
          created_at: string;
          last_used_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      provider_credentials: {
        Row: {
          connection_id: string;
          user_id: string;
          key_id: string;
          wrapped_key: string;
          nonce: string;
          ciphertext: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pet_personalities: {
        Row: {
          pet_id: string;
          user_id: string;
          traits: Json;
          baseline: Json;
          version: number;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      personality_changes: {
        Row: {
          id: string;
          pet_id: string;
          user_id: string;
          trait: string;
          delta: number;
          cause: string;
          source: 'user' | 'experience' | 'reset' | 'system';
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pet_memories: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          kind: string;
          content: string;
          source: 'user' | 'model' | 'system';
          relevance: number;
          trust: number;
          sensitivity: 'normal' | 'sensitive';
          origin_task_id: string | null;
          expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      memory_history: {
        Row: {
          id: string;
          memory_id: string;
          user_id: string;
          action: 'created' | 'updated' | 'deleted' | 'expired';
          actor: 'user' | 'model' | 'system';
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      chat_conversations: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          title: string | null;
          created_at: string;
          opened_at: string;
          last_message_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      chat_messages: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          role: 'user' | 'pet';
          kind: 'chat' | 'crisis' | 'disclosure' | 'proactive' | 'notice' | 'reminder' | 'briefing';
          content: string;
          ai_generated: boolean;
          task_id: string | null;
          created_at: string;
          conversation_id: string;
          suggestion: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      agent_tasks: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          type: string;
          state: string;
          payload: Json;
          result: Json | null;
          attempt: number;
          max_attempts: number;
          run_after: string;
          lease_owner: string | null;
          lease_expires_at: string | null;
          dedupe_key: string | null;
          error: string | null;
          created_at: string;
          updated_at: string;
          // phase 5b (alter table): hidden from clients by column grants
          executor: 'worker' | 'runner';
          runner_request: Json | null;
          runner_nonce: string | null;
          runtime_id: string | null;
          handed_off_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      runtimes: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          runtime_mode: 'personal_local' | 'personal_remote' | 'self_hosted';
          public_key: string;
          status: 'active' | 'revoked';
          client_version: string | null;
          providers: Json;
          paused: boolean;
          last_seq: number;
          last_seen_at: string | null;
          created_at: string;
          revoked_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      runtime_pairing_codes: {
        Row: {
          code_hash: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
          runtime_id: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      agent_runs: {
        Row: {
          id: string;
          task_id: string | null;
          user_id: string;
          task_type: string;
          provider: string;
          model: string;
          runtime_mode: string;
          auth_type: string;
          input_tokens: number;
          output_tokens: number;
          cost_micro_usd: number;
          tools: Json;
          outcome: 'ok' | 'error' | 'blocked';
          error: string | null;
          started_at: string;
          finished_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      agent_approvals: {
        Row: {
          id: string;
          task_id: string;
          user_id: string;
          pet_id: string;
          action: string;
          summary: string;
          state: 'pending' | 'approved' | 'rejected' | 'expired';
          expires_at: string;
          decided_at: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      item_definitions: {
        Row: {
          id: string;
          kind: 'accessory' | 'decoration' | 'home';
          slot: 'head' | 'neck' | null;
          rarity: 'common' | 'uncommon' | 'rare';
          enabled: boolean;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      inventory_items: {
        Row: {
          id: string;
          pet_id: string;
          user_id: string;
          item_id: string;
          source: 'starter' | 'achievement' | 'adventure' | 'gift';
          slot: string | null;
          acquired_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      adventures: {
        Row: {
          id: string;
          pet_id: string;
          user_id: string;
          adventure_id: string;
          started_at: string;
          ends_at: string;
          outcome: Json;
          claimed_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      achievements: {
        Row: {
          pet_id: string;
          user_id: string;
          achievement_id: string;
          unlocked_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      billing_config: {
        Row: { id: boolean; enforce: boolean; updated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      entitlements: {
        Row: {
          id: string;
          user_id: string;
          source: 'stripe' | 'revenuecat' | 'grant';
          external_id: string;
          plan: 'companion' | 'agent_pro';
          status: 'active' | 'grace' | 'canceled' | 'expired';
          current_period_end: string | null;
          event_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      billing_customers: {
        Row: { user_id: string; stripe_customer_id: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      social_profiles: {
        Row: { user_id: string; friend_code: string; created_at: string; code_rotated_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      social_request_attempts: {
        Row: {
          id: string;
          user_id: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      social_restrictions: {
        Row: {
          user_id: string;
          name_hidden: boolean;
          suspended_until: string | null;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      friendships: {
        Row: {
          user_a: string;
          user_b: string;
          requested_by: string;
          status: 'pending' | 'accepted';
          created_at: string;
          accepted_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      user_blocks: {
        Row: { user_id: string; blocked_user_id: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      pet_visits: {
        Row: {
          id: string;
          visitor_id: string;
          host_id: string;
          kind: 'visit' | 'play';
          greeting: 'wave' | 'hug' | 'dance' | 'snack' | 'song';
          gift_item_id: string | null;
          xp: number;
          created_at: string;
          seen_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      moderation_reports: {
        Row: {
          id: string;
          reporter_id: string;
          reported_user_id: string | null;
          reason: 'inappropriate_name' | 'harassment' | 'spam' | 'other';
          note: string | null;
          snapshot: Json;
          /** Friends at report time; only these count toward automatic name hiding. */
          from_friend: boolean;
          status: 'open' | 'dismissed' | 'actioned';
          action: 'hide_name' | 'suspend' | 'clear' | null;
          created_at: string;
          resolved_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      device_pairing_codes: {
        Row: {
          code_hash: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
          device_id: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      billing_events: {
        Row: { source: 'stripe' | 'revenuecat'; event_id: string; received_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      installed_skills: {
        Row: {
          user_id: string;
          skill_id: string;
          version: string;
          installed: boolean;
          enabled: boolean;
          permissions: Json;
          installed_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      reminders: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          text: string;
          due_at: string;
          recurrence: 'none' | 'daily' | 'weekly';
          timezone: string;
          local_time: string;
          state: 'scheduled' | 'delivered' | 'cancelled';
          source: 'user' | 'agent';
          task_id: string | null;
          delivered_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      schedules: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          kind: 'daily_briefing';
          local_time: string;
          timezone: string;
          weekdays: number[];
          enabled: boolean;
          next_run_at: string | null;
          last_run_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      integrations: {
        Row: {
          id: string;
          user_id: string;
          provider: 'google_calendar' | 'microsoft_mail';
          status: 'active' | 'error' | 'revoked';
          scopes: string[];
          account_hint: string | null;
          error: string | null;
          last_used_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      integration_credentials: {
        Row: {
          integration_id: string;
          user_id: string;
          key_id: string;
          wrapped_key: string;
          nonce: string;
          ciphertext: string;
          access_expires_at: string | null;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      oauth_states: {
        Row: {
          state_hash: string;
          user_id: string;
          provider: 'google_calendar' | 'microsoft_mail';
          code_verifier: string;
          return_to: string;
          expires_at: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: {
      /** Own adventures; outcome is null until ends_at (phase 8). */
      adventures_visible: {
        Row: {
          id: string;
          pet_id: string;
          user_id: string;
          adventure_id: string;
          started_at: string;
          ends_at: string;
          outcome: Json | null;
          claimed_at: string | null;
        };
        Relationships: [];
      };
      /** Own visits; seen_at only on received ones (phase 10). */
      pet_visits_visible: {
        Row: {
          id: string;
          visitor_id: string;
          host_id: string;
          kind: string;
          greeting: string;
          gift_item_id: string | null;
          xp: number;
          created_at: string;
          seen_at: string | null;
        };
        Relationships: [];
      };
    };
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
      presence_snapshot: { Args: { p_user_id: string }; Returns: Json };
      app_register_device: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_device: Json;
          p_token_hash: string;
          p_auth_session_id: string | null;
        };
        Returns: Json;
      };
      app_device_heartbeat: {
        Args: {
          p_user_id: string;
          p_device_id: string;
          p_token_hash: string;
          p_seq: number;
          p_foreground: boolean;
          p_user_active: boolean;
          p_client_version: string | null;
          p_auth_session_id?: string | null;
          p_capabilities?: Json | null;
          p_default_granted?: Json;
          p_active_ago_ms?: number | null;
        };
        Returns: Json;
      };
      app_commit_presence: {
        Args: {
          p_user_id: string;
          p_pet_id: string;
          p_expected_version: number;
          p_state: Json;
          p_idempotency_key: string | null;
          p_request_hash: string | null;
        };
        Returns: Json;
      };
      app_update_device: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_device_id: string;
          p_patch: Json;
          p_permissions: Json;
        };
        Returns: Json;
      };
      app_can_create_sign_in_code: {
        Args: { p_user_id: string; p_auth_session_id: string };
        Returns: boolean;
      };
      app_revoke_device: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_device_id: string;
        };
        Returns: Json;
      };
      app_chat_send: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_pet_id: string;
          p_text: string;
          p_locale: string;
          p_reply: Json | null;
          p_conversation_id: string | null;
          p_replaces: string | null;
        };
        Returns: Json;
      };
      app_chat_regenerate: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_message_id: string;
          p_locale: string;
        };
        Returns: Json;
      };
      app_chat_open: {
        Args: { p_user_id: string; p_pet_id: string; p_conversation_id: string };
        Returns: Json;
      };
      app_chat_delete: {
        Args: { p_user_id: string; p_conversation_id: string };
        Returns: Json;
      };
      app_claim_tasks: {
        Args: {
          p_worker: string;
          p_limit: number;
          p_lease_seconds: number;
        };
        Returns: Json;
      };
      app_renew_lease: {
        Args: {
          p_task_id: string;
          p_worker: string;
          p_lease_seconds: number;
        };
        Returns: boolean;
      };
      app_task_context: {
        Args: {
          p_task_id: string;
          p_worker: string;
        };
        Returns: Json;
      };
      app_complete_task: {
        Args: {
          p_task_id: string;
          p_worker: string;
          p_result: Json;
          p_reply: Json | null;
          p_memories: Json;
          p_memory_proposals: Json;
          p_run: Json | null;
        };
        Returns: Json;
      };
      app_fail_task: {
        Args: {
          p_task_id: string;
          p_worker: string;
          p_error: string;
          p_retryable: boolean;
          p_run: Json | null;
        };
        Returns: Json;
      };
      app_record_lost_run: {
        Args: {
          p_task_id: string;
          p_worker: string;
          p_run: Json;
        };
        Returns: undefined;
      };
      app_proactive_candidates: {
        Args: {
          p_limit: number;
          p_after?: string | null;
        };
        Returns: Json;
      };
      app_enqueue_task: {
        Args: {
          p_user_id: string;
          p_pet_id: string;
          p_type: string;
          p_payload: Json;
          p_dedupe_key: string | null;
        };
        Returns: string | null;
      };
      app_decide_approval: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_approval_id: string;
          p_decision: 'approve' | 'reject';
        };
        Returns: Json;
      };
      app_cancel_task: {
        Args: {
          p_user_id: string;
          p_task_id: string;
        };
        Returns: Json;
      };
      app_update_ai_settings: {
        Args: {
          p_user_id: string;
          p_patch: Json;
        };
        Returns: Json;
      };
      app_set_system_kill_switch: {
        Args: {
          p_scope: string;
          p_enabled: boolean;
          p_reason: string | null;
        };
        Returns: undefined;
      };
      app_memory_create: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_memory: Json;
        };
        Returns: Json;
      };
      app_memory_update: {
        Args: {
          p_user_id: string;
          p_memory_id: string;
          p_content: string;
          p_sensitivity: string;
        };
        Returns: Json;
      };
      app_memory_delete: {
        Args: {
          p_user_id: string;
          p_memory_id: string;
        };
        Returns: Json;
      };
      app_purge_expired_memories: {
        Args: Record<string, never>;
        Returns: number;
      };
      app_personality_ensure: {
        Args: {
          p_user_id: string;
          p_pet_id: string;
          p_traits: Json;
        };
        Returns: Json;
      };
      app_personality_commit: {
        Args: {
          p_user_id: string;
          p_pet_id: string;
          p_expected_version: number;
          p_traits: Json;
          p_changes: Json;
        };
        Returns: Json;
      };
      app_provider_connect: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_connection: Json;
          p_credential: Json;
        };
        Returns: Json;
      };
      app_provider_revoke: {
        Args: {
          p_user_id: string;
          p_connection_id: string;
        };
        Returns: Json;
      };
      app_create_pairing_code: {
        Args: { p_user_id: string; p_code_hash: string; p_expires_at: string };
        Returns: Json;
      };
      app_runner_pair: {
        Args: {
          p_code_hash: string;
          p_runtime_id: string;
          p_public_key: string;
          p_name: string;
          p_runtime_mode: string;
          p_client_version: string;
        };
        Returns: Json;
      };
      app_runner_lookup: { Args: { p_runtime_id: string }; Returns: Json };
      app_runner_heartbeat: {
        Args: {
          p_runtime_id: string;
          p_seq: number;
          p_client_version: string;
          p_providers: Json;
          p_paused: boolean;
          p_active_task_ids: string[];
          p_lease_seconds: number;
        };
        Returns: Json;
      };
      app_desktop_claim: {
        Args: { p_user_id: string; p_device_id: string; p_lease_seconds: number };
        Returns: Json;
      };
      app_runner_claim: {
        Args: { p_runtime_id: string; p_seq: number; p_lease_seconds: number };
        Returns: Json;
      };
      app_runner_release: {
        Args: { p_runtime_id: string; p_task_id: string };
        Returns: boolean;
      };
      app_runner_task: {
        Args: { p_runtime_id: string; p_seq: number; p_task_id: string; p_nonce: string };
        Returns: Json;
      };
      app_task_handoff: {
        Args: { p_task_id: string; p_worker: string; p_request: Json };
        Returns: Json;
      };
      app_expire_runner_tasks: { Args: Record<string, never>; Returns: number };
      app_revoke_runtime: { Args: { p_user_id: string; p_runtime_id: string }; Returns: Json };
      app_progress_command: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_command: 'item.equip' | 'adventure.start' | 'adventure.claim';
          p_pet_id: string;
          p_payload: Json;
        };
        Returns: Json;
      };
      app_unlock_achievements: {
        Args: { p_user_id: string; p_pet_id: string; p_unlocks: Json };
        Returns: Json;
      };
      app_progress_stats: {
        Args: { p_user_id: string; p_pet_id: string };
        Returns: Json;
      };
      app_billing_apply: {
        Args: {
          p_source: string;
          p_event_id: string;
          p_user_id: string;
          p_external_id: string;
          p_plan: string;
          p_status: string;
          p_period_end: string | null;
          p_event_at: string;
          p_customer_id: string | null;
        };
        Returns: string;
      };
      app_billing_state: { Args: { p_user_id: string }; Returns: Json };
      app_billing_clock: { Args: Record<string, never>; Returns: string };
      app_billing_set_customer: {
        Args: { p_user_id: string; p_customer_id: string };
        Returns: string;
      };
      app_purge_billing_events: { Args: Record<string, never>; Returns: number };
      app_ops_overview: { Args: Record<string, never>; Returns: Json };
      app_social_overview: { Args: { p_user_id: string }; Returns: Json };
      app_social_command: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_command: string;
          p_payload: Json;
        };
        Returns: Json;
      };
      app_moderation_queue: { Args: { p_limit?: number }; Returns: Json };
      app_moderation_resolve: {
        Args: { p_report_id: string; p_decision: string; p_days?: number | null };
        Returns: Json;
      };
      app_pc_command_create: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_command_id: string;
          p_device_id: string;
          p_text: string;
          p_plan: Json;
          p_session_id: string | null;
          p_conversation_id?: string | null;
        };
        Returns: Json;
      };
      app_pc_command_claim: {
        Args: {
          p_user_id: string;
          p_device_id: string;
          p_token_hash: string;
        };
        Returns: Json;
      };
      app_pc_command_report: {
        Args: {
          p_user_id: string;
          p_device_id: string;
          p_token_hash: string;
          p_command_id: string;
          p_status: string;
          p_steps: Json;
          p_question_id: string | null;
          p_question: string | null;
          p_message: string | null;
          p_failure: string | null;
        };
        Returns: Json;
      };
      app_pc_command_answer: {
        Args: {
          p_user_id: string;
          p_command_id: string;
          p_question_id: string;
          p_approve: boolean;
          p_session_id: string | null;
        };
        Returns: Json;
      };
      app_pc_command_cancel: {
        Args: {
          p_user_id: string;
          p_command_id: string;
        };
        Returns: Json;
      };
      app_purge_pc_commands: { Args: Record<string, never>; Returns: number };
      app_purge_social: { Args: Record<string, never>; Returns: Json };
      app_create_device_pairing_code: {
        Args: { p_user_id: string; p_code_hash: string; p_expires_at: string };
        Returns: Json;
      };
      app_device_pair: {
        Args: { p_code_hash: string; p_device: Json; p_token_hash: string };
        Returns: Json;
      };
      app_device_owner: { Args: { p_device_id: string; p_token_hash: string }; Returns: string };
      app_skill_update: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_skill: Json;
          p_patch: Json;
        };
        Returns: Json;
      };
      app_reminder_create: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_reminder: Json;
        };
        Returns: Json;
      };
      app_reminder_cancel: {
        Args: { p_user_id: string; p_reminder_id: string; p_actor: string };
        Returns: Json;
      };
      app_deliver_due_reminders: { Args: { p_limit: number }; Returns: number };
      app_schedule_upsert: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_schedule: Json;
        };
        Returns: Json;
      };
      app_fire_due_schedules: { Args: { p_limit: number }; Returns: number };
      app_oauth_state_create: {
        Args: {
          p_user_id: string;
          p_provider: string;
          p_state_hash: string;
          p_code_verifier: string;
          p_return_to: string | null;
        };
        Returns: undefined;
      };
      app_oauth_state_take: { Args: { p_user_id: string; p_state_hash: string }; Returns: Json };
      app_integration_save: {
        Args: { p_user_id: string; p_integration: Json; p_credential: Json };
        Returns: Json;
      };
      app_integration_remove: { Args: { p_user_id: string; p_provider: string }; Returns: Json };
      app_integration_credential: {
        Args: { p_user_id: string; p_provider: string };
        Returns: Json;
      };
      app_integration_touch: {
        Args: {
          p_integration_id: string;
          p_credential: Json | null;
          p_error: string | null;
          p_revoked: boolean;
        };
        Returns: undefined;
      };
      app_skill_context: { Args: { p_task_id: string; p_worker: string }; Returns: Json };
      app_tool_reminder: {
        Args: { p_task_id: string; p_worker: string; p_action: string; p_args: Json };
        Returns: Json;
      };
      app_request_tool_approval: {
        Args: {
          p_task_id: string;
          p_worker: string;
          p_tool: string;
          p_args: Json;
          p_summary: string;
        };
        Returns: string;
      };
      app_tool_audit: {
        Args: { p_task_id: string; p_worker: string; p_tool: string; p_metadata: Json };
        Returns: undefined;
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
  deviceUnauthorised: 'P0403',
  replayed: 'P0412',
  otherSession: 'P0423',
  tooMany: 'P0429',
  invalidParameter: '22023',
} as const;
