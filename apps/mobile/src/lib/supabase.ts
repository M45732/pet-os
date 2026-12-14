import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { createChunkedStorage } from './chunked-storage';
import { config } from './config';

const secureStore = createChunkedStorage({
  getItem: (k) => SecureStore.getItemAsync(k),
  setItem: (k, v) => SecureStore.setItemAsync(k, v),
  removeItem: (k) => SecureStore.deleteItemAsync(k),
});

/** Tokens live only in the OS keychain/keystore (docs/SECURITY_MODEL.md §2). */
export const supabase: SupabaseClient | null = config
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        storage: secureStore,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;
