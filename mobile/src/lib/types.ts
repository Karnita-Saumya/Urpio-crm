// Row shapes the app reads. These mirror the EXISTING CRM tables (see the web
// app's src/types/index.ts); the app creates no tables of its own.

export type ConversationStatus = 'open' | 'pending' | 'closed';
export type SenderType = 'customer' | 'agent' | 'bot';
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export interface Contact {
  id: string;
  account_id: string;
  phone: string;
  name?: string | null;
  email?: string | null;
  company?: string | null;
  avatar_url?: string | null;
  wa_username?: string | null;
  created_at: string;
  tags?: Tag[];
}

export interface Conversation {
  id: string;
  account_id: string;
  contact_id: string;
  status: ConversationStatus;
  assigned_agent_id?: string | null;
  last_message_text?: string | null;
  last_message_at?: string | null;
  unread_count: number;
  created_at: string;
  contact?: Contact | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_type: SenderType;
  sender_id?: string | null;
  content_type: string;
  content_text?: string | null;
  media_url?: string | null;
  /** MIME type of inbound media (migration 039); null for older/outbound rows. */
  media_type?: string | null;
  template_name?: string | null;
  status: MessageStatus;
  created_at: string;
}

export interface Notification {
  id: string;
  account_id: string;
  user_id: string;
  type: string;
  conversation_id?: string | null;
  contact_id?: string | null;
  title: string;
  body?: string | null;
  read_at?: string | null;
  created_at: string;
}

export interface Profile {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  avatar_url?: string | null;
  account_id?: string | null;
  account_role?: string | null;
}
