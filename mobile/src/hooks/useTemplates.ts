import { useCallback, useState } from 'react';

import { supabase } from '@/lib/supabase';
import { isSendableTemplate, type MessageTemplate } from '@/lib/template-logic';

type State = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Approved WhatsApp templates, loaded on demand. Same query as the web
 * picker (template-picker.tsx): RLS scopes rows to the caller's account,
 * `status = 'APPROVED'`, newest first. The client-side filter is a second
 * guard so a non-approved row can never be offered.
 */
export function useTemplates() {
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    setError(null);
    const { data, error: err } = await supabase
      .from('message_templates')
      .select('id, name, language, category, status, body_text, footer_text, header_type, header_content, buttons')
      .eq('status', 'APPROVED')
      .order('created_at', { ascending: false })
      .overrideTypes<MessageTemplate[], { merge: false }>();
    if (err) {
      setError(err.message);
      setState('error');
      return;
    }
    setTemplates((data ?? []).filter(isSendableTemplate));
    setState('ready');
  }, []);

  const ensureLoaded = useCallback(() => {
    if (state === 'idle' || state === 'error') load();
  }, [state, load]);

  return { templates, state, error, load, ensureLoaded };
}
