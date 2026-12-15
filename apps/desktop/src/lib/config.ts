import { z } from 'zod';

const ConfigSchema = z.object({
  apiBaseUrl: z.url(),
  supabaseUrl: z.url(),
  supabaseAnonKey: z.string().min(1),
});

export type DesktopConfig = z.infer<typeof ConfigSchema>;

/** Build-time settings (`.env.example`); null when not configured. */
export function parseConfig(env: Record<string, unknown>): DesktopConfig | null {
  const parsed = ConfigSchema.safeParse({
    apiBaseUrl: env.VITE_API_BASE_URL,
    supabaseUrl: env.VITE_SUPABASE_URL,
    supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY,
  });
  return parsed.success ? parsed.data : null;
}
