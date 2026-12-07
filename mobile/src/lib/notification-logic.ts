// Local-notification rules (import-free, unit-tested with `node --test`).
// Phase 5 / Feature 4 is LOCAL notifications only: the app shows a
// notification itself when a new customer message arrives over Supabase
// realtime. No push tokens, no remote push, no device registration.

/** Data attached to every message notification; read back when it is tapped. */
export const NOTIFICATION_KIND = 'urpio.message';

export type AppStateName = 'active' | 'background' | 'inactive' | 'unknown' | 'extension' | string;

export interface NotifyContext {
  senderType: string;
  conversationId: string;
  appState: AppStateName;
  /** The conversation currently open on screen, if any. */
  activeConversationId: string | null;
  enabled: boolean;
  permitted: boolean;
  signedIn: boolean;
}

/**
 * Notify for customer messages only, when the user wants and allows it —
 * but not for the chat they are looking at right now with the app open.
 */
export function shouldNotify(ctx: NotifyContext): boolean {
  if (!ctx.signedIn || !ctx.enabled || !ctx.permitted) return false;
  if (ctx.senderType !== 'customer') return false;
  if (!ctx.conversationId) return false;
  const viewingThisChat = ctx.appState === 'active' && ctx.activeConversationId === ctx.conversationId;
  return !viewingThisChat;
}

const MEDIA_LABEL: Record<string, string> = {
  image: '📷 Photo',
  video: '🎬 Video',
  audio: '🎤 Voice message',
  document: '📄 Document',
  location: '📍 Location',
  template: 'Template message',
  interactive: 'Reply',
};

const MAX_BODY = 140;

/** Title + body. With previews off, only the sender is revealed. */
export function notificationContent(input: {
  contactName: string;
  contentType: string;
  contentText?: string | null;
  showPreview: boolean;
}): { title: string; body: string } {
  const title = input.contactName.trim() || 'New customer';
  if (!input.showPreview) return { title, body: 'New message' };
  const text = (input.contentText ?? '').replace(/\s+/g, ' ').trim();
  const label = MEDIA_LABEL[input.contentType];
  let body: string;
  if (input.contentType === 'text' || !label) body = text || 'New message';
  else body = text ? `${label} · ${text}` : label;
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY - 1).trimEnd()}…`;
  return { title, body };
}

/** Stable identifier: re-delivery of the same message replaces, never duplicates. */
export function notificationIdentifier(messageId: string): string {
  return `msg-${messageId}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The conversation a tapped notification should open, or null. Only our own
 * message notifications with a well-formed id are accepted.
 */
export function parseNotificationTarget(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { kind, conversationId } = data as { kind?: unknown; conversationId?: unknown };
  if (kind !== NOTIFICATION_KIND) return null;
  return typeof conversationId === 'string' && UUID.test(conversationId) ? conversationId : null;
}

/**
 * How Android notification channels are handled:
 *  - 'custom':          create/use our own "Customer messages" channel
 *                       (development/production builds on Android).
 *  - 'expo-go-default': Expo Go on Android — channel APIs fail there with a
 *                       native NullPointerException (expo/expo#53907, open,
 *                       SDK 58). Don't call them and don't name a channel:
 *                       expo-notifications then uses its built-in
 *                       high-importance fallback channel.
 *  - 'not-android':     channels don't exist (iOS/web).
 */
export type ChannelMode = 'custom' | 'expo-go-default' | 'not-android';

export function notificationChannelMode(platform: string, runningInExpoGo: boolean): ChannelMode {
  if (platform !== 'android') return 'not-android';
  return runningInExpoGo ? 'expo-go-default' : 'custom';
}

/** A readable message for any thrown value (Error, string, native error object). */
export function describeError(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e.trim()) return e;
  if (e && typeof e === 'object') {
    const { message, code } = e as { message?: unknown; code?: unknown };
    if (typeof message === 'string' && message) return typeof code === 'string' ? `${message} (${code})` : message;
  }
  return 'Unknown error';
}

/**
 * Rejects if `promise` has not settled within `ms`, so a native call that
 * never answers cannot leave the UI spinning forever.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * A stable key for one tap (notification id + action + time), so the same
 * response is handled once even if it is delivered by both the launch path
 * and the live listener.
 */
export function responseKey(r: { identifier: string; actionIdentifier: string; date: number }): string {
  return `${r.identifier}|${r.actionIdentifier}|${r.date}`;
}

/** A short, privacy-safe description of notification data for logs. */
export function describeTapData(data: unknown): string {
  if (!data || typeof data !== 'object') return `no data (${data === null ? 'null' : typeof data})`;
  const keys = Object.keys(data as Record<string, unknown>);
  const kind = (data as { kind?: unknown }).kind;
  return `keys=[${keys.join(',')}] kind=${typeof kind === 'string' ? kind : typeof kind}`;
}

export type PermissionView = 'granted' | 'ask' | 'blocked';

/** What the Settings row should offer for a permission status. */
export function permissionView(status: { granted: boolean; canAskAgain: boolean }): PermissionView {
  if (status.granted) return 'granted';
  return status.canAskAgain ? 'ask' : 'blocked';
}
