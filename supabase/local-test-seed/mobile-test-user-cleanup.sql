-- LOCAL-ONLY: removes everything mobile-test-user.sql created.
--   npx supabase db query --local --file supabase/local-test-seed/mobile-test-user-cleanup.sql
-- Touches only rows belonging to the test user's own workspace.
DO $$
DECLARE
  v_user    UUID;
  v_account UUID;
BEGIN
  SELECT id INTO v_user FROM auth.users WHERE email = 'mobile.tester@urpio.test';
  IF v_user IS NULL THEN
    RAISE NOTICE 'No test user found; nothing to remove.';
    RETURN;
  END IF;
  SELECT id INTO v_account FROM public.accounts WHERE owner_user_id = v_user;

  IF v_account IS NOT NULL THEN
    DELETE FROM public.notifications WHERE account_id = v_account;
    DELETE FROM public.messages      WHERE conversation_id IN (SELECT id FROM public.conversations WHERE account_id = v_account);
    DELETE FROM public.conversations WHERE account_id = v_account;
    DELETE FROM public.contacts      WHERE account_id = v_account;
    DELETE FROM public.profiles      WHERE account_id = v_account;
    DELETE FROM public.accounts      WHERE id = v_account;
  END IF;
  DELETE FROM auth.users WHERE id = v_user;  -- cascades auth.identities / sessions
  RAISE NOTICE 'Removed test user and workspace.';
END $$;
