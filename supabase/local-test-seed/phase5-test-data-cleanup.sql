-- LOCAL-ONLY: removes the Phase 5 test quick replies and templates created by
-- phase5-test-data.sql (rows named "TEST ..." / "test_..." in the mobile
-- tester's workspace only). Marcus's moved message time is left as is.
--   npx supabase db query --local --file supabase/local-test-seed/phase5-test-data-cleanup.sql
DO $$
DECLARE
  v_account UUID;
BEGIN
  SELECT p.account_id INTO v_account
  FROM auth.users u JOIN public.profiles p ON p.user_id = u.id
  WHERE u.email = 'mobile.tester@urpio.test';
  IF v_account IS NULL THEN
    RAISE NOTICE 'Test workspace not found; nothing to remove.';
    RETURN;
  END IF;
  DELETE FROM public.quick_replies     WHERE account_id = v_account AND title LIKE 'TEST %';
  DELETE FROM public.message_templates WHERE account_id = v_account AND name LIKE 'test\_%';
END $$;
