import type { ExportSkillsRows } from '@pet-agent/core';
import type { Row } from '@pet-agent/database';

/** Row shapes and the RLS read interface of the phase 7 API. */

export type InstalledSkillRow = Omit<Row<'installed_skills'>, 'user_id'>;
// local_time is internal to recurrence (app_deliver_due_reminders); clients do not read it.
export type ReminderRow = Omit<Row<'reminders'>, 'user_id' | 'local_time'>;
export type ScheduleRow = Omit<Row<'schedules'>, 'user_id'>;
export type IntegrationRow = Omit<Row<'integrations'>, 'user_id'>;
export interface ActivityRow {
  id: string;
  action: string;
  target_type: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/** Audit actions shown in the activity log (what the pet and its skills did). */
export const ACTIVITY_ACTIONS = [
  'tool.call',
  'tool.approval_requested',
  'agent.approval.approve',
  'agent.approval.reject',
  'skill.update',
  'reminder.create',
  'reminder.cancel',
  'schedule.upsert',
  'integration.connect',
  'integration.disconnect',
] as const;

/** RLS reads as the signed-in user. */
export interface SkillReadDb {
  listSkills(): Promise<InstalledSkillRow[]>;
  listReminders(limit: number): Promise<ReminderRow[]>;
  listSchedules(): Promise<ScheduleRow[]>;
  listIntegrations(): Promise<IntegrationRow[]>;
  listActivity(limit: number): Promise<ActivityRow[]>;
  /** Everything of phase 7 for the data export (paged, complete, no tokens). */
  exportAll(): Promise<ExportSkillsRows>;
}
