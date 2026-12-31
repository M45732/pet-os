import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { PC_FAILURES, PC_OUTCOMES, type PcAction, type PcResult } from './pc-control';
import { PERFORMANCE_MODES } from './settings';

const LaunchOptionsSchema = z.object({
  demo: z.boolean(),
  autostart: z.boolean(),
  performance: z.enum(PERFORMANCE_MODES).nullable(),
});
export type LaunchOptions = z.infer<typeof LaunchOptionsSchema>;

export async function launchOptions(): Promise<LaunchOptions> {
  return LaunchOptionsSchema.parse(await invoke('launch_options'));
}

/**
 * Supabase auth storage backed by the OS credential store (Rust `secrets.rs`).
 * Never localStorage: tokens must not sit in WebView storage (SECURITY_MODEL §2).
 */
export const secureStorage = {
  getItem: (key: string) => invoke<string | null>('secret_get', { key }),
  setItem: (key: string, value: string) => invoke<void>('secret_set', { key, value }),
  removeItem: (key: string) => invoke<void>('secret_delete', { key }),
};

export const showPanel = () => invoke<void>('show_panel');
export const quitApp = () => invoke<void>('quit');

const PcStatusSchema = z.object({ supported: z.boolean(), winapp: z.boolean() });
export type PcStatus = z.infer<typeof PcStatusSchema>;

export async function pcStatus(): Promise<PcStatus> {
  return PcStatusSchema.parse(await invoke('pc_status'));
}

const PcReportSchema = z.object({
  outcome: z.enum(PC_OUTCOMES),
  path: z.string().nullable(),
  preview: z.string().startsWith('data:image/png;base64,').nullable(),
});

/** Asks the user in a native dialog and runs one action (ADR 0028). Never throws. */
export async function pcRun(action: PcAction, german: boolean): Promise<PcResult> {
  try {
    const report = PcReportSchema.parse(await invoke('pc_run', { action, german }));
    return { ok: true, ...report };
  } catch (e) {
    const failure = z.enum(PC_FAILURES).safeParse(e);
    return { ok: false, failure: failure.success ? failure.data : 'failed' };
  }
}
