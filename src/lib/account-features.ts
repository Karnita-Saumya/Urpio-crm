import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Urpio add-ons, set per account by the urpio.com portal (migration 061). The basic CRM
 * (contacts, pipelines, voice calls) is always on; these are the paid extras.
 * Safe to import in the browser; the enforcing guard lives in `@/lib/features`.
 */
export type Feature = 'whatsapp' | 'imart';

export type AccountFeatures = Record<Feature, boolean>;
export const NO_FEATURES: AccountFeatures = { whatsapp: false, imart: false };

/** Dashboard sections that need the WhatsApp add-on. */
export const WHATSAPP_PATHS = ['/inbox', '/broadcasts', '/automations', '/flows', '/agents'];

export function featureForPath(pathname: string): Feature | null {
  return WHATSAPP_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
    ? 'whatsapp'
    : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

export async function getAccountFeatures(db: Db, accountId: string): Promise<AccountFeatures> {
  const { data, error } = await db
    .from('account_features')
    .select('whatsapp, imart')
    .eq('account_id', accountId)
    .maybeSingle();
  // Fail closed: if we can't tell, the add-on stays off.
  if (error || !data) return { ...NO_FEATURES };
  return { whatsapp: data.whatsapp === true, imart: data.imart === true };
}
