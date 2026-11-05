#!/usr/bin/env node
// Links an account to the voice portal: makes a new signing secret (replacing any
// old one) and prints what to set on that organization in the portal.
//   node --env-file=.env.local scripts/connect-voice.mjs <owner-email>
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const [email] = process.argv.slice(2);
const site = process.env.NEXT_PUBLIC_SITE_URL;
if (!email || !site) {
  console.error("Usage: connect-voice.mjs <owner-email> (NEXT_PUBLIC_SITE_URL must be set)");
  process.exit(1);
}

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);
const { data: owner, error } = await admin
  .from("profiles")
  .select("account_id")
  .eq("email", email)
  .eq("account_role", "owner")
  .maybeSingle();
if (error || !owner?.account_id) {
  console.error("No account owned by", email, error?.message ?? "");
  process.exit(1);
}

const secret = randomBytes(32).toString("hex");
const { error: saveError } = await admin
  .from("voice_connections")
  .upsert({ account_id: owner.account_id, signing_secret: secret });
if (saveError) {
  console.error("Could not save the secret:", saveError.message);
  process.exit(1);
}

console.log(`Portal webhookUrl: ${site.replace(/\/$/, "")}/api/voice/results/${owner.account_id}
Portal webhookSecret: ${secret}`);
