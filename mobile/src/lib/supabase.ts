import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

import { env } from './env';
import { secureSessionStorage } from './secure-storage';

// The app talks to the SAME Supabase project as the web CRM, with the anon
// key and the signed-in user's JWT. Every read is bounded by the existing
// row-level security policies; there is no service-role key in the app.
//
// Placeholder values keep the module importable when `.env` is missing; the
// root layout shows a setup screen instead of calling Supabase in that case.
export const supabase = createClient(
  env.supabaseUrl || 'http://localhost:54321',
  env.supabaseAnonKey || 'missing-anon-key',
  {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);

// Refresh tokens only while the app is in the foreground, as the Supabase
// React Native guide recommends.
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
