/** Public build-time configuration (EXPO_PUBLIC_*). Null when not set up. */
export const config = (() => {
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  if (!supabaseUrl || !supabaseAnonKey || !apiUrl) return null;
  return { supabaseUrl, supabaseAnonKey, apiUrl };
})();
