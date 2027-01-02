import { ApiClientError } from '@pet-agent/api-client';
import { ApiErrorCodeSchema, UuidSchema } from '@pet-agent/protocol';
import {
  SETTINGS_API_METHODS,
  type SettingsApi,
  type SettingsApiMethod,
} from '@pet-agent/settings-ui/api';
import { z } from 'zod';

/**
 * API calls of the settings pages (ADR 0039). Only the pet window has the
 * session (ADR 0015), so the panel asks it, and only for the listed methods.
 */
export const PANEL_API_REQUEST_EVENT = 'pet-agent://api-request';
export const PANEL_API_RESPONSE_EVENT = 'pet-agent://api-response';
const ANSWER_MS = 60_000;

export const PanelApiRequestSchema = z.object({
  id: UuidSchema,
  method: z.enum(SETTINGS_API_METHODS),
  args: z.array(z.unknown()).max(4),
});
export type PanelApiRequest = z.infer<typeof PanelApiRequestSchema>;

export const PanelApiResponseSchema = z.discriminatedUnion('ok', [
  z.object({ id: UuidSchema, ok: z.literal(true), value: z.unknown().optional() }),
  z.object({
    id: UuidSchema,
    ok: z.literal(false),
    status: z.number().int(),
    code: z.union([ApiErrorCodeSchema, z.enum(['network', 'invalid_response'])]),
    message: z.string(),
  }),
]);
export type PanelApiResponse = z.infer<typeof PanelApiResponseSchema>;

const refusal = (id: string, e: ApiClientError): PanelApiResponse => ({
  id,
  ok: false,
  status: e.status,
  code: e.code,
  message: e.message,
});

/** Pet window: runs one call. `sameUser` is asked again when the answer is there. */
export async function answerPanelApi(
  api: SettingsApi | null,
  { id, method, args }: PanelApiRequest,
  sameUser: () => boolean,
): Promise<PanelApiResponse> {
  const signedOut = () => refusal(id, new ApiClientError(401, 'unauthorized', 'signed out'));
  if (!api) return signedOut();
  try {
    const value = await (api[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    // Never the data of an account that is not signed in any more.
    return sameUser() ? { id, ok: true, value } : signedOut();
  } catch (e) {
    return refusal(
      id,
      e instanceof ApiClientError ? e : new ApiClientError(0, 'invalid_response', 'failed'),
    );
  }
}

/** Panel: the same methods as the API client, answered by the pet window. */
export function createPanelApi(send: (req: PanelApiRequest) => void): {
  api: SettingsApi;
  receive: (payload: unknown) => void;
} {
  const open = new Map<string, (res: PanelApiResponse) => void>();
  const call = (method: SettingsApiMethod, args: unknown[]) =>
    new Promise<unknown>((resolve, reject) => {
      const id = crypto.randomUUID();
      const done = (res: PanelApiResponse) => {
        clearTimeout(timer);
        open.delete(id);
        if (res.ok) resolve(res.value);
        else reject(new ApiClientError(res.status, res.code, res.message));
      };
      const timer = setTimeout(
        () => done(refusal(id, new ApiClientError(0, 'network', 'no answer'))),
        ANSWER_MS,
      );
      open.set(id, done);
      send({ id, method, args });
    });
  return {
    api: Object.fromEntries(
      SETTINGS_API_METHODS.map((m) => [m, (...args: unknown[]) => call(m, args)]),
    ) as unknown as SettingsApi,
    receive(payload) {
      const res = PanelApiResponseSchema.safeParse(payload);
      if (res.success) open.get(res.data.id)?.(res.data);
    },
  };
}
