// LOCAL-ONLY test helper (Phase 5, Feature 3): uploads three fictional test
// files to the local `chat-media` bucket, in the mobile tester's own
// workspace folder, AS the mobile tester — the same path, credentials and
// RLS the app uses. No service-role key. No WhatsApp/Meta calls.
//
//   node supabase/local-test-seed/upload-test-media.mjs
//
// Reads the LOCAL Supabase URL + anon key from mobile/.env (never printed).
// Refuses to run against anything that is not a private/local address.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  readFileSync(join(here, '..', '..', 'mobile', '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const SUPABASE_URL = env.EXPO_PUBLIC_SUPABASE_URL;
const ANON = env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const host = new URL(SUPABASE_URL).hostname;
if (!/^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(host)) {
  throw new Error(`Refusing to run: ${host} is not a local/private address.`);
}

const EMAIL = 'mobile.tester@urpio.test';
const PASSWORD = 'UrpioTest!2026'; // fictional local test account (mobile-test-user.sql)

const auth = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: ANON, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!auth.ok) throw new Error(`Sign-in failed (${auth.status})`);
const { access_token: token, user } = await auth.json();

const prof = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=account_id&user_id=eq.${user.id}`, {
  headers: { apikey: ANON, Authorization: `Bearer ${token}` },
});
const [{ account_id: accountId }] = await prof.json();

const files = [
  ['test-image.png', 'image/png'],
  ['test-video.mp4', 'video/mp4'],
  ['test-document.pdf', 'application/pdf'],
];
for (const [name, type] of files) {
  const path = `account-${accountId}/test-media/${name}`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/chat-media/${path}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': type, 'x-upsert': 'true' },
    body: readFileSync(join(here, 'media', name)),
  });
  console.log(`${name}: HTTP ${res.status}${res.ok ? '' : ' ' + (await res.text())}`);
}
console.log(`uploaded under chat-media/account-${accountId}/test-media/`);
