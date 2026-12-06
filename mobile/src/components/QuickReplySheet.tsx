import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { CloudOff, MessageSquareText, SearchX, Zap } from 'lucide-react-native';

import { filterQuickReplies, isInsertable, type QuickReply } from '@/lib/quick-reply-logic';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';
import { Pill } from './ui/Badge';
import { BottomSheet } from './ui/BottomSheet';
import { Button } from './ui/Button';
import { SearchBar } from './ui/SearchBar';

interface Props {
  visible: boolean;
  onClose: () => void;
  replies: QuickReply[];
  state: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  onRetry: () => void;
  onSelect: (text: string) => void;
}

function Notice({ icon, title, message, action }: { icon: React.ReactNode; title: string; message?: string; action?: React.ReactNode }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 16, gap: 8 }}>
      {icon}
      <AppText variant="bodyStrong" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      {message ? (
        <AppText variant="label" tone="muted" style={{ textAlign: 'center' }}>
          {message}
        </AppText>
      ) : null}
      {action}
    </View>
  );
}

export function QuickReplySheet({ visible, onClose, replies, state, error, onRetry, onSelect }: Props) {
  const { colors, radii } = useTheme();
  const [query, setQuery] = useState('');
  const results = useMemo(() => filterQuickReplies(replies, query), [replies, query]);

  const close = () => {
    setQuery('');
    onClose();
  };

  let body: React.ReactNode;
  if (state === 'loading' || state === 'idle') {
    body = (
      <View style={{ paddingVertical: 36 }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  } else if (state === 'error') {
    body = (
      <Notice
        icon={<CloudOff size={28} color={colors.primary} />}
        title="Could not load quick replies"
        message={error ?? 'Check your connection and try again.'}
        action={<Button title="Try again" variant="secondary" onPress={onRetry} style={{ marginTop: 6, paddingHorizontal: 24 }} />}
      />
    );
  } else if (replies.length === 0) {
    body = (
      <Notice
        icon={<Zap size={28} color={colors.primary} />}
        title="No quick replies yet"
        message="Create saved replies in the URPIO web app (Inbox → composer → Save as quick reply). They appear here for everyone in your workspace."
      />
    );
  } else if (results.length === 0) {
    body = <Notice icon={<SearchX size={28} color={colors.primary} />} title="No matches" message="Try a different word." />;
  } else {
    body = results.map((reply) => {
      const usable = isInsertable(reply);
      return (
        <Pressable
          key={reply.id}
          disabled={!usable}
          onPress={() => {
            if (!reply.content_text) return;
            onSelect(reply.content_text);
            close();
          }}
          accessibilityRole="button"
          accessibilityLabel={usable ? `Insert quick reply ${reply.title}` : `${reply.title}, interactive message, available on the web only`}
          style={({ pressed }) => ({
            flexDirection: 'row',
            gap: 12,
            paddingHorizontal: 12,
            paddingVertical: 12,
            borderRadius: radii.md,
            backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
            opacity: usable ? 1 : 0.5,
          })}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primarySoft,
            }}
          >
            <MessageSquareText size={17} color={colors.primary} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <AppText variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                {reply.title}
              </AppText>
              {!usable && reply.kind === 'interactive' ? <Pill label="Web only" /> : null}
            </View>
            <AppText variant="label" tone="muted" numberOfLines={2}>
              {reply.kind === 'interactive' ? 'Interactive message (buttons or list)' : reply.content_text || '—'}
            </AppText>
          </View>
        </Pressable>
      );
    });
  }

  return (
    <BottomSheet visible={visible} title="Quick replies" onClose={close}>
      {state === 'ready' && replies.length > 0 ? (
        <View style={{ paddingHorizontal: 4, paddingBottom: 8 }}>
          <SearchBar value={query} onChangeText={setQuery} placeholder="Search quick replies" />
        </View>
      ) : null}
      {body}
    </BottomSheet>
  );
}
