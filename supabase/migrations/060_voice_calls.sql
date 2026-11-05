-- Urpio: finished AI voice calls, delivered by the urpio.com portal.

-- One signing secret per account. No RLS policies on purpose: only the service
-- role can read it, so no account member can see the secret.
CREATE TABLE IF NOT EXISTS voice_connections (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  signing_secret TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE voice_connections ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS voice_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  external_call_id TEXT NOT NULL,
  agent_name TEXT,
  disposition TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  recording_url TEXT,
  transcript_url TEXT,
  results JSONB NOT NULL DEFAULT '{}',
  called_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- The portal retries a delivery, so one call must only ever be one row.
  UNIQUE (account_id, external_call_id)
);

CREATE INDEX IF NOT EXISTS idx_voice_calls_contact_called
  ON voice_calls (contact_id, called_at DESC);

-- Members can read. Only the receiver (service role) writes.
ALTER TABLE voice_calls ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voice_calls_select ON voice_calls;
CREATE POLICY voice_calls_select ON voice_calls
  FOR SELECT USING (is_account_member(account_id));
