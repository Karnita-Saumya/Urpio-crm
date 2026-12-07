-- ============================================================================
-- LOCAL-ONLY Phase 5 Feature 3 test data: three INBOUND media messages from
-- the fictional "TEST Priya Sharma", pointing at the files uploaded by
-- upload-test-media.mjs. Run that script first.
--
--   npx supabase db query --local --file supabase/local-test-seed/phase5-media-messages.sql
--
-- URLs use the loopback host (127.0.0.1), the way the web app / webhook store
-- public chat-media URLs in local development, so the app's host rewrite is
-- exercised too. Also refreshes Priya's 24-hour window (as a real inbound
-- message would). One transaction; skipped if already present. No schema
-- changes, no WhatsApp/Meta calls.
-- ============================================================================
DO $$
DECLARE
  v_account UUID;
  v_conv    UUID;
  v_base    TEXT;
BEGIN
  SELECT p.account_id INTO v_account
  FROM auth.users u JOIN public.profiles p ON p.user_id = u.id
  WHERE u.email = 'mobile.tester@urpio.test';
  SELECT v.id INTO v_conv
  FROM public.conversations v JOIN public.contacts c ON c.id = v.contact_id
  WHERE v.account_id = v_account AND c.name = 'TEST Priya Sharma'
  ORDER BY v.created_at DESC LIMIT 1;
  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'Test conversation not found (run mobile-test-user.sql first); nothing changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = v_conv AND content_text LIKE 'TEST media%') THEN
    RAISE NOTICE 'Media test messages already present; nothing changed.';
    RETURN;
  END IF;

  v_base := 'http://127.0.0.1:54321/storage/v1/object/public/chat-media/account-' || v_account || '/test-media/';

  INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text, media_url, media_type, status, created_at) VALUES
    (v_conv, 'customer', 'image',    'TEST media: photo of the damaged box', v_base || 'test-image.png',    'image/png',       'delivered', now() - interval '3 minutes'),
    (v_conv, 'customer', 'video',    'TEST media: short video',              v_base || 'test-video.mp4',    'video/mp4',       'delivered', now() - interval '2 minutes'),
    (v_conv, 'customer', 'document', 'TEST media: test-document.pdf',        v_base || 'test-document.pdf', 'application/pdf', 'delivered', now() - interval '1 minute');

  UPDATE public.conversations
     SET last_message_text = 'TEST media: test-document.pdf',
         last_message_at   = now() - interval '1 minute',
         last_inbound_at   = now() - interval '1 minute',
         unread_count      = COALESCE(unread_count, 0) + 3
   WHERE id = v_conv;
END $$;
