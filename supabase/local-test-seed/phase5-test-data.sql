-- ============================================================================
-- LOCAL-ONLY Phase 5 test data for the mobile prototype. Fictional content,
-- only in the workspace of mobile.tester@urpio.test (created by
-- mobile-test-user.sql). No schema changes. No WhatsApp/Meta calls.
--
--   npx supabase db query --local --file supabase/local-test-seed/phase5-test-data.sql
--
-- One DO block = one transaction. Each section is skipped if its rows already
-- exist, so a re-run changes nothing. Cleanup: phase5-test-data-cleanup.sql
-- ============================================================================
DO $$
DECLARE
  v_user    UUID;
  v_account UUID;
  v_marcus_conv UUID;
BEGIN
  SELECT u.id, p.account_id INTO v_user, v_account
  FROM auth.users u JOIN public.profiles p ON p.user_id = u.id
  WHERE u.email = 'mobile.tester@urpio.test';
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Test user/workspace not found (run mobile-test-user.sql first); nothing changed.';
  END IF;

  -- A. Quick replies (feature 1): three text snippets + one interactive
  --    snippet (shown on mobile as "Web only").
  IF NOT EXISTS (SELECT 1 FROM public.quick_replies WHERE account_id = v_account AND title LIKE 'TEST %') THEN
    INSERT INTO public.quick_replies (account_id, user_id, title, kind, content_text, interactive_payload) VALUES
      (v_account, v_user, 'TEST Opening hours', 'text', 'We are open Monday to Friday, 9am to 6pm. We will reply as soon as we are back.', NULL),
      (v_account, v_user, 'TEST Shipping times', 'text', 'Orders usually ship within 2 business days. You will receive a tracking link by email.', NULL),
      (v_account, v_user, 'TEST Thanks', 'text', 'Thanks for reaching out! Is there anything else I can help you with?', NULL),
      (v_account, v_user, 'TEST Feedback buttons', 'interactive', NULL,
        '{"kind":"buttons","body":"How was your support experience today?","buttons":[{"id":"fb_good","title":"Great"},{"id":"fb_ok","title":"Okay"},{"id":"fb_bad","title":"Not good"}]}'::jsonb);
  END IF;

  -- B. Templates (feature 2): two APPROVED (one with {{1}}/{{2}} variables)
  --    + one PENDING, which must NOT be offered. Names follow Meta's rules.
  IF NOT EXISTS (SELECT 1 FROM public.message_templates WHERE account_id = v_account AND name LIKE 'test\_%') THEN
    INSERT INTO public.message_templates (account_id, user_id, name, category, language, body_text, footer_text, status) VALUES
      (v_account, v_user, 'test_order_ready', 'Utility', 'en_US',
        'Hi {{1}}, your order {{2}} is ready for pickup. Reply to this message if you have any questions.', 'URPIO test template', 'APPROVED'),
      (v_account, v_user, 'test_follow_up', 'Marketing', 'en_US',
        'Hello! We are following up on your recent enquiry. Reply YES if you would like us to contact you.', NULL, 'APPROVED'),
      (v_account, v_user, 'test_pending_promo', 'Marketing', 'en_US',
        'This template is still pending review and must not appear in the app.', NULL, 'PENDING');
  END IF;

  -- C. 24-hour window (feature 2): Marcus's only customer message moves to
  --    30 hours ago, so his conversation is OUTSIDE the service window.
  --    Priya's conversation stays inside it (recent messages).
  SELECT v.id INTO v_marcus_conv
  FROM public.conversations v JOIN public.contacts c ON c.id = v.contact_id
  WHERE v.account_id = v_account AND c.name = 'TEST Marcus Lee'
  LIMIT 1;
  IF v_marcus_conv IS NOT NULL THEN
    UPDATE public.messages
       SET created_at = now() - interval '30 hours'
     WHERE conversation_id = v_marcus_conv AND sender_type = 'customer'
       AND created_at > now() - interval '24 hours';
    UPDATE public.conversations
       SET last_inbound_at = now() - interval '30 hours',
           last_message_at = now() - interval '30 hours'
     WHERE id = v_marcus_conv;
  END IF;
END $$;
