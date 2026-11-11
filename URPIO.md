# Urpio WhatsApp: fork of wacrm

Urpio's WhatsApp-first CRM: one contact record fed by voice results, WhatsApp and (later)
IMart. The urpio.com portal stays the master for organizations, billing and the wallet. Fork of
`ArnasDon/wacrm` (MIT). Branch `urpio`; remote `upstream` is the original repo. Keep changes
small so upstream merges stay easy. AGENTS.md and the README describe the base app.

## What differs from upstream
- **Signup is invite-only.** `/signup` needs `?invite=`; `POST /api/invitations/[token]/signup`
  checks the invite and creates the user with the service role. First owners come from
  `scripts/create-owner.mjs`.
- **Branding:** user-visible "wacrm" text is "Urpio". Internal keys (storage keys, API key
  prefixes, webhook headers) keep the old name on purpose.
- **Voice results.** `POST /api/voice/results/<accountId>` takes the portal's finished-call
  webhook (`markos-projects/src/lib/forward.ts`), checks `X-MarkOS-Signature` against the account's
  secret in `voice_connections`, finds or creates the contact by phone and stores one `voice_calls`
  row per call (Calls tab on the contact). An extracted answer also fills a custom field with the
  same name, if the account has created one. `scripts/connect-voice.mjs <owner-email>` makes the
  secret and prints the URL and secret to set on that organization in the portal.

- **Urpio's own number.** Meta posts to the portal, which forwards each event to `/api/whatsapp/webhook`
  here (same Meta app secret). Templates the portal sends are logged through
  `POST /api/voice/outbound/<accountId>`, as `bot` messages so they don't count as replies.

- **Paid add-ons per account.** `account_features` (migration 061) holds `whatsapp` and `imart`;
  no row means basic CRM only. The portal sets them with a signed `POST /api/portal/features/<accountId>`
  (same secret as voice results, body must carry a fresh `issued_at`). Without WhatsApp, the sidebar
  shows Inbox, Broadcasts, Automations, Flows and AI agents with a lock, those pages show an unlock
  page (perks, price, a WhatsApp button to Urpio), and every
  send or WhatsApp setup change fails with 403 through `requireWhatsApp` (`src/lib/features.ts`).
  Inbound messages are still stored, so nothing is lost if the add-on lapses. `features.test.ts`
  fails if a new file loads WhatsApp credentials without the check. Tests treat every account as
  having all add-ons (`src/test/addons-on.ts`).
- **Sign-in from the portal (single sign-on).** Customers log in on urpio.com/app. Its CRM link
  (`/app/crm/open`, `markos-projects/src/lib/crm.ts` `crmSsoUrl`) sends a one-minute, single-use pass to
  `GET /auth/portal`, signed with the account's voice secret. The CRM checks it
  (`src/lib/auth/portal-sso.ts`, nonces in `portal_sso_nonces`, migration 062), creates a login
  if the email has none, joins it to the account through `redeem_invitation` (portal owner/admin →
  admin, member → agent; never a second owner) and starts the session. The login page leads with
  "Continue with Urpio"; password login stays as a fallback. The sidebar's "Voice campaigns" link
  goes back to the portal. Signing out of one app doesn't sign you out of the other.
- **Marketplace names.** The CRM never names the lead marketplaces: it says IMart, JDial and TIndia
  (keys `imart`, `jdial`, `tindia`), in the UI, code and database alike.

## Setting up a Supabase project
1. Create the project in the Mumbai region on a **paid** plan (a Free project pauses when idle, and
   the old Abana Club one was lost) and copy the URL, anon key and service-role key.
2. Authentication → Sign In / Providers: turn **off** "Allow new users to sign up". Without this,
   anyone holding the public anon key can still sign up directly.
3. Authentication → URL Configuration: set the Site URL and add `<site>/auth/callback` to the
   redirect URLs, so password-reset links return here (docs/auth-emails.md).
4. Apply `supabase/migrations/*.sql` in order, with `supabase db push` or the SQL editor.
5. Fill `.env.local` from `.env.local.example`, then create the owner:
   `node --env-file=.env.local scripts/create-owner.mjs <email> "<name>" "Urpio"`

## Known limits to test in the trial
- The broadcast wizard sends batches of 10 from the browser, so a large send depends on the tab
  staying open; it can be resumed.
- The rate limiter is in memory, so run a single instance.
- Needs Node 22.12+; Atlas (65.20.83.27) has Node 20.
