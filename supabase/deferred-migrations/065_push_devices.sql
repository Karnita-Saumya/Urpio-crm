-- Urpio: devices registered for push notifications (Firebase Cloud Messaging).
--
-- Foundation only: this phase stores the tokens. Actually SENDING pushes is a later
-- phase. Nothing here writes a message or touches WhatsApp.
--
-- Ownership and isolation:
--   * A user can SEE only their own device rows (user_id = auth.uid()).
--   * Clients can NOT write this table at all. Registration and removal go through
--     POST/DELETE /api/push/devices, which authenticates the caller, takes user_id and
--     account_id from the caller's verified profile (never from the request body), and
--     writes with the service role. That is also what lets one physical phone move
--     between users: when B signs in on a phone A used, the same FCM token is re-pointed
--     to B, which a per-row client policy could not do safely.
--   * The unique key is the FCM token itself, so a token never belongs to two users.

CREATE TABLE IF NOT EXISTS push_devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES accounts(id)   ON DELETE CASCADE,
  fcm_token    TEXT NOT NULL,
  platform     TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT push_devices_token_len CHECK (char_length(fcm_token) BETWEEN 20 AND 4096),
  CONSTRAINT push_devices_fcm_token_key UNIQUE (fcm_token)
);

CREATE INDEX IF NOT EXISTS idx_push_devices_user    ON push_devices(user_id);
CREATE INDEX IF NOT EXISTS idx_push_devices_account ON push_devices(account_id);

ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_devices_select_own ON push_devices;
CREATE POLICY push_devices_select_own ON push_devices
  FOR SELECT USING (auth.uid() = user_id);

-- No INSERT/UPDATE/DELETE policy for clients, and no privilege either (defence in
-- depth: even a future permissive policy can't open writes by accident). The FCM token
-- is a delivery credential, so clients may read their own rows but not other columns
-- of anyone else's (RLS) — and they don't need the token back, so it is withheld too.
REVOKE ALL ON public.push_devices FROM anon, authenticated;
GRANT SELECT (id, user_id, account_id, platform, last_seen_at, created_at)
  ON public.push_devices TO authenticated;
