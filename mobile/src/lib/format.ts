import type { Contact, Message } from './types';

const MINUTE = 60_000;
const DAY = 86_400_000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Inbox-style timestamp: "now", "14:05", "Yesterday", "Mon", "12 Mar". */
export function formatListTime(iso?: string | null, now = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (now.getTime() - date.getTime() < MINUTE) return 'now';

  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY);
  if (days <= 0) return formatClock(iso);
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: 'short' });
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Day separator label inside a conversation. */
export function formatDayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

export function isSameDay(a: string, b: string): boolean {
  return startOfDay(new Date(a)) === startOfDay(new Date(b));
}

export function contactDisplayName(contact?: Contact | null): string {
  if (!contact) return 'Unknown contact';
  return (
    contact.name?.trim() ||
    (contact.wa_username ? `@${contact.wa_username}` : '') ||
    contact.phone ||
    'Unknown contact'
  );
}

export function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '#';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Stable accent colour per name, for avatars without a photo. */
const AVATAR_COLORS = ['#7C3AED', '#2563EB', '#0891B2', '#059669', '#D97706', '#DB2777', '#4F46E5', '#0D9488'];
export function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/** What a bubble shows for non-text messages the app does not render yet. */
export function messagePreview(message: Pick<Message, 'content_type' | 'content_text' | 'template_name'>): string {
  if (message.content_text?.trim()) return message.content_text;
  switch (message.content_type) {
    case 'image':
      return '📷 Photo';
    case 'video':
      return '🎬 Video';
    case 'audio':
      return '🎤 Voice message';
    case 'document':
      return '📄 Document';
    case 'location':
      return '📍 Location';
    case 'template':
      return message.template_name ? `Template · ${message.template_name}` : 'Template message';
    default:
      return 'Message';
  }
}
