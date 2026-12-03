-- Urpio: keep push_devices consistent with the owner's CURRENT account.
--
-- Why: a device row carries (user_id, account_id). remove_account_member() moves a removed
-- user to a NEW personal account but leaves the old account alive, so their rows would keep
-- the old account_id, and a dispatcher that targets by account would keep pushing that
-- account's message notifications to someone who is no longer a member. redeem_invitation()
-- deletes the old personal account, which cascades to the rows; harmless, but implicit.
--
-- Fail-closed by design: this migration only ever DELETES registrations or REJECTS a write.
-- It never moves a token between users or accounts, and nothing here inserts or updates a
-- push_devices row. After an account change the app re-registers through
-- POST /api/push/devices, which derives the account from the verified profile.
--
-- Depends on 065_push_devices.sql (the table). Safe whether or not 065 was applied by hand
-- somewhere: this is a separate, append-only migration.

-- ---------------------------------------------------------------------------
-- 1) When a user's account actually changes, drop that user's device registrations.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_devices_clear_on_account_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    DELETE FROM public.push_devices WHERE user_id = NEW.user_id;
  END IF;
  RETURN NULL;  -- AFTER trigger: the return value is ignored
END;
$$;

ALTER FUNCTION public.push_devices_clear_on_account_change() OWNER TO postgres;
-- A trigger function is only checked for EXECUTE when the trigger is created, never when
-- it fires, so no GRANT is needed. Nobody can call it directly.
REVOKE ALL ON FUNCTION public.push_devices_clear_on_account_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS push_devices_clear_on_account_change ON public.profiles;
CREATE TRIGGER push_devices_clear_on_account_change
  AFTER UPDATE OF account_id ON public.profiles
  FOR EACH ROW
  WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
  EXECUTE FUNCTION public.push_devices_clear_on_account_change();

-- ---------------------------------------------------------------------------
-- 2) A device row must always belong to the owner's CURRENT account.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_devices_enforce_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_account_id UUID;
BEGIN
  -- A heartbeat (last_seen_at, platform) that leaves the owner and the account unchanged
  -- cannot break the invariant, so skip the lookup and the lock.
  IF TG_OP = 'UPDATE'
     AND NEW.user_id = OLD.user_id
     AND NEW.account_id = OLD.account_id THEN
    RETURN NEW;
  END IF;

  -- FOR SHARE holds the profile row until this transaction ends. A concurrent account
  -- change must therefore wait for us to commit, and its clear-trigger above then deletes
  -- the row we just wrote. If the account change commits first, this re-reads the new
  -- account and the check below rejects the stale write. Either order is safe.
  -- (profiles.user_id is UNIQUE, so this matches at most one row.)
  SELECT account_id INTO v_account_id
  FROM public.profiles
  WHERE user_id = NEW.user_id
  FOR SHARE;

  IF v_account_id IS NULL OR v_account_id IS DISTINCT FROM NEW.account_id THEN
    RAISE EXCEPTION 'push_devices.account_id must be the owner''s current account'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.push_devices_enforce_ownership() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.push_devices_enforce_ownership() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS push_devices_enforce_ownership ON public.push_devices;
CREATE TRIGGER push_devices_enforce_ownership
  BEFORE INSERT OR UPDATE ON public.push_devices
  FOR EACH ROW
  EXECUTE FUNCTION public.push_devices_enforce_ownership();
