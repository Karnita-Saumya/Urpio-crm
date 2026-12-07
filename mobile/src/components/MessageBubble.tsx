import { memo } from 'react';
import { Pressable, View } from 'react-native';
import { Check, CheckCheck, CircleAlert, Clock } from 'lucide-react-native';

import { formatClock, messagePreview } from '@/lib/format';
import type { Message } from '@/lib/types';
import { useTheme } from '@/theme/ThemeProvider';

import type { ViewerSource } from './ImageViewer';
import { documentName, MEDIA_KINDS, MediaContent } from './MediaContent';
import { AppText } from './ui/AppText';

function StatusIcon({ status, color }: { status: Message['status']; color: string }) {
  switch (status) {
    case 'sending':
      return <Clock size={13} color={color} />;
    case 'sent':
      return <Check size={14} color={color} />;
    case 'delivered':
      return <CheckCheck size={14} color={color} />;
    case 'read':
      return <CheckCheck size={14} color="#A7F3D0" />;
    case 'failed':
      return <CircleAlert size={13} color="#FECACA" />;
    default:
      return null;
  }
}

interface Props {
  message: Message;
  /** First bubble of a run from the same side: gets the "tail" corner. */
  grouped: boolean;
  /** Set for a message that failed to send from this device: tap to retry. */
  onFailedPress?: (message: Message) => void;
  /** 0..1 while this device is still uploading the attachment. */
  uploadProgress?: number;
  /** Opens an image full screen. */
  onOpenImage?: (source: ViewerSource, caption?: string | null) => void;
}

function MessageBubbleBase({ message, grouped, onFailedPress, uploadProgress, onOpenImage }: Props) {
  const { colors, radii } = useTheme();
  const outgoing = message.sender_type !== 'customer';
  const isBot = message.sender_type === 'bot';
  const bg = outgoing ? colors.bubbleOut : colors.bubbleIn;
  const fg = outgoing ? colors.bubbleOutText : colors.bubbleInText;
  const metaColor = outgoing ? 'rgba(255,255,255,0.75)' : colors.textSubtle;
  const text = messagePreview(message);
  const nonText = !message.content_text?.trim() && message.content_type !== 'text';
  const isMedia = MEDIA_KINDS.has(message.content_type) && !!message.media_url;
  // Under media, show only a real caption (documents use their name as one).
  const caption = message.content_text?.trim();
  const showCaption =
    !!caption && !(message.content_type === 'document' && caption === documentName(message));

  return (
    <Pressable
      disabled={!onFailedPress}
      onPress={() => onFailedPress?.(message)}
      accessibilityRole={onFailedPress ? 'button' : undefined}
      accessibilityHint={onFailedPress ? 'Not sent. Double tap to retry or delete.' : undefined}
      style={{
        alignSelf: outgoing ? 'flex-end' : 'flex-start',
        maxWidth: '80%',
        marginTop: grouped ? 2 : 10,
      }}
    >
      <View
        style={{
          opacity: message.status === 'sending' ? 0.75 : 1,
          backgroundColor: bg,
          paddingHorizontal: 14,
          paddingTop: 9,
          paddingBottom: 7,
          borderRadius: radii.xl,
          borderBottomRightRadius: outgoing && !grouped ? 6 : radii.xl,
          borderBottomLeftRadius: !outgoing && !grouped ? 6 : radii.xl,
          borderWidth: outgoing ? 0 : 1,
          borderColor: colors.border,
        }}
      >
        {isBot ? (
          <AppText variant="micro" color={metaColor} style={{ marginBottom: 2 }}>
            AI ASSISTANT
          </AppText>
        ) : null}
        {message.content_type === 'template' ? (
          <AppText variant="micro" color={metaColor} numberOfLines={1} style={{ marginBottom: 2 }}>
            TEMPLATE{message.template_name ? ` · ${message.template_name}` : ''}
          </AppText>
        ) : null}
        {isMedia ? (
          <View style={{ gap: 6, marginHorizontal: -6, marginTop: -3 }}>
            <MediaContent
              message={message}
              outgoing={outgoing}
              uploadProgress={uploadProgress}
              onOpenImage={(source) => onOpenImage?.(source, caption)}
            />
            {showCaption ? (
              <AppText color={fg} style={{ marginHorizontal: 6 }}>
                {caption}
              </AppText>
            ) : null}
          </View>
        ) : (
          <AppText color={fg} style={nonText ? { fontStyle: 'italic', opacity: 0.9 } : undefined}>
            {text}
          </AppText>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 3 }}>
          <AppText variant="caption" color={metaColor} style={{ fontSize: 11 }}>
            {formatClock(message.created_at)}
          </AppText>
          {outgoing ? <StatusIcon status={message.status} color={metaColor} /> : null}
        </View>
      </View>
      {onFailedPress ? (
        <AppText variant="caption" tone="danger" style={{ alignSelf: 'flex-end', marginTop: 3, marginRight: 4 }}>
          Not sent · Tap to retry
        </AppText>
      ) : null}
    </Pressable>
  );
}

export const MessageBubble = memo(MessageBubbleBase);
