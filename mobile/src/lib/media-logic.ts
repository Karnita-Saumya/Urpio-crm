// Media rules (import-free, unit-tested with `node --test`).
//
// Mirrors the web app so uploads land exactly where its storage RLS expects:
//  - allowed types:  src/components/inbox/message-composer.tsx PICKER_ACCEPT
//                    (= the chat-media bucket allow-list, migration 023/039)
//  - size limits:    src/lib/storage/upload-media.ts MEDIA_MAX_BYTES(_BY_KIND)
//  - object path:    upload-media.ts buildMediaPath (account-<id>/<ts>-<name>.<ext>)
//  - caption rule:   message-thread.tsx handleSendMedia (documents fall back
//                    to the filename; audio carries no caption)

export type MediaKind = 'image' | 'video' | 'document' | 'audio';
export type PickableKind = 'image' | 'video' | 'document';

export const CHAT_MEDIA_BUCKET = 'chat-media';
const MB = 1024 * 1024;
/** Bucket file_size_limit (migration 023). */
export const MEDIA_MAX_BYTES = 16 * MB;
/** Meta's per-kind caps, enforced before upload (same as the web). */
export const MEDIA_MAX_BYTES_BY_KIND: Record<MediaKind, number> = {
  image: 5 * MB,
  video: 16 * MB,
  audio: 16 * MB,
  document: 16 * MB,
};

export const ALLOWED_MIME: Record<PickableKind, readonly string[]> = {
  image: ['image/png', 'image/jpeg', 'image/webp'],
  video: ['video/mp4', 'video/3gpp'],
  document: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
  ],
};

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  '3gp': 'video/3gpp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
};

/** The picker's MIME type, else one inferred from the file extension. */
export function resolveMime(mime: string | null | undefined, fileName: string): string {
  const clean = (mime ?? '').toLowerCase().split(';')[0].trim();
  if (clean && clean !== 'application/octet-stream') return clean === 'image/jpg' ? 'image/jpeg' : clean;
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '';
  return EXT_MIME[ext] ?? (clean || 'application/octet-stream');
}

export function kindForMime(mime: string): MediaKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

export function formatBytes(bytes: number): string {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** A user-facing reason the file cannot be sent, or null when it is fine. */
export function validateAttachment(file: { kind: PickableKind; mime: string; size?: number | null }): string | null {
  if (!ALLOWED_MIME[file.kind].includes(file.mime)) {
    const allowed =
      file.kind === 'image' ? 'JPEG, PNG or WebP' : file.kind === 'video' ? 'MP4 or 3GP' : 'PDF, Word, Excel, PowerPoint or text';
    return `This ${file.kind} type (${file.mime}) can't be sent on WhatsApp. Use ${allowed}.`;
  }
  const max = MEDIA_MAX_BYTES_BY_KIND[file.kind];
  if (typeof file.size === 'number' && file.size > max) {
    return `This ${file.kind} is ${formatBytes(file.size)}. The limit for ${file.kind}s is ${Math.round(max / MB)} MB.`;
  }
  return null;
}

/** Same as the web's buildMediaPath: `account-<id>/<timestamp>-<safe name>.<ext>`. */
export function buildMediaPath(accountId: string, fileName: string, now: number = Date.now()): string {
  const hasExt = /\.[^.]+$/.test(fileName);
  const ext = hasExt ? (fileName.split('.').pop() as string).toLowerCase() : 'bin';
  const safeBase =
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 40) || 'file';
  return `account-${accountId}/${now}-${safeBase}.${ext}`;
}

/** `content_text` for a media send (web rule). */
export function mediaContentText(kind: MediaKind, caption: string, fileName: string): string | undefined {
  const c = caption.trim();
  if (kind === 'audio') return undefined;
  if (kind === 'document') return c || fileName || 'Document';
  return c || undefined;
}

const PROXY_PREFIX = '/api/whatsapp/media/';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1']);

export interface MediaSource {
  uri: string;
  /** True ONLY for our own auth-gated media proxy: send the user's token. */
  auth: boolean;
}

/**
 * Where the app should load a `messages.media_url` from.
 *  - `/api/whatsapp/media/<id>` (inbound, auth-gated) → the CRM API, with auth.
 *  - public chat-media URLs → as-is, no auth. A loopback host (saved by the
 *    web app or webhook in local development) is rebased onto the Supabase URL
 *    the phone uses, since "localhost" on a phone is the phone itself.
 *  - local picker files (file:// / content://) → as-is.
 * The token is never attached to any other host.
 */
export function resolveMediaSource(
  url: string | null | undefined,
  config: { apiUrl: string; supabaseUrl: string },
): MediaSource | null {
  if (!url) return null;
  if (url.startsWith(PROXY_PREFIX)) {
    return config.apiUrl ? { uri: `${config.apiUrl}${url}`, auth: true } : null;
  }
  if (/^(file|content):/i.test(url)) return { uri: url, auth: false };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (LOOPBACK.has(parsed.hostname) && parsed.pathname.startsWith('/storage/v1/object/public/') && config.supabaseUrl) {
    try {
      const base = new URL(config.supabaseUrl);
      return { uri: `${base.origin}${parsed.pathname}${parsed.search}`, auth: false };
    } catch {
      return { uri: url, auth: false };
    }
  }
  return { uri: url, auth: false };
}

/** A file chosen in the image or document picker, normalised. */
export interface PickedFile {
  uri: string;
  name: string;
  mime: string;
  size?: number;
  kind: PickableKind;
}

function nameFromUri(uri: string, fallback: string): string {
  const last = decodeURIComponent(uri.split('?')[0].split('/').pop() ?? '');
  return /\.[^.]+$/.test(last) ? last : fallback;
}

/** From an expo-image-picker asset (`type` 'image' | 'video'). */
export function pickedFromImageAsset(asset: {
  uri: string;
  type?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
}): PickedFile {
  const isVideo = asset.type === 'video' || !!asset.mimeType?.startsWith('video/');
  const name = asset.fileName || nameFromUri(asset.uri, isVideo ? 'video.mp4' : 'photo.jpg');
  const mime = resolveMime(asset.mimeType, name);
  return { uri: asset.uri, name, mime, size: asset.fileSize ?? undefined, kind: isVideo ? 'video' : 'image' };
}

/** From an expo-document-picker asset. Images/videos picked as files keep their real kind. */
export function pickedFromDocumentAsset(asset: { uri: string; name?: string | null; mimeType?: string | null; size?: number | null }): PickedFile {
  const name = asset.name || nameFromUri(asset.uri, 'document');
  const mime = resolveMime(asset.mimeType, name);
  const kind = kindForMime(mime);
  return { uri: asset.uri, name, mime, size: asset.size ?? undefined, kind: kind === 'audio' ? 'document' : kind };
}

/** Readable file name from a storage URL (`…/1700000000-report.pdf` → `report.pdf`). */
export function fileNameFromUrl(url: string | null | undefined): string {
  if (!url) return 'Document';
  const last = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '');
  return last.replace(/^\d{10,}-/, '') || 'Document';
}
