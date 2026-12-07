import { useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';

import { AppText } from './ui/AppText';

export interface ViewerSource {
  uri: string;
  headers?: Record<string, string>;
}

/** Full-screen image preview. Android back / the X close it. */
export function ImageViewer({ source, caption, onClose }: { source: ViewerSource | null; caption?: string | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  return (
    <Modal visible={!!source} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.96)' }}>
        {source ? (
          <Image
            source={source}
            resizeMode="contain"
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            style={{ flex: 1 }}
            accessibilityLabel={caption ? `Image: ${caption}` : 'Image'}
          />
        ) : null}
        {loading ? (
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color="#FFFFFF" />
          </View>
        ) : null}
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close image"
          hitSlop={12}
          style={{
            position: 'absolute',
            top: insets.top + 12,
            right: 16,
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(255,255,255,0.15)',
          }}
        >
          <X size={22} color="#FFFFFF" />
        </Pressable>
        {caption ? (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 16, paddingHorizontal: 20 }}>
            <AppText color="#FFFFFF" style={{ textAlign: 'center' }}>
              {caption}
            </AppText>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
