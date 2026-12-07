import { env } from './env';
import { buildMediaPath, CHAT_MEDIA_BUCKET } from './media-logic';
import { supabase } from './supabase';

// Uploads a picked file to the existing `chat-media` bucket, exactly where
// the web composer puts it (src/lib/storage/upload-media.ts):
//   chat-media/account-<account_id>/<timestamp>-<name>.<ext>
// The bucket's RLS (migrations 023/055) only lets owner/admin/agent members
// write under their own `account-<id>` folder; the 16 MB limit and MIME
// allow-list are enforced by Storage itself as well as checked beforehand.
//
// XMLHttpRequest is used instead of supabase-js `upload()` only because it
// reports upload progress. It sends the same credentials supabase-js would:
// the anon key + the signed-in user's JWT. No service key is involved.

export interface UploadableFile {
  uri: string;
  name: string;
  mime: string;
}

export interface UploadResult {
  path: string;
  publicUrl: string;
}

export interface UploadHandle {
  promise: Promise<UploadResult>;
  abort: () => void;
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly aborted = false,
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

function storageErrorMessage(status: number, body: string): string {
  let detail = '';
  try {
    const json = JSON.parse(body) as { message?: string; error?: string };
    detail = json.message || json.error || '';
  } catch {
    /* not JSON */
  }
  if (status === 413 || /maximum allowed size|too large/i.test(detail)) return 'The file is larger than the 16 MB limit.';
  if (status === 415 || /mime type/i.test(detail)) return "This file type can't be uploaded.";
  if (status === 401 || status === 403 || /row-level security|unauthorized/i.test(detail)) {
    return 'You do not have permission to upload files in this workspace.';
  }
  return detail || `Upload failed (${status}).`;
}

export function uploadChatMedia(
  file: UploadableFile,
  accountId: string,
  onProgress?: (fraction: number) => void,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  let aborted = false;

  const promise = (async () => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new UploadError('You are signed out. Please sign in again.');
    if (aborted) throw new UploadError('Upload cancelled.', true);

    const path = buildMediaPath(accountId, file.name);
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const form = new FormData();
    form.append('cacheControl', '3600');
    // React Native's FormData accepts a { uri, name, type } file descriptor.
    form.append('file', { uri: file.uri, name: file.name, type: file.mime } as unknown as Blob);

    await new Promise<void>((resolve, reject) => {
      xhr.open('POST', `${env.supabaseUrl}/storage/v1/object/${CHAT_MEDIA_BUCKET}/${encodedPath}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('apikey', env.supabaseAnonKey);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) onProgress?.(Math.min(1, e.loaded / e.total));
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new UploadError(storageErrorMessage(xhr.status, xhr.responseText)));
      xhr.onerror = () => reject(new UploadError('Upload failed. Check your connection and try again.'));
      xhr.onabort = () => reject(new UploadError('Upload cancelled.', true));
      xhr.send(form);
    });

    onProgress?.(1);
    const { data: urlData } = supabase.storage.from(CHAT_MEDIA_BUCKET).getPublicUrl(path);
    return { path, publicUrl: urlData.publicUrl };
  })();

  return {
    promise,
    abort: () => {
      aborted = true;
      xhr.abort();
    },
  };
}

/**
 * Remove an uploaded object whose send failed, so it does not linger in the
 * public bucket (same clean-up the web composer does). Best effort.
 */
export async function removeChatMedia(path: string): Promise<void> {
  await supabase.storage.from(CHAT_MEDIA_BUCKET).remove([path]);
}
