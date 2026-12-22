export * from './types';

/** Tables included in data export and account deletion (docs/PRIVACY.md). Keep in sync. */
export const USER_DATA_TABLES = {
  exported: [
    'profiles',
    'privacy_preferences',
    'audit_logs',
    'pets',
    'pet_states',
    'pet_activities',
    'pet_experience',
    'events',
    'devices',
    'device_capabilities',
    'device_permissions',
    'presence_sessions',
    'ai_settings',
    'provider_connections',
    'pet_personalities',
    'personality_changes',
    'pet_memories',
    'memory_history',
    'chat_messages',
    'agent_tasks',
    'agent_runs',
    'agent_approvals',
    'runtimes',
  ],
  deletedByCascade: [
    'profiles',
    'privacy_preferences',
    'command_requests',
    'pets',
    'pet_states',
    'pet_activities',
    'pet_experience',
    'events',
    'devices',
    'device_capabilities',
    'device_permissions',
    'presence_sessions',
    'ai_settings',
    'provider_connections',
    'pet_personalities',
    'personality_changes',
    'pet_memories',
    'memory_history',
    'chat_messages',
    'agent_tasks',
    'agent_runs',
    'agent_approvals',
    'provider_credentials',
    'runtimes',
    'runtime_pairing_codes',
  ],
  anonymisedOnDeletion: ['audit_logs'],
} as const;

/** Catalogue tables without personal data (no export, no deletion). */
export const CATALOGUE_TABLES = ['pet_species'] as const;

/** Operator tables without personal data (no export, no deletion). */
export const SYSTEM_TABLES = ['system_kill_switches', 'system_disabled_providers'] as const;
