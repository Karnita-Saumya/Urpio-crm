import { memo } from 'react';
import { View } from 'react-native';
import { UserCheck, UserRound } from 'lucide-react-native';

import { contactDisplayName, formatListTime } from '@/lib/format';
import type { Conversation } from '@/lib/types';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';
import { Avatar } from './ui/Avatar';
import { CountBadge, Pill } from './ui/Badge';
import { PressableScale } from './ui/PressableScale';

interface Props {
  conversation: Conversation;
  currentUserId: string | undefined;
  /** Teammate's name when assigned to someone else (from useTeam). */
  assigneeName?: string;
  onPress: (conversation: Conversation) => void;
}

function ConversationRowBase({ conversation, currentUserId, assigneeName, onPress }: Props) {
  const { colors, spacing } = useTheme();
  const name = contactDisplayName(conversation.contact);
  const unread = conversation.unread_count > 0;
  const assignedTo = conversation.assigned_agent_id;
  const mine = !!assignedTo && assignedTo === currentUserId;

  return (
    <PressableScale
      onPress={() => onPress(conversation)}
      scaleTo={0.98}
      accessibilityRole="button"
      accessibilityLabel={`${name}${unread ? `, ${conversation.unread_count} unread` : ''}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingHorizontal: spacing.xl,
        paddingVertical: spacing.md,
      }}
    >
      <View>
        <Avatar name={name} uri={conversation.contact?.avatar_url} size={52} />
        {conversation.status === 'open' ? (
          <View
            style={{
              position: 'absolute',
              right: 0,
              bottom: 1,
              width: 13,
              height: 13,
              borderRadius: 7,
              backgroundColor: colors.success,
              borderWidth: 2,
              borderColor: colors.background,
            }}
          />
        ) : null}
      </View>

      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppText variant="bodyStrong"numberOfLines={1} style={{ flex: 1 }}>
            {name}
          </AppText>
          <AppText variant="caption" tone={unread ? 'primary' : 'subtle'} style={unread ? { fontFamily: 'Inter_600SemiBold' } : undefined}>
            {formatListTime(conversation.last_message_at)}
          </AppText>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppText
            numberOfLines={1}
            tone={unread ? 'default' : 'muted'}
            style={{ flex: 1, fontFamily: unread ? 'Inter_500Medium' : 'Inter_400Regular' }}
          >
            {conversation.last_message_text || 'No messages yet'}
          </AppText>
          <CountBadge count={conversation.unread_count} />
        </View>

        <View style={{ flexDirection: 'row', gap: 6, marginTop: 3 }}>
          {assignedTo ? (
            <Pill
              tone={mine ? 'primary' : 'neutral'}
              label={mine ? 'Assigned to you' : assigneeName?.trim() || 'Assigned'}
              icon={<UserCheck size={11} color={mine ? colors.primary : colors.textMuted} />}
            />
          ) : (
            <Pill tone="warning" label="Unassigned" icon={<UserRound size={11} color={colors.warning} />} />
          )}
          {conversation.status !== 'open' ? (
            <Pill tone="neutral" label={conversation.status === 'pending' ? 'Pending' : 'Closed'} />
          ) : null}
        </View>
      </View>
    </PressableScale>
  );
}

export const ConversationRow = memo(ConversationRowBase);
