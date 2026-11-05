import { isValidSignature } from '@/lib/voice/results';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isUuid } from '@/lib/api/v1/pagination';

/**
 * Whether this body was signed with the account's portal secret. An unknown
 * account and a bad signature look the same to the caller.
 */
export async function isSignedByPortal(accountId: string, raw: string, signature: string | null) {
  if (!isUuid(accountId)) return false;
  const { data, error } = await supabaseAdmin()
    .from('voice_connections')
    .select('signing_secret')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data && isValidSignature(raw, signature, data.signing_secret));
}
