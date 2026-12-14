export * from './types';

/** Tables included in data export and account deletion (docs/PRIVACY.md). Keep in sync. */
export const USER_DATA_TABLES = {
  exported: ['profiles', 'privacy_preferences', 'audit_logs'],
  deletedByCascade: ['profiles', 'privacy_preferences', 'command_requests'],
  anonymisedOnDeletion: ['audit_logs'],
} as const;
