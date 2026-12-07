import { isRunningInExpoGo } from 'expo';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import {
  describeError,
  describeTapData,
  responseKey,
  notificationChannelMode,
  type ChannelMode,
  NOTIFICATION_KIND,
  notificationIdentifier,
  parseNotificationTarget,
  withTimeout,
} from './notification-logic';

// LOCAL notifications only (Phase 5 / Feature 4). This module never asks for
// a push token, never registers the device anywhere and never talks to
// Firebase — none of those APIs are imported. Works in Expo Go on Android
// (SDK 53+ removed only REMOTE push from Expo Go).

export const MESSAGES_CHANNEL_ID = 'messages';

// Show notifications while the app is in the foreground too (the provider
// already skips the chat that is open on screen). On Android,
// shouldPlaySound: false would suppress the heads-up banner, so it stays on.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Logs with a fixed tag so failures show up in the Metro terminal. */
export function logNotificationError(step: string, e: unknown): void {
  console.error(`[notifications] ${step} failed: ${describeError(e)}`);
}

/**
 * Expo Go on Android cannot create or read notification channels: both calls
 * fail natively with a NullPointerException (expo/expo#53907, open, SDK 58).
 * There, no channel is created or named, so expo-notifications presents on
 * its built-in high-importance fallback channel. Real builds use our own.
 */
export const CHANNEL_MODE: ChannelMode = notificationChannelMode(Platform.OS, isRunningInExpoGo());

let warnedExpoGo = false;
function warnExpoGoChannelOnce(): void {
  if (warnedExpoGo) return;
  warnedExpoGo = true;
  console.warn(
    '[notifications] Expo Go on Android: custom notification channels are unavailable ' +
      '(native NullPointerException, https://github.com/expo/expo/issues/53907). ' +
      'Skipping channel creation; notifications use Expo’s default high-importance channel. ' +
      'A development or production build uses the "Customer messages" channel.',
  );
}

let channelReady: Promise<void> | null = null;

/**
 * Android 8+ needs a channel; on Android 13+ the permission prompt only
 * appears once a channel exists, so this runs before any permission request.
 * A failure is NOT cached: the next call tries again.
 * In Expo Go on Android it does nothing (see CHANNEL_MODE) and says so once.
 */
export function ensureMessagesChannel(): Promise<void> {
  if (CHANNEL_MODE === 'not-android') return Promise.resolve();
  if (CHANNEL_MODE === 'expo-go-default') {
    warnExpoGoChannelOnce();
    return Promise.resolve();
  }
  if (channelReady) return channelReady;
  const pending = withTimeout(
    Notifications.setNotificationChannelAsync(MESSAGES_CHANNEL_ID, {
      name: 'Customer messages',
      description: 'New WhatsApp messages from customers',
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: '#7C3AED',
    }),
    8000,
    'Creating the notification channel',
  ).then(
    () => undefined,
    (e: unknown) => {
      channelReady = null; // allow a retry
      throw e;
    },
  );
  channelReady = pending;
  return pending;
}

export interface PermissionState {
  granted: boolean;
  canAskAgain: boolean;
}

function toState(p: { granted?: boolean; canAskAgain?: boolean; status?: string }): PermissionState {
  // `granted` is the documented field; `status` is a fallback for older shapes.
  const granted = p.granted ?? p.status === 'granted';
  return { granted: !!granted, canAskAgain: p.canAskAgain ?? !granted };
}

/** Reads the current permission only (no channel needed, no prompt). */
export async function getPermission(): Promise<PermissionState> {
  return toState(await withTimeout(Notifications.getPermissionsAsync(), 8000, 'Reading the notification permission'));
}

/**
 * Shows the system prompt (if Android still allows asking). The channel is
 * created first because Android 13+ only prompts once one exists; if that
 * fails the request is still attempted and the channel error is logged.
 */
export async function requestPermission(): Promise<PermissionState> {
  try {
    await ensureMessagesChannel();
  } catch (e) {
    logNotificationError('Creating the notification channel', e);
  }
  // Generous timeout: the user may take a while to answer the prompt.
  return toState(await withTimeout(Notifications.requestPermissionsAsync(), 120_000, 'The notification permission request'));
}

/**
 * The channel id to put on a notification, or undefined to let
 * expo-notifications use its default channel. Only names our channel once it
 * really exists; a creation failure is logged (not hidden) and the
 * notification still shows on the default channel.
 */
export async function usableChannelId(): Promise<string | undefined> {
  if (CHANNEL_MODE !== 'custom') {
    if (CHANNEL_MODE === 'expo-go-default') warnExpoGoChannelOnce();
    return undefined;
  }
  try {
    await ensureMessagesChannel();
    return MESSAGES_CHANNEL_ID;
  } catch (e) {
    logNotificationError('Creating the notification channel', e);
    return undefined;
  }
}

/** Show one message notification now (identifier = message id → no duplicates). */
export async function presentMessageNotification(input: {
  messageId: string;
  conversationId: string;
  title: string;
  body: string;
}): Promise<void> {
  const channelId = await usableChannelId();
  await Notifications.scheduleNotificationAsync({
    identifier: notificationIdentifier(input.messageId),
    content: {
      title: input.title,
      body: input.body,
      color: '#7C3AED',
      data: { kind: NOTIFICATION_KIND, conversationId: input.conversationId },
    },
    // Immediate. With no channel named, the default (fallback) channel is used.
    trigger: channelId ? { channelId } : null,
  });
}

/**
 * Interprets one tap and LOGS the outcome, so a test in Metro shows whether
 * the tap reached the app and what it carried (data shape only, no values).
 * Returns the conversation to open, or null.
 */
export function readTap(response: Notifications.NotificationResponse, source: 'listener' | 'last-response'): {
  key: string;
  target: string | null;
} {
  const request = response.notification.request;
  const key = responseKey({
    identifier: request.identifier,
    actionIdentifier: response.actionIdentifier,
    date: response.notification.date,
  });
  const target = parseNotificationTarget(request.content.data);
  console.info(
    `[notifications] tap received via ${source}: ${target ? 'opening its conversation' : 'no conversation to open'} ` +
      `(${describeTapData(request.content.data)})`,
  );
  return { key, target };
}

/** Live taps while the JavaScript runtime is up (foreground/background). */
export function onNotificationTap(handler: (response: Notifications.NotificationResponse) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener(handler);
  return () => sub.remove();
}

/** Forget the stored tap once handled, so it is never replayed. */
export function clearHandledTap(): void {
  try {
    Notifications.clearLastNotificationResponse();
  } catch (e) {
    logNotificationError('Clearing the handled notification tap', e);
  }
}

/** Remove a chat's notifications from the tray once it has been opened. */
export async function dismissConversationNotifications(conversationId: string): Promise<void> {
  const presented = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    presented
      .filter((n) => parseNotificationTarget(n.request.content.data) === conversationId)
      .map((n) => Notifications.dismissNotificationAsync(n.request.identifier)),
  );
}
