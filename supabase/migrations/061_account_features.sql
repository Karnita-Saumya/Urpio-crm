-- Urpio: paid add-ons per account. The urpio.com portal is the master for billing and
-- sets these through a signed call; nobody in the CRM can change them.
-- No row means no add-ons: a new account gets the basic CRM only.

CREATE TABLE IF NOT EXISTS account_features (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  whatsapp BOOLEAN NOT NULL DEFAULT FALSE,
  imart BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Members can read their own row (the app hides screens with it). Only the service role writes.
ALTER TABLE account_features ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_features_select ON account_features;
CREATE POLICY account_features_select ON account_features
  FOR SELECT USING (is_account_member(account_id));

-- Accounts that exist today already use WhatsApp: keep it on for them.
INSERT INTO account_features (account_id, whatsapp)
SELECT id, TRUE FROM accounts
ON CONFLICT (account_id) DO NOTHING;
