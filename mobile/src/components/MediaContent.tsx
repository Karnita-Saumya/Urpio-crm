import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Pressable, View } from 'react-native';
import { FileText, ImageOff, Mic, Play, RotateCw } from 'lucide-react-native';

import { env } from '@/lib/env';
import { fileNameFromUrl, resolveMediaSource } from '@/lib/media-logic';
import type { Message } from '@/lib/types';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/ThemeProvider';

import type { ViewerSource } from './ImageViewer';
import { AppText } from './ui/AppText';

export const MEDIA_KINDS = new Set(['image', 'video', 'document', 'audio']);

interface Props {
  message: Message;
  outgoing: boolean;
  /** 0..1 while the file is still uploading from this device. */
  uploadProgress?: number;
  onOpenImage: (source: ViewerSource) => void;
}

const isLocal = (uri: string) => /^(file|content):/i.test(uri);

/** Display name for a document bubble (local pending files carry it in content_text). */
export function documentName(message: Pick<Message, 'media_url' | 'content_text'>): string {
  if (message.media_url && isLocal(message.media_url)) return message.content_text || 'Document';
  return fileNameFromUrl(message.media_url);
}

function ProgressOverlay({ progress }: { progress: number }) {
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0,0,0,0.45)',
        gap: 6,
      }}
    >
      <ActivityIndicator color="#FFFFFF" />
      <AppText variant="label" color="#FFFFFF">
        {`Uploading ${Math.round(progress * 100)}%`}
      </AppText>
    </View>
  );
}

/** Image / video / document / audio content of a message bubble. */
export function MediaContent({ message, outgoing, uploadProgress, onOpenImage }: Props) {
  const { colors, radii } = useTheme();
  const { session } = useAuth();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [aspect, setAspect] = useState(4 / 3);

  const source = resolveMediaSource(message.media_url, { apiUrl: env.apiUrl, supabaseUrl: env.supabaseUrl });
  // The user's token goes ONLY to the CRM's own media proxy (auth === true).
  const headers: Record<string, string> | undefined =
    source?.auth && session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : undefined;
  const fg = outgoing ? colors.bubbleOutText : colors.bubbleInText;
  const sub = outgoing ? 'rgba(255,255,255,0.75)' : colors.textSubtle;
  const uploading = typeof uploadProgress === 'number';

  const openExternally = () => {
    if (!source || uploading) return;
    if (isLocal(source.uri)) return; // still on this device
    if (source.auth) {
      Alert.alert(
        'Open in the web app',
        'This file is stored securely by WhatsApp and can only be opened in the URPIO web app for now.',
      );
      return;
    }
    Linking.openURL(source.uri).catch(() => Alert.alert('Cannot open file', 'No app on this phone can open this file.'));
  };

  if (message.content_type === 'image') {
    const width = 220;
    return (
      <Pressable
        onPress={() => source && !failed && !uploading && onOpenImage({ uri: source.uri, headers })}
        accessibilityRole="imagebutton"
        accessibilityLabel={message.content_text ? `Image: ${message.content_text}` : 'Image, tap to view'}
        style={{ width, height: Math.min(320, Math.max(120, width / aspect)), borderRadius: radii.lg, overflow: 'hidden', backgroundColor: colors.surfaceMuted }}
      >
        {source && !failed ? (
          <Image
            key={attempt}
            source={{ uri: source.uri, headers }}
            resizeMode="cover"
            onLoad={(e) => {
              const { width: w, height: h } = e.nativeEvent.source;
              if (w && h) setAspect(w / h);
            }}
            onError={() => setFailed(true)}
            style={{ width: '100%', height: '100%' }}
          />
        ) : (
          <Pressable
            onPress={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
            accessibilityRole="button"
            accessibilityLabel="Image failed to load. Tap to retry"
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 }}
          >
            <ImageOff size={26} color={colors.textSubtle} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <RotateCw size={12} color={colors.textMuted} />
              <AppText variant="caption" tone="muted">
                {source ? 'Tap to retry' : 'Image unavailable'}
              </AppText>
            </View>
          </Pressable>
        )}
        {uploading ? <ProgressOverlay progress={uploadProgress} /> : null}
      </Pressable>
    );
  }

  if (message.content_type === 'video') {
    return (
      <Pressable
        onPress={openExternally}
        accessibilityRole="button"
        accessibilityLabel="Video, tap to play"
        style={{ width: 220, height: 140, borderRadius: radii.lg, overflow: 'hidden', backgroundColor: '#14141F', alignItems: 'center', justifyContent: 'center', gap: 8 }}
      >
        <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
          <Play size={24} color="#FFFFFF" fill="#FFFFFF" />
        </View>
        <AppText variant="caption" color="rgba(255,255,255,0.85)">
          {source?.auth ? 'Video · open in web app' : 'Video · tap to play'}
        </AppText>
        {uploading ? <ProgressOverlay progress={uploadProgress} /> : null}
      </Pressable>
    );
  }

  // Document / audio: a compact file row.
  const isAudio = message.content_type === 'audio';
  const name = isAudio ? 'Voice message' : documentName(message);
  return (
    <Pressable
      onPress={openExternally}
      accessibilityRole="button"
      accessibilityLabel={`${name}, tap to open`}
      style={{
        minWidth: 200,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 10,
        borderRadius: radii.md,
        backgroundColor: outgoing ? 'rgba(255,255,255,0.14)' : colors.surfaceMuted,
      }}
    >
      {isAudio ? <Mic size={22} color={fg} /> : <FileText size={22} color={fg} />}
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong" color={fg} numberOfLines={2}>
          {name}
        </AppText>
        {uploading ? (
          <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(127,127,127,0.3)', overflow: 'hidden' }}>
            <View style={{ width: `${Math.round(uploadProgress * 100)}%`, height: 4, backgroundColor: fg }} />
          </View>
        ) : (
          <AppText variant="caption" color={sub}>
            {source?.auth ? 'Open in web app' : 'Tap to open'}
          </AppText>
        )}
      </View>
    </Pressable>
  );
}
