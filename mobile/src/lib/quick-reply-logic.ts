// Quick-reply rules (import-free, unit-tested with `node --test`).
// Mirrors the web picker (src/components/inbox/quick-reply-picker.tsx):
// text snippets fill the composer; interactive snippets need the web's
// interactive-message builder, which the app does not have.

export interface QuickReply {
  id: string;
  title: string;
  kind: 'text' | 'interactive';
  content_text?: string | null;
  created_at?: string;
}

/** Only non-empty text snippets can be inserted on mobile. */
export function isInsertable(reply: Pick<QuickReply, 'kind' | 'content_text'>): boolean {
  return reply.kind === 'text' && !!reply.content_text?.trim();
}

/** Case-insensitive match on title or text; every word of the query must match. */
export function filterQuickReplies<T extends Pick<QuickReply, 'title' | 'content_text'>>(
  replies: readonly T[],
  query: string,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...replies];
  return replies.filter((r) => {
    const haystack = `${r.title} ${r.content_text ?? ''}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/**
 * Put a snippet into the composer: replaces an empty draft, otherwise is
 * appended after a single space (or directly after an existing newline).
 */
export function insertIntoDraft(draft: string, snippet: string): string {
  if (!draft.trim()) return snippet;
  const separator = /\s$/.test(draft) ? '' : ' ';
  return `${draft}${separator}${snippet}`;
}

/**
 * "/" typed into an EMPTY composer opens the quick-reply picker (the slash
 * itself is not kept). Anywhere else a slash is ordinary text.
 */
export function isSlashTrigger(previousDraft: string, nextDraft: string): boolean {
  return previousDraft === '' && nextDraft === '/';
}
