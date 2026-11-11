-- Sign-in passes from the urpio.com portal (GET /auth/portal). Each pass carries a random
-- nonce; storing it here makes every pass single-use. Only the service role touches this
-- table, so RLS is on with no policies.
CREATE TABLE IF NOT EXISTS portal_sso_nonces (
  nonce TEXT PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE portal_sso_nonces ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_portal_sso_nonces_used_at ON portal_sso_nonces(used_at);
