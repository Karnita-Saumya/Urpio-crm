import { useEffect, useMemo, useState } from 'react';

import { supabase } from '@/lib/supabase';

export interface TeamMember {
  user_id: string;
  full_name: string;
  avatar_url?: string | null;
  account_role?: string | null;
}

/**
 * Members of the workspace (the `profiles_select` policy lets members see
 * each other), for assignee names and the assignment picker.
 */
export function useTeam(accountId: string | null | undefined) {
  const [members, setMembers] = useState<TeamMember[]>([]);

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    supabase
      .from('profiles')
      .select('user_id, full_name, avatar_url, account_role')
      .eq('account_id', accountId)
      .order('full_name')
      .overrideTypes<TeamMember[], { merge: false }>()
      .then(({ data }) => {
        if (active && data) setMembers(data);
      });
    return () => {
      active = false;
    };
  }, [accountId]);

  const names = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of members) map[m.user_id] = m.full_name;
    return map;
  }, [members]);

  return { members, names };
}
