import { createHmac, timingSafeEqual } from 'node:crypto';

import type { AccountRole } from '@/lib/auth/roles';
import { isUuid } from '@/lib/api/v1/pagination';

/**
 * Single sign-on from the urpio.com portal. The portal is where customers log in; its "CRM"
 * link sends them to /auth/portal?token=<pass>. The pass is
 *   base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload part, account secret))
 * signed with the same per-account secret as the voice results (voice_connections).
 * Built by markos-projects/src/lib/crm.ts (crmSsoUrl).
 */
export interface PortalPass {
  v: 1;
  account_id: string;
  email: string;
  name: string;
  role: 'owner' | 'admin' | 'member';
  issued_at: string;
  nonce: string;
  next: string;
}

/** A pass is good for one minute (plus a little clock drift). */
export const PASS_MAX_AGE_MS = 60_000;
const CLOCK_SKEW_MS = 10_000;

/** Reads the pass without trusting it. Null when it isn't shaped like a pass. */
export function readPass(token: string | null): { pass: PortalPass; body: string; sig: string } | null {
  if (!token || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const p = raw as Partial<PortalPass> | null;
  if (
    !p || p.v !== 1 ||
    typeof p.account_id !== 'string' || !isUuid(p.account_id) ||
    typeof p.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(p.email) || p.email.length > 320 ||
    typeof p.name !== 'string' || p.name.length > 200 ||
    (p.role !== 'owner' && p.role !== 'admin' && p.role !== 'member') ||
    typeof p.issued_at !== 'string' ||
    typeof p.nonce !== 'string' || p.nonce.length < 16 || p.nonce.length > 128 ||
    typeof p.next !== 'string'
  ) {
    return null;
  }
  return { pass: { ...(p as PortalPass), email: p.email.trim().toLowerCase() }, body, sig };
}

export function isPassSigned(body: string, sig: string, secret: string): boolean {
  const want = createHmac('sha256', secret).update(body).digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, 'base64url');
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

export function isPassFresh(issuedAt: string, now = Date.now()): boolean {
  const t = Date.parse(issuedAt);
  if (Number.isNaN(t)) return false;
  return t <= now + CLOCK_SKEW_MS && now - t <= PASS_MAX_AGE_MS;
}

/**
 * CRM role for a portal user who doesn't have a CRM login yet. The CRM account already has
 * its one owner, so portal owners and admins come in as admins and members as agents.
 */
export function crmRoleFor(portalRole: PortalPass['role']): Exclude<AccountRole, 'owner'> {
  return portalRole === 'member' ? 'agent' : 'admin';
}
