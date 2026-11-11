// POST /api/portal/features/<accountId>: the urpio.com portal (master for billing) sets
// which paid add-ons this account has. Signed with the account's portal secret, the
// same one voice results use. Body: { whatsapp: boolean, imart: boolean, issued_at }.
import { NextResponse } from 'next/server';

import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isSignedByPortal } from '@/lib/voice/connection';

const MAX_BODY_CHARS = 4 * 1024;
/** A signed body is only good for a few minutes, so an old one can't be replayed. */
const MAX_AGE_MS = 5 * 60_000;

const reply = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  const { accountId } = await params;
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return reply('Payload too large', 413);

  try {
    if (!(await isSignedByPortal(accountId, raw, request.headers.get('x-markos-signature')))) {
      return reply('Unauthorized', 401);
    }

    let body: Record<string, unknown> | null = null;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply('Body must be JSON', 400);
    }
    if (typeof body?.whatsapp !== 'boolean' || typeof body?.imart !== 'boolean') {
      return reply('whatsapp and imart must be true or false', 422);
    }
    const issued = Date.parse(String(body.issued_at ?? ''));
    if (!Number.isFinite(issued) || Math.abs(Date.now() - issued) > MAX_AGE_MS) {
      return reply('issued_at missing or too old', 422);
    }

    const features = { whatsapp: body.whatsapp, imart: body.imart };
    const { error } = await supabaseAdmin()
      .from('account_features')
      .upsert(
        { account_id: accountId, ...features, updated_at: new Date().toISOString() },
        { onConflict: 'account_id' },
      );
    if (error) throw error;
    return NextResponse.json({ ok: true, features });
  } catch (err) {
    console.error('[portal/features] failed:', err);
    return reply('Could not save', 500);
  }
}
