import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, ChevronLeft, MessageCircle, SearchX, UserCheck, UserRound } from 'lucide-react-native';

import { Composer } from '@/components/Composer';
import { ConnectionBanner } from '@/components/ConnectionBanner';
import { ConversationActionsSheet } from '@/components/ConversationActionsSheet';
import { ImageViewer, type ViewerSource } from '@/components/ImageViewer';
import { MessageBubble } from '@/components/MessageBubble';
import { TemplateSheet } from '@/components/TemplateSheet';
import { WindowBanner } from '@/components/WindowBanner';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { Pill } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { useConversationHeader } from '@/hooks/useConversationHeader';
import { isPendingId, useMessages } from '@/hooks/useMessages';
import { useTeam } from '@/hooks/useTeam';
import { useTemplates } from '@/hooks/useTemplates';
import { ApiError, sendMediaMessage, sendTemplateMessage, sendTextMessage } from '@/lib/api';
import { mediaContentText, type PickedFile } from '@/lib/media-logic';
import { removeChatMedia, uploadChatMedia, UploadError } from '@/lib/media-upload';
import { assignConversation, updateConversationStatus } from '@/lib/conversation-actions';
import { assigneeLabel, canManageConversations, statusLabel, type ConversationStatus } from '@/lib/conversation-logic';
import { contactDisplayName, formatDayLabel, isSameDay } from '@/lib/format';
import { latestTimestamp, windowState, type MessageTemplate, type TemplateSendPayload } from '@/lib/template-logic';
import type { Message } from '@/lib/types';
import { dismissConversationNotifications } from '@/lib/notifications';
import { useAuth } from '@/providers/AuthProvider';
import { useNotificationSettings } from '@/providers/NotificationsProvider';
import { useTheme } from '@/theme/ThemeProvider';

const STATUS_TONE = { open: 'success', pending: 'warning', closed: 'neutral' } as const;

export default function ConversationScreen() {
  const { id, name: nameParam } = useLocalSearchParams<{ id: string; name?: string }>();
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const { session, profile } = useAuth();
  const userId = session?.user.id;
  const {
    messages,
    loading,
    loadingOlder,
    error,
    loadOlder,
    reload,
    connectionDown,
    addPending,
    confirmPending,
    failPending,
    removePending,
  } = useMessages(id);
  const { header, notFound, patchHeader } = useConversationHeader(id);

  // While this chat is on screen, its new messages don't raise notifications,
  // and any already in the tray for it are cleared.
  const { setActiveConversation } = useNotificationSettings();
  useFocusEffect(
    useCallback(() => {
      if (!id) return undefined;
      setActiveConversation(id);
      dismissConversationNotifications(id).catch(() => {});
      return () => setActiveConversation(null);
    }, [id, setActiveConversation]),
  );
  const { members, names } = useTeam(header?.account_id ?? profile?.account_id);
  const canManage = canManageConversations(profile?.account_role);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState<'status' | 'assign' | null>(null);

  const name = header ? contactDisplayName(header.contact) : nameParam ?? 'Conversation';

  // Status / assignment: optimistic, rolled back with an explanation if the
  // database refuses (permission, assignee no longer a member, offline).
  const changeStatus = useCallback(
    async (status: ConversationStatus) => {
      if (!header || busy) return;
      const previous = header.status;
      patchHeader({ status });
      setBusy('status');
      const result = await updateConversationStatus(header.id, status);
      setBusy(null);
      if (result.ok) {
        Haptics.selectionAsync().catch(() => {});
        setSheetOpen(false);
      } else {
        patchHeader({ status: previous });
        Alert.alert('Status not changed', result.error);
      }
    },
    [header, busy, patchHeader],
  );

  const changeAssignee = useCallback(
    async (agentId: string | null) => {
      if (!header || busy) return;
      const previous = header.assigned_agent_id ?? null;
      patchHeader({ assigned_agent_id: agentId });
      setBusy('assign');
      const result = await assignConversation(header.id, agentId);
      setBusy(null);
      if (result.ok) {
        Haptics.selectionAsync().catch(() => {});
        setSheetOpen(false);
      } else {
        patchHeader({ assigned_agent_id: previous });
        Alert.alert('Assignment not changed', result.error);
      }
    },
    [header, busy, patchHeader],
  );

  const openProfile = () => {
    if (header?.contact_id) router.push({ pathname: '/contact/[id]', params: { id: header.contact_id } });
  };

  // ---- 24-hour customer-service window (same rule as the web thread) -------
  // Newest customer message: the conversation's last_inbound_at (kept live by
  // realtime) or the newest loaded customer bubble, whichever is later.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000); // closes on time while open
    return () => clearInterval(timer);
  }, []);
  const lastCustomerAt = useMemo(
    () =>
      latestTimestamp(
        header?.last_inbound_at,
        messages.find((m) => m.sender_type === 'customer' && !isPendingId(m.id))?.created_at,
      ),
    [header?.last_inbound_at, messages],
  );
  const replyWindow = windowState(lastCustomerAt, !!header && !loading, now);
  const windowClosed = replyWindow.kind === 'closed';

  // ---- Sending (text + templates) -----------------------------------------
  // Sends run in the background; the bubble is already on screen as
  // "sending". Each pending send's job is kept so Retry re-sends exactly it.
  type Job =
    | { kind: 'text'; text: string }
    | { kind: 'template'; payload: TemplateSendPayload }
    | { kind: 'media'; file: PickedFile; caption: string };
  const jobs = useRef(new Map<string, Job>());
  const accountId = header?.account_id ?? profile?.account_id ?? null;

  // Upload progress per pending bubble (0..1), updated in ~5% steps.
  const [progress, setProgress] = useState<Record<string, number>>({});
  const setUploadProgress = useCallback((tempId: string, value: number | null) => {
    setProgress((prev) => {
      if (value === null) {
        if (!(tempId in prev)) return prev;
        const next = { ...prev };
        delete next[tempId];
        return next;
      }
      const old = prev[tempId];
      if (old !== undefined && value < 1 && value - old < 0.05) return prev;
      return { ...prev, [tempId]: value };
    });
  }, []);

  /** Upload to chat-media (account-scoped, as on the web), then send. */
  const deliverMedia = useCallback(
    async (conversationId: string, tempId: string, file: PickedFile, caption: string) => {
      if (!accountId) throw new ApiError('Your workspace is still loading. Try again in a moment.', 0);
      setUploadProgress(tempId, 0);
      let uploaded: { path: string; publicUrl: string };
      try {
        uploaded = await uploadChatMedia(file, accountId, (f) => setUploadProgress(tempId, f)).promise;
      } finally {
        setUploadProgress(tempId, null);
      }
      try {
        return await sendMediaMessage(conversationId, {
          kind: file.kind,
          mediaUrl: uploaded.publicUrl,
          contentText: mediaContentText(file.kind, caption, file.name),
          filename: file.name,
        });
      } catch (e) {
        // Not delivered: don't leave the file in the public bucket (web does the same).
        removeChatMedia(uploaded.path).catch(() => {});
        throw e;
      }
    },
    [accountId, setUploadProgress],
  );

  const deliver = useCallback(
    async (tempId: string, job: Job) => {
      if (!id) return;
      jobs.current.set(tempId, job);
      try {
        const res =
          job.kind === 'text'
            ? await sendTextMessage(id, job.text)
            : job.kind === 'template'
              ? await sendTemplateMessage({ conversationId: id }, job.payload)
              : await deliverMedia(id, tempId, job.file, job.caption);
        jobs.current.delete(tempId);
        confirmPending(tempId, res.message_id);
      } catch (e) {
        failPending(tempId);
        const message =
          e instanceof ApiError || e instanceof UploadError ? e.message : 'The message could not be sent.';
        Alert.alert(job.kind === 'media' ? 'Attachment not sent' : 'Not sent', message);
      }
    },
    [id, confirmPending, failPending, deliverMedia],
  );

  const queue = useCallback(
    (job: Job) => {
      const tempId =
        job.kind === 'text'
          ? addPending(job.text)
          : job.kind === 'template'
            ? addPending(job.payload.content_text, { content_type: 'template', template_name: job.payload.template_name })
            : addPending(mediaContentText(job.file.kind, job.caption, job.file.name) ?? '', {
                content_type: job.file.kind,
                media_url: job.file.uri, // local preview until the server row arrives
                media_type: job.file.mime,
              });
      deliver(tempId, job);
    },
    [addPending, deliver],
  );

  const sendMedia = useCallback(
    (file: PickedFile, caption: string) => {
      if (windowClosed) {
        Alert.alert('Reply window closed', 'Attachments can only be sent within 24 hours of the customer’s last message.');
        return;
      }
      queue({ kind: 'media', file, caption });
    },
    [windowClosed, queue],
  );

  // Full-screen image viewer.
  const [viewer, setViewer] = useState<{ source: ViewerSource; caption?: string | null } | null>(null);
  const openImage = useCallback((source: ViewerSource, caption?: string | null) => setViewer({ source, caption }), []);

  const send = useCallback(
    async (text: string) => {
      if (!id) return false;
      // Defence in depth: the composer hides the text field when closed.
      if (windowClosed) {
        Alert.alert('Reply window closed', 'Send an approved template to restart this conversation.');
        return false;
      }
      queue({ kind: 'text', text });
      return true; // clears the composer immediately
    },
    [id, windowClosed, queue],
  );

  const sendTemplate = useCallback(
    async (_template: MessageTemplate, payload: TemplateSendPayload) => {
      if (!id) return false;
      queue({ kind: 'template', payload });
      return true; // closes the sheet; the bubble shows progress
    },
    [id, queue],
  );

  const templates = useTemplates();
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const openTemplates = useCallback(() => {
    templates.ensureLoaded();
    setTemplatesOpen(true);
  }, [templates]);

  const onFailedPress = useCallback(
    (message: Message) => {
      const job = jobs.current.get(message.id);
      const text = message.content_text ?? '';
      Alert.alert('Message not sent', text.length > 80 ? `${text.slice(0, 80)}…` : text, [
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            jobs.current.delete(message.id);
            removePending(message.id);
          },
        },
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Retry',
          onPress: () => {
            const retryJob: Job = job ?? { kind: 'text', text };
            if (retryJob.kind !== 'template' && windowClosed) {
              Alert.alert('Reply window closed', 'Free text and attachments can no longer be sent. Send an approved template instead.');
              return;
            }
            jobs.current.delete(message.id);
            removePending(message.id);
            queue(retryJob);
          },
        },
      ]);
    },
    [queue, removePending, windowClosed],
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {/* Header */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          paddingTop: insets.top + 8,
          paddingBottom: 12,
          paddingHorizontal: spacing.md,
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))}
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
        <Pressable
          onPress={openProfile}
          disabled={!header?.contact_id}
          accessibilityRole="button"
          accessibilityLabel={`${name}, view customer profile`}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
        >
          <Avatar name={name} uri={header?.contact?.avatar_url} size={40} />
          <View style={{ flex: 1 }}>
            <AppText variant="heading" numberOfLines={1}>
              {name}
            </AppText>
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {header?.contact?.phone
                ? `${header.contact.phone.startsWith('+') ? '' : '+'}${header.contact.phone} · View profile`
                : 'View profile'}
            </AppText>
          </View>
        </Pressable>
      </View>

      {/* Status + assignment (tap to change) */}
      {header ? (
        <Pressable
          onPress={() => setSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`Status ${statusLabel(header.status)}, ${assigneeLabel(header.assigned_agent_id, userId, names)}. ${canManage ? 'Change' : 'View details'}`}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: spacing.lg,
            paddingVertical: 8,
            backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          })}
        >
          <Pill tone={STATUS_TONE[header.status] ?? 'neutral'} label={statusLabel(header.status)} />
          <Pill
            tone={header.assigned_agent_id ? (header.assigned_agent_id === userId ? 'primary' : 'neutral') : 'warning'}
            label={assigneeLabel(header.assigned_agent_id, userId, names)}
            icon={
              header.assigned_agent_id ? (
                <UserCheck size={11} color={header.assigned_agent_id === userId ? colors.primary : colors.textMuted} />
              ) : (
                <UserRound size={11} color={colors.warning} />
              )
            }
          />
          <View style={{ flex: 1 }} />
          {busy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
          <AppText variant="label" tone="primary">
            {canManage ? 'Manage' : 'Details'}
          </AppText>
          <ChevronDown size={16} color={colors.primary} />
        </Pressable>
      ) : null}

      <ConnectionBanner visible={connectionDown} />
      {notFound ? null : <WindowBanner state={replyWindow} />}

      <TemplateSheet
        visible={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        title="Send a template"
        notice={windowClosed ? 'The 24-hour reply window is closed. WhatsApp only allows approved templates until the customer replies.' : undefined}
        templates={templates.templates}
        state={templates.state}
        error={templates.error}
        onRetry={templates.load}
        onSend={sendTemplate}
      />

      {header ? (
        <ConversationActionsSheet
          visible={sheetOpen}
          onClose={() => setSheetOpen(false)}
          status={header.status}
          assignedAgentId={header.assigned_agent_id ?? null}
          currentUserId={userId}
          members={members}
          canManage={canManage}
          busy={busy}
          onStatus={changeStatus}
          onAssign={changeAssignee}
        />
      ) : null}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {notFound ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <EmptyState
              icon={<SearchX size={30} color={colors.primary} />}
              title="Conversation not found"
              message="It may have been deleted, or you no longer have access to it."
              actionLabel="Back to inbox"
              onAction={() => router.replace('/inbox')}
            />
          </View>
        ) : loading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : error && messages.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <EmptyState
              icon={<MessageCircle size={30} color={colors.primary} />}
              title="Could not load messages"
              message={error}
              actionLabel="Try again"
              onAction={reload}
            />
          </View>
        ) : (
          <FlatList
            data={messages}
            inverted
            keyExtractor={(m) => m.id}
            onEndReached={loadOlder}
            onEndReachedThreshold={0.3}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.md, flexGrow: 1 }}
            renderItem={({ item, index }) => {
              // Newest-first list: the item "above" on screen is index + 1.
              const above = messages[index + 1];
              const grouped =
                !!above &&
                isSameDay(above.created_at, item.created_at) &&
                (above.sender_type === 'customer') === (item.sender_type === 'customer');
              const showDay = !above || !isSameDay(above.created_at, item.created_at);
              return (
                <View>
                  {showDay ? (
                    <View style={{ alignItems: 'center', marginTop: 16, marginBottom: 4 }}>
                      <View style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.surfaceMuted }}>
                        <AppText variant="micro" tone="muted">
                          {formatDayLabel(item.created_at)}
                        </AppText>
                      </View>
                    </View>
                  ) : null}
                  <MessageBubble
                    message={item}
                    grouped={grouped && !showDay}
                    onFailedPress={item.status === 'failed' && isPendingId(item.id) ? onFailedPress : undefined}
                    uploadProgress={progress[item.id]}
                    onOpenImage={openImage}
                  />
                </View>
              );
            }}
            ListFooterComponent={
              loadingOlder ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} /> : undefined
            }
            ListEmptyComponent={
              <View style={{ flex: 1, justifyContent: 'center', transform: [{ scaleY: -1 }] }}>
                <EmptyState
                  icon={<MessageCircle size={30} color={colors.primary} />}
                  title="No messages yet"
                  message="Messages with this customer will appear here."
                />
              </View>
            }
          />
        )}
        {notFound ? null : (
          <Composer
            onSend={send}
            bottomInset={insets.bottom}
            windowClosed={windowClosed}
            onOpenTemplates={openTemplates}
            onSendMedia={sendMedia}
          />
        )}
      </KeyboardAvoidingView>

      <ImageViewer source={viewer?.source ?? null} caption={viewer?.caption} onClose={() => setViewer(null)} />
    </View>
  );
}
