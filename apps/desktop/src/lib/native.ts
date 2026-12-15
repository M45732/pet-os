import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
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
