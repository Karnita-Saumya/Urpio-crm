import { useState } from 'react';
import { Image, View } from 'react-native';
import { CircleAlert, FileText, Play, Send } from 'lucide-react-native';

import { formatBytes, validateAttachment, type PickedFile } from '@/lib/media-logic';
import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './ui/AppText';
import { BottomSheet } from './ui/BottomSheet';
import { Button } from './ui/Button';
import { TextField } from './ui/TextField';

interface Props {
  file: PickedFile | null;
  onCancel: () => void;
  onSend: (file: PickedFile, caption: string) => void;
}

const TITLES = { image: 'Send photo', video: 'Send video', document: 'Send document' } as const;

/** Review a picked file (preview, size, caption) before it is uploaded and sent. */
export function AttachmentPreview({ file, onCancel, onSend }: Props) {
  const { colors, radii } = useTheme();
  const [caption, setCaption] = useState('');
  const problem = file ? validateAttachment(file) : null;

  const close = () => {
    setCaption('');
    onCancel();
  };

  return (
    <BottomSheet visible={!!file} title={file ? TITLES[file.kind] : ''} onClose={close}>
      {file ? (
        <View style={{ paddingHorizontal: 8, gap: 14, paddingBottom: 8 }}>
          {file.kind === 'image' ? (
            <Image
              source={{ uri: file.uri }}
              resizeMode="contain"
              accessibilityLabel="Selected photo"
              style={{ width: '100%', height: 260, borderRadius: radii.lg, backgroundColor: colors.surfaceMuted }}
            />
          ) : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                padding: 14,
                borderRadius: radii.lg,
                backgroundColor: file.kind === 'video' ? '#14141F' : colors.surfaceMuted,
              }}
            >
              {file.kind === 'video' ? <Play size={26} color="#FFFFFF" fill="#FFFFFF" /> : <FileText size={26} color={colors.primary} />}
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong" numberOfLines={2} color={file.kind === 'video' ? '#FFFFFF' : undefined}>
                  {file.name}
                </AppText>
              </View>
            </View>
          )}

          <AppText variant="caption" tone="muted">
            {[file.mime, typeof file.size === 'number' ? formatBytes(file.size) : null].filter(Boolean).join(' · ')}
          </AppText>

          {problem ? (
            <View style={{ flexDirection: 'row', gap: 8, padding: 12, borderRadius: radii.md, backgroundColor: colors.dangerSoft }}>
              <CircleAlert size={18} color={colors.danger} />
              <AppText variant="label" tone="danger" style={{ flex: 1 }}>
                {problem}
              </AppText>
            </View>
          ) : (
            <TextField
              label={file.kind === 'document' ? 'Caption (optional — the file name is used otherwise)' : 'Caption (optional)'}
              value={caption}
              onChangeText={setCaption}
              placeholder="Add a caption"
              maxLength={1024}
            />
          )}

          <Button
            title="Send"
            icon={<Send size={18} color={colors.onPrimary} />}
            disabled={!!problem}
            onPress={() => {
              onSend(file, caption);
              setCaption('');
            }}
          />
        </View>
      ) : null}
    </BottomSheet>
  );
}
