-- LOCAL-ONLY test helper: simulates ONE inbound WhatsApp message from the
-- fictional contact "TEST Priya Sharma" in the mobile tester's workspace, the
-- way the webhook records it (message row + conversation preview/unread bump).
-- Used to check realtime receiving on the phone. No WhatsApp/Meta call.
--   npx supabase db query --local --file supabase/local-test-seed/simulate-inbound-message.sql
DO $$
DECLARE
  v_conv UUID;
  v_text TEXT := 'TEST inbound ' || to_char(now(), 'HH24:MI:SS') || ': Can you confirm Thursday 3pm?';
BEGIN
  SELECT v.id INTO v_conv
  FROM public.conversations v
  JOIN public.contacts c ON c.id = v.contact_id
  JOIN public.accounts a ON a.id = v.account_id
  JOIN auth.users u ON u.id = a.owner_user_id
  WHERE u.email = 'mobile.tester@urpio.test' AND c.name = 'TEST Priya Sharma'
  ORDER BY v.created_at DESC
  LIMIT 1;

  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'Test conversation not found (run mobile-test-user.sql first); nothing changed.';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text, status)
  VALUES (v_conv, 'customer', 'text', v_text, 'delivered');

  UPDATE public.conversations
     SET last_message_text = v_text,
         last_message_at   = now(),
         unread_count      = COALESCE(unread_count, 0) + 1
   WHERE id = v_conv;
END $$;
