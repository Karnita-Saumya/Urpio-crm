import { ActivityIndicator, Pressable, View } from 'react-native';
import { Check, CircleCheck, CircleDot, Clock, UserRound, UserX } from 'lucide-react-native';

import type { TeamMember } from '@/hooks/useTeam';
import { STATUS_OPTIONS, type ConversationStatus } from '@/lib/conversation-logic';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';
import { Avatar } from './ui/Avatar';
import { BottomSheet } from './ui/BottomSheet';

const STATUS_ICONS = { open: CircleDot, pending: Clock, closed: CircleCheck } as const;

interface Props {
  visible: boolean;
  onClose: () => void;
  status: ConversationStatus;
  assignedAgentId: string | null;
  currentUserId: string | undefined;
  members: TeamMember[];
  canManage: boolean;
  /** Which field is currently being saved, for a spinner on that row. */
  busy: 'status' | 'assign' | null;
  onStatus: (status: ConversationStatus) => void;
  onAssign: (agentId: string | null) => void;
}

function Row({
  icon,
  label,
  description,
  selected,
  disabled,
  loading,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  description?: string;
  selected: boolean;
  disabled: boolean;
  loading: boolean;
  onPress: () => void;
}) {
  const { colors, radii } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: 11,
        borderRadius: radii.md,
        backgroundColor: selected ? colors.primarySoft : pressed ? colors.surfaceMuted : 'transparent',
        opacity: disabled && !selected ? 0.45 : 1,
      })}
    >
      {icon}
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong" tone={selected ? 'primary' : 'default'} numberOfLines={1}>
          {label}
        </AppText>
        {description ? (
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            {description}
          </AppText>
        ) : null}
      </View>
      {loading ? <ActivityIndicator size="small" color={colors.primary} /> : selected ? <Check size={18} color={colors.primary} /> : null}
    </Pressable>
  );
}

export function ConversationActionsSheet({
  visible,
  onClose,
  status,
  assignedAgentId,
  currentUserId,
  members,
  canManage,
  busy,
  onStatus,
  onAssign,
}: Props) {
  const { colors } = useTheme();
  const locked = !canManage || busy !== null;
  // The current user first ("Assign to me"), then teammates by name.
  const others = members.filter((m) => m.user_id !== currentUserId);

  return (
    <BottomSheet visible={visible} title="Conversation" onClose={onClose}>
      {!canManage ? (
        <AppText variant="label" tone="muted" style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
          Your role can view conversations but not change their status or assignment.
        </AppText>
      ) : null}

      <AppText variant="micro" tone="subtle" style={{ paddingHorizontal: 12, paddingTop: 4, paddingBottom: 4 }}>
        STATUS
      </AppText>
      {STATUS_OPTIONS.map((opt) => {
        const Icon = STATUS_ICONS[opt.value];
        const selected = status === opt.value;
        return (
          <Row
            key={opt.value}
            icon={<Icon size={20} color={selected ? colors.primary : colors.textMuted} />}
            label={opt.label}
            description={opt.description}
            selected={selected}
            disabled={locked}
            loading={busy === 'status' && selected}
            onPress={() => !selected && onStatus(opt.value)}
          />
        );
      })}

      <AppText variant="micro" tone="subtle" style={{ paddingHorizontal: 12, paddingTop: 16, paddingBottom: 4 }}>
        ASSIGN TO
      </AppText>
      <Row
        icon={<UserX size={20} color={assignedAgentId ? colors.textMuted : colors.primary} />}
        label="Unassigned"
        selected={!assignedAgentId}
        disabled={locked}
        loading={busy === 'assign' && !assignedAgentId}
        onPress={() => assignedAgentId && onAssign(null)}
      />
      {currentUserId ? (
        <Row
          icon={<UserRound size={20} color={assignedAgentId === currentUserId ? colors.primary : colors.textMuted} />}
          label="Me"
          selected={assignedAgentId === currentUserId}
          disabled={locked}
          loading={busy === 'assign' && assignedAgentId === currentUserId}
          onPress={() => assignedAgentId !== currentUserId && onAssign(currentUserId)}
        />
      ) : null}
      {others.map((m) => (
        <Row
          key={m.user_id}
          icon={<Avatar name={m.full_name || 'Teammate'} uri={m.avatar_url} size={24} />}
          label={m.full_name || 'Teammate'}
          description={m.account_role ? m.account_role.charAt(0).toUpperCase() + m.account_role.slice(1) : undefined}
          selected={assignedAgentId === m.user_id}
          disabled={locked}
          loading={busy === 'assign' && assignedAgentId === m.user_id}
          onPress={() => assignedAgentId !== m.user_id && onAssign(m.user_id)}
        />
      ))}
    </BottomSheet>
  );
}
