import { useCallback, useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';
import type { Contact, Conversation, Tag } from '@/lib/types';

export interface CustomFieldValue {
  id: string;
  name: string;
  value: string;
}

export type ContactConversation = Pick<
  Conversation,
  'id' | 'status' | 'last_message_text' | 'last_message_at' | 'unread_count' | 'assigned_agent_id'
>;

export interface ContactProfile {
  contact: Contact;
  customFields: CustomFieldValue[];
  conversations: ContactConversation[];
}

type RawContact = Contact & { contact_tags?: { tags: Tag | null }[] };

/** Same sources as the web contact detail view (contact-detail-view.tsx). */
async function fetchProfile(contactId: string): Promise<{ profile: ContactProfile | null; error: string | null }> {
  const { data: raw, error } = await supabase
    .from('contacts')
    .select('id, account_id, phone, name, email, company, avatar_url, wa_username, created_at, contact_tags(tags(id, name, color))')
    .eq('id', contactId)
    .maybeSingle<RawContact>();
  if (error) return { profile: null, error: error.message };
  if (!raw) return { profile: null, error: null };

  const { contact_tags, ...rest } = raw;
  const contact: Contact = { ...rest, tags: (contact_tags ?? []).map((t) => t.tags).filter((t): t is Tag => !!t) };

  const [fieldsRes, valuesRes, convRes] = await Promise.all([
    supabase.from('custom_fields').select('id, field_name').eq('account_id', contact.account_id).order('field_name'),
    supabase.from('contact_custom_values').select('custom_field_id, value').eq('contact_id', contactId),
    supabase
      .from('conversations')
      .select('id, status, last_message_text, last_message_at, unread_count, assigned_agent_id')
      .eq('contact_id', contactId)
      .order('last_message_at', { ascending: false, nullsFirst: false }),
  ]);

  const values = new Map<string, string>();
  for (const v of (valuesRes.data ?? []) as { custom_field_id: string; value: string | null }[]) {
    if (v.value?.trim()) values.set(v.custom_field_id, v.value);
  }
  const customFields = ((fieldsRes.data ?? []) as { id: string; field_name: string }[])
    .filter((f) => values.has(f.id))
    .map((f) => ({ id: f.id, name: f.field_name, value: values.get(f.id) as string }));

  return {
    profile: { contact, customFields, conversations: (convRes.data ?? []) as ContactConversation[] },
    error: null,
  };
}

export function useContactProfile(contactId: string | undefined) {
  const [profile, setProfile] = useState<ContactProfile | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'not-found' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((result: Awaited<ReturnType<typeof fetchProfile>>) => {
    setError(result.error);
    setProfile(result.profile);
    setState(result.error ? 'error' : result.profile ? 'ready' : 'not-found');
  }, []);

  useEffect(() => {
    if (!contactId) return;
    let active = true;
    fetchProfile(contactId)
      .then((r) => {
        if (active) apply(r);
      })
      .catch((e: unknown) => {
        if (active) apply({ profile: null, error: e instanceof Error ? e.message : 'Could not load this customer.' });
      });
    return () => {
      active = false;
    };
  }, [contactId, apply]);

  const reload = useCallback(async () => {
    if (!contactId) return;
    setState('loading');
    try {
      apply(await fetchProfile(contactId));
    } catch (e) {
      apply({ profile: null, error: e instanceof Error ? e.message : 'Could not load this customer.' });
    }
  }, [contactId, apply]);

  return { profile, state, error, reload };
}
