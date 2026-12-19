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
  ],
  anonymisedOnDeletion: ['audit_logs'],
} as const;

/** Catalogue tables without personal data (no export, no deletion). */
export const CATALOGUE_TABLES = ['pet_species'] as const;
