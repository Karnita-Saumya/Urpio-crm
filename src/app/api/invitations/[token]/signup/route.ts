// ============================================================
// POST /api/invitations/[token]/signup   (Urpio fork)
//
// Public signup is switched off in Supabase, so an invited teammate
// gets their login here instead: the invite is checked first, then the
// user is created with the service role. Holding the link stands in
// for the confirmation email. /join/<token> still does the redeem.
// ============================================================

import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/automations/admin-client";
import { hashInviteToken } from "@/lib/auth/invitations";
import { getT } from "@/lib/i18n/translate";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";

const t = getT("Api");
const MIN_PASSWORD_LENGTH = 8;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const limit = checkRateLimit(
    `invite-signup:${getClientIp(request)}`,
    RATE_LIMITS.invitationRedeem,
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
    password?: unknown;
    fullName?: unknown;
  } | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  if (!email || password.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: t("invitations.signupInvalid", { min: MIN_PASSWORD_LENGTH }) },
      { status: 400 },
    );
  }

  // peek_invitation is granted to anon/authenticated, not the service role.
  const supabase = await createClient();
  const { data: peek, error: peekError } = await supabase.rpc("peek_invitation", {
    p_token_hash: hashInviteToken(token),
  });
  if (peekError) {
    console.error("[invite-signup] peek failed:", peekError);
    return NextResponse.json({ error: t("invitations.signupFailed") }, { status: 500 });
  }
  if (!(peek as { ok?: boolean } | null)?.ok) {
    return NextResponse.json({ error: t("invitations.signupInviteInvalid") }, { status: 403 });
  }

  const { error } = await supabaseAdmin().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) {
    if (error.code === "email_exists") {
      return NextResponse.json({ error: t("invitations.signupEmailTaken") }, { status: 409 });
    }
    console.error("[invite-signup] createUser failed:", error);
    return NextResponse.json({ error: t("invitations.signupFailed") }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
