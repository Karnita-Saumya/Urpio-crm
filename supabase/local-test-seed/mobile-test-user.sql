-- ============================================================================
-- LOCAL-ONLY prototype seed: one test user, their workspace, test contacts,
-- test conversations and messages, for exercising the URPIO mobile app.
--
--   Run ONLY against the local stack:
--     npx supabase db query --local --file supabase/local-test-seed/mobile-test-user.sql
--
-- * Single DO block = one transaction: any failure rolls back everything.
-- * Refuses to run twice (stops if the test email already exists).
-- * The workspace/profile are created by the existing on_auth_user_created
--   trigger (handle_new_user, migration 017), exactly as for a real signup.
-- * Phone numbers are fictional (+1 555-01xx range). The new workspace has NO
--   whatsapp_config, so sending from the app cannot reach WhatsApp/Meta; it
--   fails cleanly, which exercises the "Not sent · Tap to retry" path.
-- * No schema changes. Cleanup script: mobile-test-user-cleanup.sql
-- ============================================================================
DO $$
DECLARE
  v_email    CONSTANT TEXT := 'mobile.tester@urpio.test';
  v_password CONSTANT TEXT := 'UrpioTest!2026';
  v_user     UUID := gen_random_uuid();
  v_account  UUID;
  c_priya    UUID := gen_random_uuid();
  c_marcus   UUID := gen_random_uuid();
  c_lena     UUID := gen_random_uuid();
  c_omar     UUID := gen_random_uuid();
  v_conv1    UUID := gen_random_uuid();
  v_conv2    UUID := gen_random_uuid();
  v_conv3    UUID := gen_random_uuid();
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE email = v_email) THEN
    RAISE EXCEPTION 'Test user % already exists; nothing changed.', v_email;
  END IF;

  -- 1. Auth user (email confirmed, password login) + its email identity.
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) VALUES (
    '00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated',
    v_email, extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Mobile Tester"}'::jsonb, now(), now(),
    '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(), v_user::text, v_user,
    jsonb_build_object('sub', v_user::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
    'email', now(), now(), now()
  );

  -- 2. The trigger has created the workspace + owner profile. Fetch it.
  SELECT account_id INTO v_account FROM public.profiles WHERE user_id = v_user;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'handle_new_user did not create a workspace for the test user; rolled back.';
  END IF;

  -- 3. Test contacts (Omar has no conversation: tests "No conversation yet").
  INSERT INTO public.contacts (id, user_id, account_id, phone, name, email, company) VALUES
    (c_priya,  v_user, v_account, '15555550101', 'TEST Priya Sharma', 'priya@example.test',  'Acme Test Co'),
    (c_marcus, v_user, v_account, '15555550102', 'TEST Marcus Lee',   NULL,                  NULL),
    (c_lena,   v_user, v_account, '15555550103', 'TEST Lena Fischer', 'lena@example.test',   'Globex Test'),
    (c_omar,   v_user, v_account, '15555550104', 'TEST Omar Haddad',  NULL,                  NULL);

  -- 4. Conversations: unread + unassigned / assigned to tester (creates a
  --    notification via on_conversation_assigned) / closed + read.
  INSERT INTO public.conversations (id, user_id, account_id, contact_id, status, assigned_agent_id, unread_count, created_at) VALUES
    (v_conv1, v_user, v_account, c_priya,  'open',    NULL,   2, now() - interval '2 days'),
    (v_conv2, v_user, v_account, c_marcus, 'pending', v_user, 1, now() - interval '1 day'),
    (v_conv3, v_user, v_account, c_lena,   'closed',  NULL,   0, now() - interval '3 days');

  -- 5. Messages (no WhatsApp message ids: purely local test rows).
  INSERT INTO public.messages (conversation_id, sender_type, sender_id, content_type, content_text, status, created_at) VALUES
    (v_conv1, 'customer', NULL,   'text', 'Hi! Is the Pro plan available for a team of 5?',      'read',      now() - interval '26 hours'),
    (v_conv1, 'agent',    v_user, 'text', 'Hi Priya, yes it is. Want me to send pricing?',        'read',      now() - interval '25 hours'),
    (v_conv1, 'customer', NULL,   'text', 'Yes please, and can we get a demo this week?',         'delivered', now() - interval '20 minutes'),
    (v_conv1, 'customer', NULL,   'text', 'Thursday afternoon works best for us.',                'delivered', now() - interval '18 minutes'),
    (v_conv2, 'customer', NULL,   'text', 'My order #TEST-1042 has not arrived yet.',             'delivered', now() - interval '3 hours'),
    (v_conv3, 'customer', NULL,   'text', 'Thanks, the issue is resolved!',                       'read',      now() - interval '3 days'),
    (v_conv3, 'agent',    v_user, 'text', 'Great to hear. Closing this ticket.',                  'read',      now() - interval '3 days' + interval '5 minutes');

  -- 6. Inbox previews.
  UPDATE public.conversations SET last_message_text = 'Thursday afternoon works best for us.', last_message_at = now() - interval '18 minutes' WHERE id = v_conv1;
  UPDATE public.conversations SET last_message_text = 'My order #TEST-1042 has not arrived yet.', last_message_at = now() - interval '3 hours' WHERE id = v_conv2;
  UPDATE public.conversations SET last_message_text = 'Great to hear. Closing this ticket.', last_message_at = now() - interval '3 days' + interval '5 minutes' WHERE id = v_conv3;

  RAISE NOTICE 'Seeded test user % (workspace %): 4 contacts, 3 conversations, 7 messages.', v_email, v_account;
END $$;
