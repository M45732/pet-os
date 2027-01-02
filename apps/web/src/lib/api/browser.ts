'use client';
import { createApiClient } from '@pet-agent/api-client';

/** Same-origin requests carry the session cookie; no bearer token needed. */
export const browserApi = createApiClient({ baseUrl: '', getAccessToken: () => null });
