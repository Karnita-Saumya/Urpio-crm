#!/usr/bin/env node
// Creates a login plus its own account, with the user as owner. Public signup
// is off, so this is how an account starts. Prints a one-time password.
//   node --env-file=.env.local scripts/create-owner.mjs <email> "<full name>" "<account name>"
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const [email, fullName, accountName] = process.argv.slice(2);
if (!email || !fullName || !accountName) {
  console.error('Usage: create-owner.mjs <email> "<full name>" "<account name>"');
  process.exit(1);
}

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);
const password = randomBytes(12).toString("base64url");
const { data, error } = await admin.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { full_name: fullName },
});
if (error) {
  console.error("Could not create user:", error.message);
  process.exit(1);
}
// The handle_new_user trigger has already made the account; it only needs its name.
const { error: nameError } = await admin
  .from("accounts")
  .update({ name: accountName })
  .eq("owner_user_id", data.user.id);
if (nameError) console.error("User created, but account not renamed:", nameError.message);

console.log(`Owner created: ${email}\nAccount: ${accountName}\nOne-time password: ${password}`);
