import { router } from 'expo-router';
import { useEffect } from 'react';
import { Alert } from 'react-native';

import { useTemplates } from '@/hooks/useTemplates';
import { ApiError, sendTemplateMessage } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import type { MessageTemplate, TemplateSendPayload } from '@/lib/template-logic';

import { TemplateSheet } from './TemplateSheet';

interface Props {
  visible: boolean;
  onClose: () => void;
  contact: { id: string; account_id: string; name: string };
}

async function findConversation(contactId: string, accountId: string): Promise<string | null> {
  const { data } = await supabase
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}

/**
 * First contact with a customer who has never written: WhatsApp only allows
 * an approved template. Uses the same send route as the web ("Send template"
 * from a contact): `contact_id` lets the server find or create the thread.
 */
export function StartConversationSheet({ visible, onClose, contact }: Props) {
  const templates = useTemplates();
  const { ensureLoaded } = templates;

  useEffect(() => {
    if (visible) ensureLoaded();
  }, [visible, ensureLoaded]);

  const send = async (_template: MessageTemplate, payload: TemplateSendPayload): Promise<boolean> => {
    try {
      await sendTemplateMessage({ contactId: contact.id }, payload);
    } catch (e) {
      const reason = e instanceof ApiError ? e.message : 'The template could not be sent.';
      // The server may already have created the (empty) conversation.
      const conversationId = await findConversation(contact.id, contact.account_id);
      Alert.alert(
        'Not sent',
        reason,
        conversationId
          ? [
              { text: 'Stay here', style: 'cancel' },
              {
                text: 'Open conversation',
                onPress: () => {
                  onClose();
                  router.push({ pathname: '/conversation/[id]', params: { id: conversationId, name: contact.name } });
                },
              },
            ]
          : undefined,
      );
      return false; // keep the sheet open so the agent can retry
    }

    const conversationId = await findConversation(contact.id, contact.account_id);
    onClose();
    if (conversationId) {
      router.push({ pathname: '/conversation/[id]', params: { id: conversationId, name: contact.name } });
    }
    return true;
  };

  return (
    <TemplateSheet
      visible={visible}
      onClose={onClose}
      title={`Start conversation with ${contact.name}`}
      notice="This customer has not messaged you yet. WhatsApp only allows an approved template as the first message."
      templates={templates.templates}
      state={templates.state}
      error={templates.error}
      onRetry={templates.load}
      onSend={send}
    />
  );
}
