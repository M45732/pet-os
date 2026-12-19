import {
  API_VERSION,
  DEVICE_TOKEN_HEADER,
  DeviceResponseSchema,
  DevicesResponseSchema,
  HeartbeatResponseSchema,
  PresenceResponseSchema,
  RegisterDeviceResponseSchema,
  type DevicesResponse,
  type DeviceView,
  type HeartbeatCommand,
  type HeartbeatResponse,
  type PresenceView,
  type RegisterDeviceCommand,
  type UpdateDeviceCommand,
  ApiErrorSchema,
  DataExportSchema,
  IDEMPOTENCY_HEADER,
  MeResponseSchema,
  PetResponseSchema,
  PetViewSchema,
  ProfileSchema,
  type ApiErrorCode,
  type CreatePetCommand,
  type PetAction,
  type PetView,
  type DataExport,
  type MeResponse,
  type Profile,
  type UpdateProfileCommand,
} from '@pet-agent/protocol';
import { z } from 'zod';

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | 'network' | 'invalid_response',
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ApiClientOptions {
  /** e.g. https://app.example.org — no trailing slash needed. */
  baseUrl: string;
  /** Returns the current Supabase access token, or null when signed out. */
  getAccessToken: () => Promise<string | null> | string | null;
  fetch?: typeof fetch;
  /** UUID generator for idempotency keys (inject expo-crypto on React Native). */
  newId?: () => string;
}

const UpdateProfileResponseSchema = z.object({ profile: ProfileSchema, replayed: z.boolean() });
const PetCommandResponseSchema = z.object({ pet: PetViewSchema, replayed: z.boolean() });
const DeleteResponseSchema = z.object({ deleted: z.literal(true) });
const RevokeResponseSchema = z.object({
  revoked: z.literal(true),
  deviceId: z.string(),
  replayed: z.boolean(),
});

export function createApiClient(options: ApiClientOptions) {
  const base = `${options.baseUrl.replace(/\/+$/, '')}/api/${API_VERSION}`;
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const newId =
    options.newId ??
    (() => {
      const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
      if (!c?.randomUUID) throw new Error('crypto.randomUUID unavailable: pass options.newId');
      return c.randomUUID();
    });

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    init: { method: string; body?: unknown; headers?: Record<string, string> },
  ): Promise<T> {
    const token = await options.getAccessToken();
    const headers: Record<string, string> = { accept: 'application/json', ...init.headers };
    if (token) headers.authorization = `Bearer ${token}`;
    if (init.body !== undefined) headers['content-type'] = 'application/json';

    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (e) {
      throw new ApiClientError(0, 'network', e instanceof Error ? e.message : 'network error');
    }

    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      if (parsed.success) {
        throw new ApiClientError(res.status, parsed.data.error.code, parsed.data.error.message);
      }
      throw new ApiClientError(res.status, 'invalid_response', `HTTP ${res.status}`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new ApiClientError(res.status, 'invalid_response', 'unexpected response shape');
    return parsed.data;
  }

  return {
    getMe(): Promise<MeResponse> {
      return request('/me', MeResponseSchema, { method: 'GET' });
    },
    /** Pass the same key to retry safely; a new key is generated otherwise. */
    updateProfile(
      cmd: UpdateProfileCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ profile: Profile; replayed: boolean }> {
      return request('/me/profile', UpdateProfileResponseSchema, {
        method: 'PATCH',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    exportData(): Promise<DataExport> {
      return request('/me/export', DataExportSchema, { method: 'GET' });
    },
    /** The caller's pet evaluated now, or null before onboarding. */
    async getPet(): Promise<PetView | null> {
      return (await request('/pet', PetResponseSchema, { method: 'GET' })).pet;
    },
    createPet(
      cmd: Pick<CreatePetCommand, 'name'> & Partial<CreatePetCommand>,
      idempotencyKey: string = newId(),
    ): Promise<{ pet: PetView; replayed: boolean }> {
      return request('/pet', PetCommandResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** Refusals (e.g. `pet_asleep`) arrive as ApiClientError with code `conflict` and the reason as message. */
    petAction(
      petId: string,
      action: PetAction,
      idempotencyKey: string = newId(),
    ): Promise<{ pet: PetView; replayed: boolean }> {
      return request(`/pet/actions/${action}`, PetCommandResponseSchema, {
        method: 'POST',
        body: { petId },
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    listDevices(): Promise<DevicesResponse> {
      return request('/devices', DevicesResponseSchema, { method: 'GET' });
    },
    /** Registers this client as a device. Keep `cmd.secret` locally; it is the device's key. */
    registerDevice(
      cmd: RegisterDeviceCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ device: DeviceView; protocolVersion: number; replayed: boolean }> {
      return request('/devices', RegisterDeviceResponseSchema, {
        method: 'POST',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** `deviceToken` = `<deviceId>.<secret>`. 403 `device_unknown` means the device was removed. */
    heartbeat(deviceToken: string, beat: HeartbeatCommand): Promise<HeartbeatResponse> {
      return request('/devices/heartbeat', HeartbeatResponseSchema, {
        method: 'POST',
        body: beat,
        headers: { [DEVICE_TOKEN_HEADER]: deviceToken },
      });
    },
    updateDevice(
      deviceId: string,
      cmd: UpdateDeviceCommand,
      idempotencyKey: string = newId(),
    ): Promise<{ device: DeviceView; replayed: boolean }> {
      return request(`/devices/${encodeURIComponent(deviceId)}`, DeviceResponseSchema, {
        method: 'PATCH',
        body: cmd,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    /** Unpair: the device loses its key and its sign-in session. */
    revokeDevice(
      deviceId: string,
      idempotencyKey: string = newId(),
    ): Promise<{ revoked: true; deviceId: string; replayed: boolean }> {
      return request(`/devices/${encodeURIComponent(deviceId)}`, RevokeResponseSchema, {
        method: 'DELETE',
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      });
    },
    async getPresence(): Promise<PresenceView> {
      return (await request('/presence', PresenceResponseSchema, { method: 'GET' })).presence;
    },
    /** A device id pins the pet there; null returns to automatic choice. */
    async selectPresence(
      deviceId: string | null,
      idempotencyKey: string = newId(),
    ): Promise<PresenceView> {
      return (
        await request('/presence', PresenceResponseSchema, {
          method: 'PUT',
          body: { deviceId },
          headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
        })
      ).presence;
    },
    deleteAccount(): Promise<{ deleted: true }> {
      return request('/me', DeleteResponseSchema, {
        method: 'DELETE',
        body: { confirm: 'DELETE' },
      });
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Maps API errors to the device session's failure kinds (`@pet-agent/core` createDeviceSession). */
export function classifyDeviceFailure(
  error: unknown,
): 'revoked' | 'replayed' | 'unsupported' | 'transient' {
  if (error instanceof ApiClientError) {
    if (error.status === 403 && error.message === 'device_unknown') return 'revoked';
    if (error.status === 409 && error.message === 'heartbeat_replayed') return 'replayed';
    if (error.status === 426) return 'unsupported';
  }
  return 'transient';
}
