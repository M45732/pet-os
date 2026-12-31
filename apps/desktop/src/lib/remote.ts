import {
  PC_REMOTE_CAPABILITY,
  PcCommandBroadcastSchema,
  type Capability,
  type DeviceView,
} from '@pet-agent/protocol';
import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

/**
 * Commands from the web (ADR 0031). Rust (`remote.rs`) keeps the switch, fetches
 * a command, runs it and reports; the pet window only tells it when to look and
 * lends it the keys of this device.
 */
export const PC_REMOTE_EVENT = 'pet-agent://pc-remote';

export const RemoteStatusSchema = z.object({
  /** This build knows the address of the API. */
  available: z.boolean(),
  /** The device that takes commands; null = switched off. */
  device: z.string().nullable(),
  /** The sentence that runs right now. */
  running: z.string().nullable(),
});
export type RemoteStatus = z.infer<typeof RemoteStatusSchema>;

export const REMOTE_OFF: RemoteStatus = { available: false, device: null, running: null };

export async function remoteStatus(): Promise<RemoteStatus> {
  try {
    return RemoteStatusSchema.parse(await invoke('pc_remote_status'));
  } catch {
    return REMOTE_OFF;
  }
}

/**
 * Switches it on for one device (a native question opens) or off (null).
 * `declined` = the user said no. Never throws.
 */
export async function setRemote(
  device: string | null,
  german: boolean,
): Promise<'ok' | 'declined' | 'failed'> {
  try {
    await invoke('pc_set_remote', { device, german });
    return 'ok';
  } catch (e) {
    return e === 'denied' ? 'declined' : 'failed';
  }
}

export interface RemoteKeys {
  /** The session's access token. */
  access: string;
  /** The device token. */
  device: string;
}

/** Resolves when the command is over; true if there was one. Never throws. */
export async function pollRemote(
  keys: RemoteKeys,
  model: string | null,
  german: boolean,
): Promise<boolean> {
  try {
    return (await invoke('pc_remote_poll', { ...keys, model, german })) === true;
  } catch {
    return false;
  }
}

export interface RemoteLinkOptions {
  keys(): Promise<RemoteKeys | null>;
  poll(keys: RemoteKeys): Promise<boolean>;
  /** The user has just switched it on, so the device permission is still to be given. */
  grantPending(): boolean;
  granted(): void;
  grant(deviceId: string): Promise<unknown>;
}

/** Decides when to look for a command. */
export function createRemoteLink(opts: RemoteLinkOptions) {
  let status = REMOTE_OFF;
  let granting = false;

  const on = (deviceId: string | null) => deviceId !== null && status.device === deviceId;

  const look = async (deviceId: string): Promise<void> => {
    let more = true;
    // After a command another one may already wait.
    while (more && on(deviceId)) {
      const keys = await opts.keys();
      more = keys !== null && (await opts.poll(keys));
    }
  };

  /**
   * Only right after switching on: a permission that the user withdraws later
   * in the device overview stays withdrawn.
   */
  const grant = async (device: DeviceView): Promise<void> => {
    if (granting || !opts.grantPending()) return;
    if (!device.capabilities.includes(PC_REMOTE_CAPABILITY)) return;
    granting = true;
    try {
      if (device.permissions[PC_REMOTE_CAPABILITY] !== true) await opts.grant(device.id);
      opts.granted();
    } catch {
      /* the next heartbeat tries again */
    } finally {
      granting = false;
    }
  };

  return {
    setStatus(next: RemoteStatus): void {
      status = next;
    },
    /** Reported with every heartbeat: the web offers only PCs that are switched on. */
    capabilities: (deviceId: string | null): Capability[] =>
      on(deviceId) ? [PC_REMOTE_CAPABILITY] : [],
    /** After every heartbeat, in case a hint got lost. */
    async onBeat(device: DeviceView): Promise<void> {
      if (!on(device.id)) return;
      await grant(device);
      await look(device.id);
    },
    /** True if the realtime message was about PC commands. */
    onHint(payload: unknown, deviceId: string | null): boolean {
      const hint = PcCommandBroadcastSchema.safeParse(payload);
      if (!hint.success) return false;
      if (hint.data.status === 'pending' && deviceId === hint.data.deviceId && on(deviceId)) {
        void look(hint.data.deviceId);
      }
      return true;
    },
  };
}

export type RemoteLink = ReturnType<typeof createRemoteLink>;
