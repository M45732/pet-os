'use client';
import { createBrowserClient } from '@supabase/ssr';
import type { Database } from '@pet-agent/database';

export function createSupabaseBrowserClient(url: string, anonKey: string) {
  return createBrowserClient<Database>(url, anonKey);
}
