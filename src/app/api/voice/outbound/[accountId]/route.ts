// POST /api/voice/outbound/<accountId>: the portal sends some templates itself
// (demo bookings). It logs each one here, so the chat shows what the customer got
// and later delivery ticks find the message. Safe to repeat, keyed on the wamid.
import { NextResponse } from 'next/server';

import { ContactError, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isUniqueViolation } from '@/lib/contacts/dedupe';
import { isSignedByPortal } from '@/lib/voice/connection';
import { normalizeCallPhone } from '@/lib/voice/results';

const MAX_BODY_CHARS = 64 * 1024;

const reply = (error: string, status: number) => NextResponse.json({ error }, { status });
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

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
    const phone = normalizeCallPhone(body?.phone);
    const wamid = text(body?.wamid);
    const content = text(body?.text);
    if (!phone || !wamid || !content) return reply('phone, wamid and text are required', 422);

    const db = supabaseAdmin();
    const userId = await resolveAuditUserId(db, accountId);
    const { id: contactId } = await findOrCreateContact(db, accountId, userId, {
      phone,
      name: text(body?.name) ?? undefined,
    });
    const conversationId = await conversationFor(accountId, userId, contactId);

    const { data: existing, error: lookupError } = await db
      .from('messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .eq('message_id', wamid)
      .limit(1);
    if (lookupError) throw lookupError;
    if (existing?.length) return NextResponse.json({ ok: true, duplicate: true });

    const now = new Date().toISOString();
    // `bot`, not `agent`: an automatic template isn't a person replying, so it must
    // not clear the chat from the reply queue.
    const { error: insertError } = await db.from('messages').insert({
      conversation_id: conversationId,
      sender_type: 'bot',
      content_type: 'template',
      content_text: content,
      template_name: text(body?.template),
      message_id: wamid,
      status: 'sent',
    });
    if (insertError) throw insertError;

    const { error: updateError } = await db
      .from('conversations')
      .update({ last_message_text: content, last_message_at: now })
      .eq('id', conversationId);
    if (updateError) throw updateError;

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ContactError && err.status === 400) return reply(err.message, 422);
    console.error('[voice/outbound] store failed:', err);
    return reply('Could not log the message', 500);
  }
}

async function conversationFor(accountId: string, userId: string, contactId: string) {
  const db = supabaseAdmin();
  const find = () =>
    db
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: true })
      .limit(1);

  const { data: found, error: findError } = await find();
  if (findError) throw findError;
  if (found?.length) return found[0].id as string;

  const { data: created, error: createError } = await db
    .from('conversations')
    .insert({ account_id: accountId, user_id: userId, contact_id: contactId })
    .select('id')
    .single();
  if (created) return created.id as string;
  if (!isUniqueViolation(createError)) throw createError;

  // A concurrent webhook created it first.
  const { data: raced, error: racedError } = await find();
  if (racedError || !raced?.length) throw racedError ?? new Error('Conversation not found');
  return raced[0].id as string;
}
