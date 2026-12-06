// Public configuration, inlined at build time from `mobile/.env`.
//
// Only PUBLIC values belong here: the Supabase URL, the anon (publishable)
// key and the CRM web URL. Anything prefixed EXPO_PUBLIC_ ships inside the
// app bundle and is readable by anyone holding the APK. Never put the
// service-role key, a WhatsApp/Meta token or Firebase Admin credentials in
// the mobile app.
//
// Expo only inlines `process.env.EXPO_PUBLIC_*` with static dot access, so
// each variable is read by its full name.

function trimSlash(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '');
}

export const env = {
  supabaseUrl: trimSlash(process.env.EXPO_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim(),
  apiUrl: trimSlash(process.env.EXPO_PUBLIC_API_URL),
};

/** Names of required variables that are missing, for a readable setup error. */
export function missingEnv(): string[] {
  const missing: string[] = [];
  if (!env.supabaseUrl) missing.push('EXPO_PUBLIC_SUPABASE_URL');
  if (!env.supabaseAnonKey) missing.push('EXPO_PUBLIC_SUPABASE_ANON_KEY');
  if (!env.apiUrl) missing.push('EXPO_PUBLIC_API_URL');
  return missing;
}
