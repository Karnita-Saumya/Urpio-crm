import type { SupabaseClient } from '@supabase/supabase-js';

import { ForbiddenError } from '@/lib/auth/account';
import { getAccountFeatures, type Feature } from '@/lib/account-features';

export { getAccountFeatures, NO_FEATURES } from '@/lib/account-features';
export type { AccountFeatures, Feature } from '@/lib/account-features';

export class FeatureDisabledError extends ForbiddenError {
  readonly code = 'addon_required' as const;
  constructor(readonly feature: Feature) {
    super(
      feature === 'whatsapp'
        ? 'WhatsApp is not on your plan. Ask Urpio to add the WhatsApp add-on.'
        : 'IMart is not on your plan. Ask Urpio to add the IMart add-on.',
    );
    this.name = 'FeatureDisabledError';
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

/**
 * Throws FeatureDisabledError (403) unless the account has the add-on. Call it before
 * anything that sends to Meta or changes the WhatsApp setup (features.test.ts checks this).
 */
export async function requireFeature(db: Db, accountId: string, feature: Feature): Promise<void> {
  const features = await getAccountFeatures(db, accountId);
  if (!features[feature]) throw new FeatureDisabledError(feature);
}

export const requireWhatsApp = (db: Db, accountId: string) =>
  requireFeature(db, accountId, 'whatsapp');
