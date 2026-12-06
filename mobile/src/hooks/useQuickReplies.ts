import { useCallback, useState } from 'react';

import { ApiError, fetchQuickReplies } from '@/lib/api';
import type { QuickReply } from '@/lib/quick-reply-logic';

type State = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Quick replies, loaded on demand (the first time the picker opens) and
 * re-fetched on retry or pull. Same endpoint as the web composer.
 */
export function useQuickReplies() {
  const [replies, setReplies] = useState<QuickReply[]>([]);
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    setError(null);
    try {
      setReplies(await fetchQuickReplies());
      setState('ready');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load quick replies.');
      setState('error');
    }
  }, []);

  /** Load once; later opens reuse the list (Retry / refresh call `load`). */
  const ensureLoaded = useCallback(() => {
    if (state === 'idle' || state === 'error') load();
  }, [state, load]);

  return { replies, state, error, load, ensureLoaded };
}
