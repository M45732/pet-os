import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { z } from 'zod';

/**
 * The OS autostart entry is the single source of truth. Every change is
 * broadcast to both windows, so tray and panel always show the real setting.
 */
export const AUTOSTART_CHANGED_EVENT = 'pet-agent://autostart-changed';

export async function readAutostart(): Promise<boolean | null> {
  try {
    return await isEnabled();
  } catch {
    return null;
  }
}

export async function setAutostart(on: boolean): Promise<boolean | null> {
  try {
    await (on ? enable() : disable());
  } catch {
    /* report the real state below */
  }
  const actual = await readAutostart();
  await emit(AUTOSTART_CHANGED_EVENT, actual);
  return actual;
}

/** Flips the current OS setting (read fresh, never from a possibly stale menu). */
export async function toggleAutostart(): Promise<boolean | null> {
  return setAutostart(!(await readAutostart()));
}

export function onAutostartChanged(cb: (enabled: boolean | null) => void): Promise<UnlistenFn> {
  return listen<unknown>(AUTOSTART_CHANGED_EVENT, ({ payload }) => {
    const parsed = z.boolean().nullable().safeParse(payload);
    if (parsed.success) cb(parsed.data);
  });
}
