import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AtSign,
  Building2,
  CalendarDays,
  ChevronLeft,
  CloudOff,
  FileText,
  Mail,
  MessageSquare,
  Phone,
  SearchX,
} from 'lucide-react-native';

import { StartConversationSheet } from '@/components/StartConversationSheet';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Avatar';
import { CountBadge, Pill } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListRow } from '@/components/ui/ListRow';
import { PressableScale } from '@/components/ui/PressableScale';
import { useContactProfile } from '@/hooks/useContactProfile';
import { useTeam } from '@/hooks/useTeam';
import { assigneeLabel, statusLabel } from '@/lib/conversation-logic';
import { contactDisplayName, formatListTime } from '@/lib/format';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

const STATUS_TONE = { open: 'success', pending: 'warning', closed: 'neutral' } as const;

function displayPhone(phone: string): string {
  return phone.startsWith('+') ? phone : `+${phone}`;
}

/** Customer profile: details, tags, custom fields and conversation history. */
export default function ContactProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, spacing, radii } = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { profile, state, error, reload } = useContactProfile(id);
  const { names } = useTeam(profile?.contact.account_id);

  const contact = profile?.contact;
  const name = contactDisplayName(contact);
  const latest = profile?.conversations[0];
  const [startOpen, setStartOpen] = useState(false);

  const openConversation = (conversationId: string) =>
    router.push({ pathname: '/conversation/[id]', params: { id: conversationId, name } });

  const call = () => {
    if (!contact?.phone) return;
    Linking.openURL(`tel:${displayPhone(contact.phone)}`).catch(() =>
      Alert.alert('Cannot place call', 'This device cannot make phone calls.'),
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: insets.top + 8, paddingBottom: 8, paddingHorizontal: spacing.md }}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/contacts'))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={8}
          style={({ pressed }) => ({
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
          })}
        >
          <ChevronLeft size={26} color={colors.text} />
        </Pressable>
        <AppText variant="heading" accessibilityRole="header">
          Customer
        </AppText>
      </View>

      {state === 'loading' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : state === 'error' ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <EmptyState
            icon={<CloudOff size={30} color={colors.primary} />}
            title="Could not load this customer"
            message={error ?? 'Check your connection and try again.'}
            actionLabel="Try again"
            onAction={reload}
          />
        </View>
      ) : state === 'not-found' || !contact ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <EmptyState
            icon={<SearchX size={30} color={colors.primary} />}
            title="Customer not found"
            message="This contact may have been deleted, or you no longer have access to it."
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingTop: spacing.sm, gap: spacing.xl, paddingBottom: insets.bottom + 40 }}>
          {/* Identity + quick actions */}
          <Card style={{ padding: spacing.xxl, alignItems: 'center', gap: spacing.md }}>
            <Avatar name={name} uri={contact.avatar_url} size={84} />
            <View style={{ alignItems: 'center', gap: 4 }}>
              <AppText variant="title" numberOfLines={2} style={{ textAlign: 'center' }}>
                {name}
              </AppText>
              {contact.phone ? <AppText tone="muted">{displayPhone(contact.phone)}</AppText> : null}
            </View>
            {contact.tags?.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
                {contact.tags.map((tag) => (
                  <View
                    key={tag.id}
                    style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: `${tag.color}22` }}
                  >
                    <AppText variant="micro" color={tag.color}>
                      {tag.name}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: 4 }}>
              <PressableScale
                onPress={() => (latest ? openConversation(latest.id) : setStartOpen(true))}
                accessibilityRole="button"
                accessibilityLabel={latest ? 'Open latest conversation' : 'Start a conversation with a template'}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 18,
                  height: 44,
                  borderRadius: radii.pill,
                  backgroundColor: colors.primary,
                }}
              >
                <MessageSquare size={18} color={colors.onPrimary} />
                <AppText variant="bodyStrong" color={colors.onPrimary}>
                  Message
                </AppText>
              </PressableScale>
              {contact.phone ? (
                <PressableScale
                  onPress={call}
                  accessibilityRole="button"
                  accessibilityLabel={`Call ${name}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 18,
                    height: 44,
                    borderRadius: radii.pill,
                    backgroundColor: colors.primarySoft,
                  }}
                >
                  <Phone size={18} color={colors.primary} />
                  <AppText variant="bodyStrong" tone="primary">
                    Call
                  </AppText>
                </PressableScale>
              ) : null}
            </View>
          </Card>

          {/* Details */}
          <View style={{ gap: spacing.sm }}>
            <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
              DETAILS
            </AppText>
            <Card>
              <ListRow icon={<Phone size={18} color={colors.primary} />} label="Phone" value={contact.phone ? displayPhone(contact.phone) : '—'} />
              <ListRow icon={<Mail size={18} color={colors.primary} />} label="Email" value={contact.email || '—'} />
              <ListRow icon={<Building2 size={18} color={colors.primary} />} label="Company" value={contact.company || '—'} />
              {contact.wa_username ? (
                <ListRow icon={<AtSign size={18} color={colors.primary} />} label="WhatsApp" value={`@${contact.wa_username}`} />
              ) : null}
              <ListRow
                icon={<CalendarDays size={18} color={colors.primary} />}
                label="Customer since"
                value={new Date(contact.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                last
              />
            </Card>
          </View>

          {/* Custom fields (only those with a value) */}
          {profile.customFields.length ? (
            <View style={{ gap: spacing.sm }}>
              <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
                CUSTOM FIELDS
              </AppText>
              <Card>
                {profile.customFields.map((f, i) => (
                  <ListRow key={f.id} label={f.name} value={f.value} last={i === profile.customFields.length - 1} />
                ))}
              </Card>
            </View>
          ) : null}

          {/* Conversation history */}
          <View style={{ gap: spacing.sm }}>
            <AppText variant="micro" tone="subtle" style={{ marginLeft: 4 }}>
              CONVERSATIONS ({profile.conversations.length})
            </AppText>
            {profile.conversations.length === 0 ? (
              <Card style={{ padding: spacing.xl, gap: spacing.md }}>
                <AppText tone="muted">
                  No conversations yet. WhatsApp only allows an approved template as the first message to a customer.
                </AppText>
                <Button
                  title="Start with template"
                  icon={<FileText size={18} color={colors.onPrimary} />}
                  onPress={() => setStartOpen(true)}
                />
              </Card>
            ) : (
              <Card>
                {profile.conversations.map((c, i) => (
                  <PressableScale
                    key={c.id}
                    onPress={() => openConversation(c.id)}
                    scaleTo={0.985}
                    accessibilityRole="button"
                    accessibilityLabel={`${statusLabel(c.status)} conversation, ${c.last_message_text ?? 'no messages'}`}
                    style={{
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                      gap: 6,
                      borderBottomWidth: i === profile.conversations.length - 1 ? 0 : 1,
                      borderBottomColor: colors.border,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Pill tone={STATUS_TONE[c.status] ?? 'neutral'} label={statusLabel(c.status)} />
                      <AppText variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                        {assigneeLabel(c.assigned_agent_id, session?.user.id, names)}
                      </AppText>
                      <AppText variant="caption" tone="subtle">
                        {formatListTime(c.last_message_at)}
                      </AppText>
                      <CountBadge count={c.unread_count} />
                    </View>
                    <AppText numberOfLines={2} tone={c.unread_count > 0 ? 'default' : 'muted'}>
                      {c.last_message_text || 'No messages yet'}
                    </AppText>
                  </PressableScale>
                ))}
              </Card>
            )}
          </View>
        </ScrollView>
      )}

      {contact ? (
        <StartConversationSheet
          visible={startOpen}
          onClose={() => setStartOpen(false)}
          contact={{ id: contact.id, account_id: contact.account_id, name }}
        />
      ) : null}
    </View>
  );
}
