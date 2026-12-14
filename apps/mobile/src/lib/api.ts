import { createApiClient } from '@pet-agent/api-client';
import { randomUUID } from 'expo-crypto';
import { config } from './config';
import { supabase } from './supabase';

export const api = config
  ? createApiClient({
      baseUrl: config.apiUrl,
      getAccessToken: async () =>
        (await supabase?.auth.getSession())?.data.session?.access_token ?? null,
      newId: randomUUID,
    })
  : null;
