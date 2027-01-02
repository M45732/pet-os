import type { ApiClient } from '@pet-agent/api-client';

/**
 * Everything the settings pages call. The desktop panel has no session of its
 * own: it may ask the pet window for exactly these methods (ADR 0039).
 */
export const SETTINGS_API_METHODS = [
  'getMe',
  'updateProfile',
  'exportData',
  'deleteAccount',
  'getAiSettings',
  'updateAiSettings',
  'getUsage',
  'listProviders',
  'connectProvider',
  'revokeProvider',
  'getPersonality',
  'resetPersonality',
  'listMemories',
  'createMemory',
  'updateMemory',
  'deleteMemory',
  'getAgentOverview',
  'decideApproval',
  'listSkills',
  'updateSkill',
  'listIntegrations',
  'startIntegration',
  'removeIntegration',
  'listReminders',
  'createReminder',
  'cancelReminder',
  'listSchedules',
  'upsertSchedule',
  'listActivity',
  'listDevices',
  'updateDevice',
  'revokeDevice',
  'selectPresence',
  'createDevicePairingCode',
] as const satisfies readonly (keyof ApiClient)[];

export type SettingsApiMethod = (typeof SETTINGS_API_METHODS)[number];
export type SettingsApi = Pick<ApiClient, SettingsApiMethod>;
