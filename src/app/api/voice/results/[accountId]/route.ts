// POST /api/voice/results/<accountId>: the urpio.com portal delivers each finished
// call here, signed with the account's secret. Safe to repeat: the portal retries
// any non-2xx, and every write below gives the same result the second time.
import { NextResponse } from 'next/server';

import { ContactError, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isSignedByPortal } from '@/lib/voice/connection';
import { parseVoiceResult } from '@/lib/voice/results';

const MAX_BODY_CHARS = 256 * 1024;

const reply = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  const { accountId } = await params;
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return reply('Payload too large', 413);

  // Same answer for an unknown account and a bad signature.
  try {
    if (!(await isSignedByPortal(accountId, raw, request.headers.get('x-markos-signature')))) {
      return reply('Unauthorized', 401);
    }
  } catch (err) {
    console.error('[voice/results] connection lookup failed:', err);
    return reply('Could not store the call', 500);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply('Body must be JSON', 400);
  }
  const call =
    body && typeof body === 'object' && !Array.isArray(body)
      ? parseVoiceResult(body as Record<string, unknown>)
      : null;
  if (!call) return reply('call_id and a valid phone are required', 422);

  const db = supabaseAdmin();
  try {
    const auditUserId = await resolveAuditUserId(db, accountId);
    const { id: contactId } = await findOrCreateContact(db, accountId, auditUserId, {
      phone: call.phone,
      name: call.name,
      email: call.email,
    });

    const { error: callError } = await db.from('voice_calls').upsert(
      {
        account_id: accountId,
        contact_id: contactId,
        external_call_id: call.callId,
        agent_name: call.agentName,
        disposition: call.disposition,
        tags: call.tags,
        duration_seconds: call.durationSeconds,
        recording_url: call.recordingUrl,
        transcript_url: call.transcriptUrl,
        results: call.results,
        called_at: call.calledAt,
      },
      { onConflict: 'account_id,external_call_id' },
    );
    if (callError) throw callError;

    await saveToCustomFields(db, accountId, contactId, call.results);
    return NextResponse.json({ ok: true, contact_id: contactId });
  } catch (err) {
    if (err instanceof ContactError && err.status === 400) return reply(err.message, 422);
    console.error('[voice/results] store failed:', err);
    return reply('Could not store the call', 500);
  }
}

// An extracted answer lands in a custom field of the same name, so the account
// chooses what it wants to filter on by creating that field. Blank answers never
// reach here, so a call can't wipe a value someone typed in.
async function saveToCustomFields(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  contactId: string,
  results: Record<string, string>,
) {
  if (Object.keys(results).length === 0) return;
  const { data: fields, error } = await db
    .from('custom_fields')
    .select('id, field_name')
    .eq('account_id', accountId);
  if (error) throw error;

  const answers = new Map(Object.entries(results).map(([k, v]) => [k.toLowerCase(), v]));
  const rows = (fields ?? []).flatMap((field) => {
    const value = answers.get(String(field.field_name).trim().toLowerCase());
    return value ? [{ contact_id: contactId, custom_field_id: field.id, value }] : [];
  });
  if (rows.length === 0) return;

  const { error: writeError } = await db
    .from('contact_custom_values')
    .upsert(rows, { onConflict: 'contact_id,custom_field_id' });
  if (writeError) throw writeError;
}
