import { useCallback, useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';
import type { Contact } from '@/lib/types';

const CONTACT_COLUMNS = 'id, account_id, phone, name, email, company, avatar_url, wa_username, created_at';

function fetchContacts(accountId: string) {
  return supabase
    .from('contacts')
    .select(CONTACT_COLUMNS)
    .eq('account_id', accountId)
    .order('name', { ascending: true, nullsFirst: false })
    .limit(500)
    .overrideTypes<Contact[], { merge: false }>();
}

type Result = Awaited<ReturnType<typeof fetchContacts>>;

export function useContacts(accountId: string | null | undefined) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(({ data, error: err }: Result) => {
    if (err) setError(err.message);
    else {
      setError(null);
      setContacts(data ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    fetchContacts(accountId).then((result) => {
      if (active) apply(result);
    });
    return () => {
      active = false;
    };
  }, [accountId, apply]);

  const refresh = useCallback(async () => {
    if (!accountId) return;
    setRefreshing(true);
    apply(await fetchContacts(accountId));
    setRefreshing(false);
  }, [accountId, apply]);

  return { contacts, loading, refreshing, error, refresh };
}
