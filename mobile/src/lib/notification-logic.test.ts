// Run: npm test   (node --test src/lib)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  describeError,
  describeTapData,
  notificationChannelMode,
  responseKey,
  withTimeout,
  NOTIFICATION_KIND,
  notificationContent,
  notificationIdentifier,
  parseNotificationTarget,
  permissionView,
  shouldNotify,
  type NotifyContext,
} from './notification-logic.ts';

const C1 = '11111111-2222-4333-8444-555555555555';
const C2 = '99999999-2222-4333-8444-555555555555';
const base: NotifyContext = {
  senderType: 'customer',
  conversationId: C1,
  appState: 'background',
  activeConversationId: null,
  enabled: true,
  permitted: true,
  signedIn: true,
};

describe('shouldNotify', () => {
  it('notifies for a customer message while the app is in the background', () => {
    assert.equal(shouldNotify(base), true);
  });
  it('notifies in the foreground when a DIFFERENT chat (or no chat) is open', () => {
    assert.equal(shouldNotify({ ...base, appState: 'active', activeConversationId: C2 }), true);
    assert.equal(shouldNotify({ ...base, appState: 'active', activeConversationId: null }), true);
  });
  it('stays quiet for the chat the user is looking at', () => {
    assert.equal(shouldNotify({ ...base, appState: 'active', activeConversationId: C1 }), false);
  });
  it('still notifies for the open chat once the app is backgrounded', () => {
    assert.equal(shouldNotify({ ...base, appState: 'background', activeConversationId: C1 }), true);
  });
  it('never notifies for agent/bot messages, when disabled, unpermitted or signed out', () => {
    assert.equal(shouldNotify({ ...base, senderType: 'agent' }), false);
    assert.equal(shouldNotify({ ...base, senderType: 'bot' }), false);
    assert.equal(shouldNotify({ ...base, enabled: false }), false);
    assert.equal(shouldNotify({ ...base, permitted: false }), false);
    assert.equal(shouldNotify({ ...base, signedIn: false }), false);
    assert.equal(shouldNotify({ ...base, conversationId: '' }), false);
  });
});

describe('notificationContent', () => {
  it('uses the contact name and the message text', () => {
    assert.deepEqual(notificationContent({ contactName: 'TEST Priya', contentType: 'text', contentText: 'Hi there', showPreview: true }), {
      title: 'TEST Priya',
      body: 'Hi there',
    });
  });
  it('labels media and keeps a caption', () => {
    assert.equal(notificationContent({ contactName: 'A', contentType: 'image', contentText: null, showPreview: true }).body, '📷 Photo');
    assert.equal(notificationContent({ contactName: 'A', contentType: 'document', contentText: 'invoice.pdf', showPreview: true }).body, '📄 Document · invoice.pdf');
  });
  it('hides the content when previews are off', () => {
    assert.deepEqual(notificationContent({ contactName: 'A', contentType: 'text', contentText: 'secret', showPreview: false }), {
      title: 'A',
      body: 'New message',
    });
  });
  it('collapses whitespace, truncates long bodies and falls back for blanks', () => {
    const long = notificationContent({ contactName: 'A', contentType: 'text', contentText: `a\n\n${'x'.repeat(300)}`, showPreview: true }).body;
    assert.equal(long.length, 140);
    assert.ok(long.startsWith('a x') && long.endsWith('…'));
    assert.equal(notificationContent({ contactName: '  ', contentType: 'text', contentText: '  ', showPreview: true }).title, 'New customer');
    assert.equal(notificationContent({ contactName: 'A', contentType: 'text', contentText: '  ', showPreview: true }).body, 'New message');
  });
});

describe('notificationIdentifier / parseNotificationTarget', () => {
  it('is stable per message', () => {
    assert.equal(notificationIdentifier('abc'), 'msg-abc');
  });
  it('accepts only our own notifications with a valid conversation id', () => {
    assert.equal(parseNotificationTarget({ kind: NOTIFICATION_KIND, conversationId: C1 }), C1);
    assert.equal(parseNotificationTarget({ kind: 'other', conversationId: C1 }), null);
    assert.equal(parseNotificationTarget({ kind: NOTIFICATION_KIND, conversationId: '../../settings' }), null);
    assert.equal(parseNotificationTarget({ kind: NOTIFICATION_KIND, conversationId: 42 }), null);
    assert.equal(parseNotificationTarget(null), null);
    assert.equal(parseNotificationTarget('x'), null);
  });
});

describe('notificationChannelMode', () => {
  it('uses the custom channel on Android outside Expo Go', () => {
    assert.equal(notificationChannelMode('android', false), 'custom');
  });
  it('avoids channel APIs in Expo Go on Android (expo/expo#53907)', () => {
    assert.equal(notificationChannelMode('android', true), 'expo-go-default');
  });
  it('has no channels off Android', () => {
    assert.equal(notificationChannelMode('ios', true), 'not-android');
    assert.equal(notificationChannelMode('ios', false), 'not-android');
    assert.equal(notificationChannelMode('web', false), 'not-android');
  });
});

describe('describeError', () => {
  it('reads Error, string and native error objects', () => {
    assert.equal(describeError(new Error('boom')), 'boom');
    assert.equal(describeError('plain'), 'plain');
    assert.equal(describeError({ message: 'native failed', code: 'ERR_X' }), 'native failed (ERR_X)');
    assert.equal(describeError({ message: 'no code' }), 'no code');
    assert.equal(describeError(undefined), 'Unknown error');
    assert.equal(describeError({}), 'Unknown error');
  });
});

describe('withTimeout', () => {
  it('passes through a value that arrives in time', async () => {
    assert.equal(await withTimeout(Promise.resolve(7), 1000, 'x'), 7);
  });
  it('passes through a rejection unchanged', async () => {
    await assert.rejects(withTimeout(Promise.reject(new Error('nope')), 1000, 'x'), /nope/);
  });
  it('rejects with a labelled timeout when the promise never settles', async () => {
    await assert.rejects(withTimeout(new Promise(() => {}), 20, 'Reading permission'), /Reading permission timed out/);
  });
});

describe('responseKey / describeTapData', () => {
  it('keys one tap uniquely and stably', () => {
    const a = { identifier: 'msg-1', actionIdentifier: 'expo.modules.notifications.actions.DEFAULT', date: 1000 };
    assert.equal(responseKey(a), responseKey({ ...a }));
    assert.notEqual(responseKey(a), responseKey({ ...a, date: 1001 }));
    assert.notEqual(responseKey(a), responseKey({ ...a, identifier: 'msg-2' }));
  });
  it('describes data shape without leaking values', () => {
    assert.equal(describeTapData({ kind: NOTIFICATION_KIND, conversationId: C1 }), 'keys=[kind,conversationId] kind=urpio.message');
    assert.equal(describeTapData({}), 'keys=[] kind=undefined');
    assert.equal(describeTapData(null), 'no data (null)');
    assert.equal(describeTapData(undefined), 'no data (undefined)');
    assert.ok(!describeTapData({ kind: NOTIFICATION_KIND, conversationId: C1 }).includes(C1));
  });
});

describe('permissionView', () => {
  it('maps permission status to the Settings action', () => {
    assert.equal(permissionView({ granted: true, canAskAgain: true }), 'granted');
    assert.equal(permissionView({ granted: false, canAskAgain: true }), 'ask');
    assert.equal(permissionView({ granted: false, canAskAgain: false }), 'blocked');
  });
});
