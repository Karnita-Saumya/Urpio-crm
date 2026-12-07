import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';

import { contactDisplayName } from '@/lib/format';
import { describeError, notificationContent, shouldNotify, NOTIFICATION_KIND } from '@/lib/notification-logic';
import {
  clearHandledTap,
  ensureMessagesChannel,
  getPermission,
  logNotificationError,
  onNotificationTap,
  presentMessageNotification,
  readTap,
  requestPermission as requestOsPermission,
  usableChannelId,
  type PermissionState,
} from '@/lib/notifications';
import { supabase } from '@/lib/supabase';
import type { Contact, Message } from '@/lib/types';

import { useAuth } from './AuthProvider';

// LOCAL notifications for new customer messages. The source is the same
// Supabase realtime feed the inbox uses (RLS-scoped to the signed-in user);
// the app itself shows the notification. No push tokens, no remote push, no
// device registration. Works while the app is running (foreground or
// recently backgrounded); a fully closed app receives nothing (that needs
// remote push, out of scope).

const ENABLED_KEY = 'urpio.notify-enabled';
const PREVIEW_KEY = 'urpio.notify-preview';

interface NotificationsState {
  enabled: boolean;
  showPreview: boolean;
  permission: PermissionState | null;
  /** 'loading' until the first read finishes; 'error' if it failed (see permissionError). */
  permissionStatus: 'loading' | 'ready' | 'error';
  permissionError: string | null;
  /** Re-reads the permission (never throws). */
  refreshPermission: () => Promise<void>;
  setEnabled: (next: boolean) => void;
  setShowPreview: (next: boolean) => void;
  /** Shows the system prompt if Android still allows it (never throws). */
  requestPermission: () => Promise<void>;
  /** Schedules a local test notification (5 s) for the most recent conversation. */
  sendTestNotification: () => Promise<string>;
  /** Conversation a tapped notification asked to open, until consumed. */
  pendingConversationId: string | null;
  consumePending: () => void;
  /** The chat on screen (null when none): it does not notify. */
  setActiveConversation: (id: string | null) => void;
}

const Ctx = createContext<NotificationsState | null>(null);

async function contactNameFor(conversationId: string): Promise<string> {
  const { data } = await supabase
    .from('conversations')
    .select('contact:contacts(name, phone, wa_username)')
    .eq('id', conversationId)
    .maybeSingle<{ contact: Pick<Contact, 'name' | 'phone' | 'wa_username'> | null }>();
  return contactDisplayName(data?.contact as Contact | null);
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session, profile } = useAuth();
  const userId = session?.user.id ?? null;
  const accountId = profile?.account_id ?? null;

  const [enabled, setEnabledState] = useState(true);
  const [showPreview, setShowPreviewState] = useState(true);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [pendingConversationId, setPending] = useState<string | null>(null);

  const applyPermission = useCallback((p: PermissionState) => {
    setPermission(p);
    setPermissionError(null);
    setPermissionStatus('ready');
  }, []);
  const failPermission = useCallback((step: string, e: unknown) => {
    logNotificationError(step, e);
    setPermissionError(describeError(e));
    setPermissionStatus('error');
  }, []);

  const refreshPermission = useCallback(async () => {
    try {
      applyPermission(await getPermission());
    } catch (e) {
      failPermission('Reading the notification permission', e);
    }
  }, [applyPermission, failPermission]);

  const requestPermission = useCallback(async () => {
    try {
      applyPermission(await requestOsPermission());
    } catch (e) {
      failPermission('Requesting the notification permission', e);
    }
  }, [applyPermission, failPermission]);

  // Read inside the realtime callback without re-subscribing.
  const live = useRef({ enabled: true, showPreview: true, granted: false });
  useEffect(() => {
    live.current = { enabled, showPreview, granted: !!permission?.granted };
  }, [enabled, showPreview, permission]);
  const activeConversation = useRef<string | null>(null);
  const appState = useRef<string>(AppState.currentState ?? 'active');
  const names = useRef(new Map<string, string>());

  // Saved preferences.
  useEffect(() => {
    Promise.all([SecureStore.getItemAsync(ENABLED_KEY), SecureStore.getItemAsync(PREVIEW_KEY)])
      .then(([e, p]) => {
        if (e !== null) setEnabledState(e === '1');
        if (p !== null) setShowPreviewState(p === '1');
      })
      .catch(() => {});
  }, []);

  // After sign-in: read the permission (independent of the channel), create
  // the channel in parallel, then ask ONCE per session if Android still
  // allows asking. Every failure is logged and shown — nothing is swallowed.
  const askedThisSession = useRef(false);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    ensureMessagesChannel().catch((e: unknown) => logNotificationError('Creating the notification channel', e));
    getPermission()
      .then(async (p) => {
        if (!active) return;
        applyPermission(p);
        if (!p.granted && p.canAskAgain && live.current.enabled && !askedThisSession.current) {
          askedThisSession.current = true;
          const asked = await requestOsPermission();
          if (active) applyPermission(asked);
        }
      })
      .catch((e: unknown) => {
        if (active) failPermission('Checking the notification permission', e);
      });
    return () => {
      active = false;
    };
  }, [userId, applyPermission, failPermission]);

  // Re-read the permission when returning from the phone's Settings app.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      appState.current = state;
      if (state === 'active') refreshPermission();
    });
    return () => sub.remove();
  }, [refreshPermission]);

  // Taps. Two paths, de-duplicated per tap:
  //  1. useLastNotificationResponse — the tap that launched/resumed the app.
  //     It updates when the native side delivers the response, which on a
  //     cold start can be AFTER this provider mounts (the root layout renders
  //     nothing until fonts load), so a one-off read at mount could miss it.
  //  2. the live listener — taps while the JS runtime is running.
  const handledTaps = useRef(new Set<string>());
  const handleTap = useCallback((response: Notifications.NotificationResponse, source: 'listener' | 'last-response') => {
    const { key, target } = readTap(response, source);
    if (handledTaps.current.has(key)) return;
    handledTaps.current.add(key);
    clearHandledTap();
    if (target) setPending(target);
  }, []);

  const lastResponse = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!lastResponse) return; // undefined = still checking, null = none
    // Deferred so state is not set synchronously inside the effect.
    Promise.resolve()
      .then(() => handleTap(lastResponse, 'last-response'))
      .catch((e: unknown) => logNotificationError('Handling the notification that opened the app', e));
  }, [lastResponse, handleTap]);

  useEffect(() => onNotificationTap((response) => handleTap(response, 'listener')), [handleTap]);

  // New customer messages → local notification (unless that chat is open).
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`mobile-notify-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: 'sender_type=eq.customer' },
        async (payload) => {
          const row = payload.new as Message;
          const ok = shouldNotify({
            senderType: row.sender_type,
            conversationId: row.conversation_id,
            appState: appState.current,
            activeConversationId: activeConversation.current,
            enabled: live.current.enabled,
            permitted: live.current.granted,
            signedIn: true,
          });
          if (!ok) return;
          let name = names.current.get(row.conversation_id);
          if (!name) {
            name = await contactNameFor(row.conversation_id).catch(() => 'New customer');
            names.current.set(row.conversation_id, name);
          }
          const { title, body } = notificationContent({
            contactName: name,
            contentType: row.content_type,
            contentText: row.content_text,
            showPreview: live.current.showPreview,
          });
          presentMessageNotification({ messageId: row.id, conversationId: row.conversation_id, title, body }).catch(
            (e: unknown) => logNotificationError('Showing a message notification', e),
          );
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    SecureStore.setItemAsync(ENABLED_KEY, next ? '1' : '0').catch(() => {});
  }, []);
  const setShowPreview = useCallback((next: boolean) => {
    setShowPreviewState(next);
    SecureStore.setItemAsync(PREVIEW_KEY, next ? '1' : '0').catch(() => {});
  }, []);

  // A local-only test: no database writes, no WhatsApp. Targets the most
  // recent conversation so tapping it exercises the navigation path.
  const sendTestNotification = useCallback(async () => {
    if (!accountId) throw new Error('Your workspace is still loading.');
    const { data } = await supabase
      .from('conversations')
      .select('id, contact:contacts(name, phone, wa_username)')
      .eq('account_id', accountId)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle<{ id: string; contact: Contact | null }>();
    const name = contactDisplayName(data?.contact ?? null);
    const { title, body } = notificationContent({
      contactName: data ? name : 'URPIO',
      contentType: 'text',
      contentText: 'This is a local test notification. Tap to open the conversation.',
      showPreview: live.current.showPreview,
    });
    // Names our channel only when it exists (never in Expo Go on Android).
    const channelId = await usableChannelId();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `Test · ${title}`,
        body,
        color: '#7C3AED',
        data: data ? { kind: NOTIFICATION_KIND, conversationId: data.id } : {},
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 5,
        ...(channelId ? { channelId } : {}),
      },
    });
    console.info(
      `[notifications] test notification scheduled in 5 s (${data ? 'tap opens the most recent conversation' : 'no conversation to open'})`,
    );
    return data ? name : 'URPIO';
  }, [accountId]);

  const consumePending = useCallback(() => setPending(null), []);
  const setActiveConversation = useCallback((id: string | null) => {
    activeConversation.current = id;
  }, []);

  const value = useMemo<NotificationsState>(
    () => ({
      enabled,
      showPreview,
      permission,
      permissionStatus,
      permissionError,
      refreshPermission,
      setEnabled,
      setShowPreview,
      requestPermission,
      sendTestNotification,
      pendingConversationId,
      consumePending,
      setActiveConversation,
    }),
    [
      enabled,
      showPreview,
      permission,
      permissionStatus,
      permissionError,
      refreshPermission,
      setEnabled,
      setShowPreview,
      requestPermission,
      sendTestNotification,
      pendingConversationId,
      consumePending,
      setActiveConversation,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNotificationSettings(): NotificationsState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useNotificationSettings must be used inside <NotificationsProvider>');
  return ctx;
}
