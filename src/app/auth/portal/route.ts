// ============================================================
// GET /auth/portal?token=<pass>   (Urpio fork)
//
// Single sign-on from the urpio.com portal, which is where customers log in. The portal's
// "CRM" link signs a one-minute, single-use pass for the logged-in user (src/lib/auth/portal-sso.ts).
// Here we check it, give the user a CRM login if they don't have one yet, put them in the
// account the pass names (through the normal invitation redeem, so its safety checks apply),
// and start a session the same way /auth/callback does.
// ============================================================

import { randomBytes } from 'node:crypto';

import { generateInviteToken } from '@/lib/auth/invitations';
import { relativeRedirect, safeNextPath } from '@/lib/auth/callback';
import { crmRoleFor, isPassFresh, isPassSigned, readPass } from '@/lib/auth/portal-sso';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { checkRateLimit, getClientIp, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type Failure = 'portal_invalid' | 'portal_expired' | 'portal_other_account' | 'portal_failed';
const fail = (reason: Failure) => relativeRedirect(`/login?error=${reason}`);

export async function GET(request: Request) {
  const limit = checkRateLimit(`portal-sso:${getClientIp(request)}`, RATE_LIMITS.invitationRedeem);
  if (!limit.success) return rateLimitResponse(limit);

  const read = readPass(new URL(request.url).searchParams.get('token'));
  if (!read) return fail('portal_invalid');
  const { pass, body, sig } = read;
  if (!isPassFresh(pass.issued_at)) return fail('portal_expired');

  const admin = supabaseAdmin();
  const { data: conn, error: connError } = await admin
    .from('voice_connections')
    .select('signing_secret')
    .eq('account_id', pass.account_id)
    .maybeSingle();
  if (connError) {
    console.error('[portal-sso] secret lookup failed:', connError.message);
    return fail('portal_failed');
  }
  if (!conn || !isPassSigned(body, sig, conn.signing_secret)) return fail('portal_invalid');

  // Single use: a replayed pass hits the primary key.
  const { error: nonceError } = await admin
    .from('portal_sso_nonces')
    .insert({ nonce: pass.nonce, account_id: pass.account_id });
  if (nonceError) {
    if (nonceError.code === '23505') return fail('portal_expired');
    console.error('[portal-sso] nonce insert failed:', nonceError.message);
    return fail('portal_failed');
  }

  const findProfile = async () => {
    const { data, error } = await admin
      .from('profiles')
      .select('user_id, account_id')
      .eq('email', pass.email)
      .limit(1);
    if (error) throw error;
    return (data?.[0] ?? null) as { user_id: string; account_id: string | null } | null;
  };

  try {
    let profile = await findProfile();
    if (!profile) {
      // The password is never shown; this person signs in through the portal.
      const { error } = await admin.auth.admin.createUser({
        email: pass.email,
        password: randomBytes(24).toString('base64url'),
        email_confirm: true,
        user_metadata: { full_name: pass.name || pass.email },
      });
      if (error) throw error;
      profile = await findProfile();
      if (!profile) throw new Error('profile missing after createUser');
    }

    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: pass.email,
    });
    if (linkError) throw linkError;

    const supabase = await createClient();
    const { error: otpError } = await supabase.auth.verifyOtp({
      type: 'magiclink',
      token_hash: link.properties.hashed_token,
    });
    if (otpError) throw otpError;

    if (profile.account_id !== pass.account_id) {
      // Join through a fresh invitation so redeem_invitation's checks apply: it refuses if the
      // user's own account has data or other members.
      const invite = generateInviteToken();
      const { error: invError } = await admin.from('account_invitations').insert({
        account_id: pass.account_id,
        token_hash: invite.hash,
        role: crmRoleFor(pass.role),
        label: 'Urpio portal sign-in',
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      });
      if (invError) throw invError;
      const { error: redeemError } = await supabase.rpc('redeem_invitation', {
        p_token_hash: invite.hash,
      });
      if (redeemError) {
        await admin.from('account_invitations').delete().eq('token_hash', invite.hash);
        await supabase.auth.signOut();
        console.warn('[portal-sso] could not join account:', redeemError.message);
        return fail('portal_other_account');
      }
    }
  } catch (e) {
    console.error('[portal-sso] sign-in failed:', (e as Error).message);
    return fail('portal_failed');
  }

  return relativeRedirect(safeNextPath(pass.next));
}
