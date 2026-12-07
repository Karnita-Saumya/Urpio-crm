import { env } from './env';
import type { QuickReply } from './quick-reply-logic';
import type { TemplateSendPayload } from './template-logic';
import { supabase } from './supabase';

// Calls to the CRM's Next.js API. The app cannot write messages itself
// (since migration 064, only the server does), so sending goes through
// POST /api/whatsapp/send, the same endpoint the web inbox uses. The user's
// access token goes in an `Authorization: Bearer` header; the server
// verifies it and applies the same role and account checks as on the web.

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function accessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError('You are signed out. Please sign in again.', 401);
  return token;
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  if (!env.apiUrl) throw new ApiError('EXPO_PUBLIC_API_URL is not configured.', 0);
  const token = await accessToken();

  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        Authorization: `Bearer ${token}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Could not reach the URPIO server. Check your connection.', 0);
  }

  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    throw new ApiError(json?.error || `Request failed (${res.status})`, res.status);
  }
  return json as T;
}

const post = <T,>(path: string, body: unknown) => request<T>('POST', path, body);
const get = <T,>(path: string) => request<T>('GET', path);

/** The account's saved quick replies (same endpoint and permissions as the web composer). */
export async function fetchQuickReplies(): Promise<QuickReply[]> {
  const res = await get<{ quick_replies?: QuickReply[] }>('/api/quick-replies');
  return res.quick_replies ?? [];
}

type SendResult = { success?: boolean; message_id?: string; whatsapp_message_id?: string };

/**
 * Send an approved template, with the same body as the web composer. Target an
 * existing thread by `conversationId`, or start one from a contact by
 * `contactId` (the route finds or creates the conversation).
 */
export function sendTemplateMessage(
  target: { conversationId: string } | { contactId: string },
  payload: TemplateSendPayload,
) {
  return post<SendResult>('/api/whatsapp/send', {
    ...('conversationId' in target ? { conversation_id: target.conversationId } : { contact_id: target.contactId }),
    ...payload,
  });
}

/** Send uploaded media, with the same body as the web composer's media send. */
export function sendMediaMessage(
  conversationId: string,
  media: { kind: 'image' | 'video' | 'document'; mediaUrl: string; contentText?: string; filename: string },
) {
  return post<SendResult>('/api/whatsapp/send', {
    conversation_id: conversationId,
    message_type: media.kind,
    media_url: media.mediaUrl,
    content_text: media.contentText,
    filename: media.filename,
  });
}

export function sendTextMessage(conversationId: string, text: string) {
  // `message_id` is the saved `messages` row id.
  return post<{ success?: boolean; message_id?: string; whatsapp_message_id?: string }>('/api/whatsapp/send', {
    conversation_id: conversationId,
    message_type: 'text',
    content_text: text,
  });
}
