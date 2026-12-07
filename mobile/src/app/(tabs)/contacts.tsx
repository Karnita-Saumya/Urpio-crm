import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, RefreshControl, SectionList, View } from 'react-native';
import { Building2, Phone, SearchX, Users } from 'lucide-react-native';

import { StartConversationSheet } from '@/components/StartConversationSheet';
import { WorkspaceGate } from '@/components/WorkspaceGate';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { EmptyState } from '@/components/ui/EmptyState';
import { PressableScale } from '@/components/ui/PressableScale';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { SearchBar } from '@/components/ui/SearchBar';
import { useContacts } from '@/hooks/useContacts';
import { contactDisplayName } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { Contact } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

function sectionKey(name: string): string {
  const first = name.trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : '#';
}

export default function ContactsScreen() {
  const { colors, spacing } = useTheme();
  const { profile } = useAuth();
  const { contacts, loading, refreshing, error, refresh } = useContacts(profile?.account_id);
  const [query, setQuery] = useState('');

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = contacts.filter((c) => {
      if (!q) return true;
      return `${contactDisplayName(c)} ${c.phone} ${c.email ?? ''} ${c.company ?? ''}`.toLowerCase().includes(q);
    });
    const sorted = [...filtered].sort((a, b) =>
      contactDisplayName(a).localeCompare(contactDisplayName(b), undefined, { sensitivity: 'base' }),
    );
    const groups = new Map<string, Contact[]>();
    for (const c of sorted) {
      const key = sectionKey(contactDisplayName(c));
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)))
      .map(([title, data]) => ({ title, data }));
  }, [contacts, query]);

  const [opening, setOpening] = useState<string | null>(null);
  const [startWith, setStartWith] = useState<Contact | null>(null);

  // Open the contact's most recent conversation, if there is one.
  const openConversation = async (contact: Contact) => {
    if (opening || !profile?.account_id) return;
    setOpening(contact.id);
    const { data, error: lookupError } = await supabase
      .from('conversations')
      .select('id')
      .eq('account_id', profile.account_id)
      .eq('contact_id', contact.id)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle<{ id: string }>();
    setOpening(null);

    if (lookupError) {
      Alert.alert('Could not open conversation', lookupError.message);
    } else if (data) {
      router.push({ pathname: '/conversation/[id]', params: { id: data.id, name: contactDisplayName(contact) } });
    } else {
      Alert.alert(
        'No conversation yet',
        `${contactDisplayName(contact)} has not messaged you yet. WhatsApp only allows an approved template as the first message.`,
        [
          { text: 'Close', style: 'cancel' },
          { text: 'View profile', onPress: () => router.push({ pathname: '/contact/[id]', params: { id: contact.id } }) },
          { text: 'Start with template', onPress: () => setStartWith(contact) },
        ],
      );
    }
  };

  const call = (contact: Contact) => {
    if (!contact.phone) return;
    const number = contact.phone.startsWith('+') ? contact.phone : `+${contact.phone}`;
    Linking.openURL(`tel:${number}`).catch(() => Alert.alert('Cannot place call', 'This device cannot make phone calls.'));
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScreenHeader title="Contacts" subtitle={loading ? ' ' : `${contacts.length} contact${contacts.length === 1 ? '' : 's'}`}>
        <SearchBar value={query} onChangeText={setQuery} placeholder="Search contacts" />
      </ScreenHeader>

      <WorkspaceGate>
      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(c) => c.id}
          stickySectionHeadersEnabled
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />}
          contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
          renderSectionHeader={({ section }) => (
            <View style={{ backgroundColor: colors.background, paddingHorizontal: spacing.xl, paddingVertical: 6 }}>
              <AppText variant="micro" tone="primary">
                {section.title}
              </AppText>
            </View>
          )}
          renderItem={({ item }) => {
            const name = contactDisplayName(item);
            return (
              <PressableScale
                scaleTo={0.985}
                onPress={() => openConversation(item)}
                accessibilityRole="button"
                accessibilityLabel={`Open conversation with ${name}`}
                accessibilityState={{ busy: opening === item.id }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl, paddingVertical: 10 }}
              >
                <Avatar name={name} uri={item.avatar_url} size={46} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {name}
                  </AppText>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    {item.phone ? (
                      <AppText variant="caption" tone="muted" numberOfLines={1}>
                        {item.phone.startsWith('+') ? item.phone : `+${item.phone}`}
                      </AppText>
                    ) : null}
                    {item.company ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
                        <Building2 size={12} color={colors.textSubtle} />
                        <AppText variant="caption" tone="subtle" numberOfLines={1} style={{ flexShrink: 1 }}>
                          {item.company}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                </View>
                {opening === item.id ? <ActivityIndicator color={colors.primary} /> : null}
                {item.phone ? (
                  <Pressable
                    onPress={() => call(item)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${name}`}
                    style={({ pressed }) => ({
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: pressed ? colors.primary : colors.primarySoft,
                    })}
                  >
                    {({ pressed }) => <Phone size={18} color={pressed ? colors.onPrimary : colors.primary} />}
                  </Pressable>
                ) : null}
              </PressableScale>
            );
          }}
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={<SearchX size={30} color={colors.primary} />}
                title="Could not load contacts"
                message={error}
                actionLabel="Try again"
                onAction={refresh}
              />
            ) : query ? (
              <EmptyState icon={<SearchX size={30} color={colors.primary} />} title="No matches" message="Try another name or number." />
            ) : (
              <EmptyState
                icon={<Users size={30} color={colors.primary} />}
                title="No contacts yet"
                message="Contacts are created automatically when customers message your WhatsApp number."
              />
            )
          }
        />
      )}
      </WorkspaceGate>

      {startWith ? (
        <StartConversationSheet
          visible
          onClose={() => setStartWith(null)}
          contact={{ id: startWith.id, account_id: startWith.account_id, name: contactDisplayName(startWith) }}
        />
      ) : null}
    </View>
  );
}
