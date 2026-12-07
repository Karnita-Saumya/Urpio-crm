import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, TextInput, View, type TextInputInstance } from 'react-native';
import { FileText, Lock, Paperclip, Send, Zap } from 'lucide-react-native';

import { useQuickReplies } from '@/hooks/useQuickReplies';
import { ALLOWED_MIME, pickedFromDocumentAsset, pickedFromImageAsset, type PickedFile } from '@/lib/media-logic';
import { insertIntoDraft, isSlashTrigger } from '@/lib/quick-reply-logic';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/tokens';

import { AttachmentPreview } from './AttachmentPreview';
import { QuickReplySheet } from './QuickReplySheet';
import { AppText } from './ui/AppText';
import { Button } from './ui/Button';
import { PressableScale } from './ui/PressableScale';

interface Props {
  onSend: (text: string) => Promise<boolean>;
  bottomInset: number;
  /**
   * WhatsApp's 24-hour window is closed: free text cannot be sent, so the
   * text field is replaced by a "send a template" action (same rule as web).
   */
  windowClosed?: boolean;
  /** Opens the approved-template picker. */
  onOpenTemplates?: () => void;
  /** Upload + send a picked photo, video or document (with optional caption). */
  onSendMedia?: (file: PickedFile, caption: string) => void;
}

export function Composer({ onSend, bottomInset, windowClosed = false, onOpenTemplates, onSendMedia }: Props) {
  const { colors, radii } = useTheme();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const canSend = text.trim().length > 0 && !sending;
  const inputRef = useRef<TextInputInstance>(null);

  // Quick replies: ⚡ button, or "/" typed into an empty composer.
  const quickReplies = useQuickReplies();
  const [quickOpen, setQuickOpen] = useState(false);
  const openQuickReplies = () => {
    quickReplies.ensureLoaded();
    setQuickOpen(true);
  };
  const onChangeText = (next: string) => {
    if (isSlashTrigger(text, next)) {
      openQuickReplies();
      return; // the "/" itself is not kept
    }
    setText(next);
  };
  const insertQuickReply = (snippet: string) => {
    setText((draft) => insertIntoDraft(draft, snippet));
    Haptics.selectionAsync().catch(() => {});
    // Back to the field so the agent can edit before sending.
    setTimeout(() => inputRef.current?.focus(), 350);
  };

  // Attachments: pick → review in AttachmentPreview → onSendMedia.
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const pickMedia = async () => {
    try {
      // Android's system photo picker: no storage permission required.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.8, // re-encodes photos smaller; keeps most under the 5 MB image cap
        allowsMultipleSelection: false,
      });
      if (!result.canceled && result.assets[0]) setPicked(pickedFromImageAsset(result.assets[0]));
    } catch (e) {
      Alert.alert('Could not open photos', e instanceof Error ? e.message : 'Please try again.');
    }
  };
  const pickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [...ALLOWED_MIME.document],
        copyToCacheDirectory: true, // a stable file:// URI to upload from (and retry)
        multiple: false,
      });
      if (!result.canceled && result.assets[0]) setPicked(pickedFromDocumentAsset(result.assets[0]));
    } catch (e) {
      Alert.alert('Could not open files', e instanceof Error ? e.message : 'Please try again.');
    }
  };
  const openAttachMenu = () => {
    if (!onSendMedia) return;
    Alert.alert('Attach', 'Choose what to send', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Document', onPress: pickDocument },
      { text: 'Photo or video', onPress: pickMedia },
    ]);
  };

  const submit = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const ok = await onSend(body);
    setSending(false);
    if (ok) setText('');
  };

  if (windowClosed) {
    return (
      <View
        style={{
          gap: 10,
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: Math.max(bottomInset, 12),
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.border,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Lock size={15} color={colors.textMuted} />
          <AppText variant="label" tone="muted" style={{ flex: 1 }}>
            Free-text replies are blocked outside WhatsApp&apos;s 24-hour window. Send an approved template to restart the
            conversation.
          </AppText>
        </View>
        <Button
          title="Choose template"
          icon={<FileText size={18} color={colors.onPrimary} />}
          onPress={onOpenTemplates}
          disabled={!onOpenTemplates}
        />
      </View>
    );
  }

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 8,
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: Math.max(bottomInset, 10),
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <Pressable
        onPress={openAttachMenu}
        disabled={!onSendMedia}
        accessibilityRole="button"
        accessibilityLabel="Attach a photo, video or document"
        hitSlop={6}
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
        })}
      >
        <Paperclip size={22} color={colors.textMuted} />
      </Pressable>

      <View
        style={{
          flex: 1,
          minHeight: 44,
          maxHeight: 132,
          flexDirection: 'row',
          alignItems: 'flex-end',
          paddingLeft: 16,
          paddingRight: 6,
          paddingVertical: 10,
          borderRadius: radii.xl,
          backgroundColor: colors.surfaceMuted,
        }}
      >
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={onChangeText}
          placeholder="Type a message or /"
          placeholderTextColor={colors.textSubtle}
          multiline
          accessibilityLabel="Message"
          accessibilityHint="Type a slash in an empty message to open quick replies"
          style={{ flex: 1, fontFamily: fonts.regular, fontSize: 15, color: colors.text, padding: 0, maxHeight: 112 }}
        />
        {onOpenTemplates ? (
          <Pressable
            onPress={onOpenTemplates}
            accessibilityRole="button"
            accessibilityLabel="Send a template"
            hitSlop={8}
            style={({ pressed }) => ({
              marginLeft: 6,
              marginBottom: -2,
              width: 26,
              height: 24,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 12,
              backgroundColor: pressed ? colors.primarySoft : 'transparent',
            })}
          >
            <FileText size={19} color={colors.primary} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={openQuickReplies}
          accessibilityRole="button"
          accessibilityLabel="Quick replies"
          hitSlop={8}
          style={({ pressed }) => ({
            marginLeft: 6,
            marginBottom: -2,
            width: 26,
            height: 24,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 12,
            backgroundColor: pressed ? colors.primarySoft : 'transparent',
          })}
        >
          <Zap size={19} color={colors.primary} />
        </Pressable>
      </View>

      <PressableScale
        onPress={submit}
        disabled={!canSend}
        scaleTo={0.9}
        accessibilityRole="button"
        accessibilityLabel="Send message"
        accessibilityState={{ disabled: !canSend, busy: sending }}
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: canSend || sending ? colors.primary : colors.surfaceMuted,
        }}
      >
        {sending ? (
          <ActivityIndicator color={colors.onPrimary} size="small" />
        ) : (
          <Send size={19} color={canSend ? colors.onPrimary : colors.textSubtle} style={{ marginLeft: -2 }} />
        )}
      </PressableScale>

      <AttachmentPreview
        file={picked}
        onCancel={() => setPicked(null)}
        onSend={(file, caption) => {
          setPicked(null);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          onSendMedia?.(file, caption);
        }}
      />

      <QuickReplySheet
        visible={quickOpen}
        onClose={() => setQuickOpen(false)}
        replies={quickReplies.replies}
        state={quickReplies.state}
        error={quickReplies.error}
        onRetry={quickReplies.load}
        onSelect={insertQuickReply}
      />
    </View>
  );
}
