import { vi } from 'vitest';

// Urpio: upstream tests fake the database without the account_features table, and the
// add-on guard fails closed. Treat every account as having all add-ons in tests;
// src/lib/features.test.ts unmocks this to test the real check.
vi.mock('@/lib/account-features', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/account-features')>();
  return { ...real, getAccountFeatures: async () => ({ whatsapp: true, imart: true }) };
});
