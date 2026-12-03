-- Urpio: stop signed-in clients (viewers included) from reading stored secrets.
--
-- The row policies on these four tables let ANY account member SELECT the row, and the
-- columns below hold encrypted credentials / hashes. They are ciphertext, but nobody
-- outside the server has any business holding them, and a mobile app ships the same
-- anon-key access path as the browser. Row-level security can't hide one column, so
-- this uses column privileges:
--
--   whatsapp_config.access_token, verify_token   (AES-256-GCM encrypted)
--   ai_configs.api_key, embeddings_api_key       (AES-256-GCM encrypted)
--   api_keys.key_hash                            (SHA-256 of the key)
--   webhook_endpoints.secret                     (AES-256-GCM encrypted HMAC secret)
--
-- After this, `anon` and `authenticated` can SELECT every OTHER column of these tables
-- (RLS still decides which rows) and can still INSERT/UPDATE the secret columns where
-- the existing policies allow it (admins saving a token) — they just can't read them
-- back. `service_role` is untouched: server routes that legitimately need a secret read
-- it with the service-role client after their own role check, scoped by account_id.
--
-- `select('*')` from a client on these tables now fails with "permission denied" by
-- design: ask for the columns you need.
--
-- A column added to one of these tables LATER is NOT readable by clients until it is
-- granted explicitly. That is the safe default; supabase/ci/verify-security.sql
-- fails if a secret column ever becomes client-readable.

-- The web settings screen used to infer "a verify token exists" from the (encrypted)
-- value itself. Expose just the fact, not the value.
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS has_verify_token BOOLEAN
  GENERATED ALWAYS AS (verify_token IS NOT NULL) STORED;

DO $$
DECLARE
  spec RECORD;
  cols TEXT;
BEGIN
  FOR spec IN
    SELECT * FROM (VALUES
      ('whatsapp_config',   ARRAY['access_token', 'verify_token']),
      ('ai_configs',        ARRAY['api_key', 'embeddings_api_key']),
      ('api_keys',          ARRAY['key_hash']),
      ('webhook_endpoints', ARRAY['secret'])
    ) AS t(tbl, secrets)
  LOOP
    EXECUTE format('REVOKE SELECT ON public.%I FROM anon, authenticated', spec.tbl);

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO cols
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = spec.tbl
       AND column_name <> ALL (spec.secrets);

    EXECUTE format('GRANT SELECT (%s) ON public.%I TO authenticated', cols, spec.tbl);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
