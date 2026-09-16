import { VideoView, useVideoPlayer } from 'expo-video';
import { Image, Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';

import type { GalleryMedia } from '../domain/media';
import { formatBytes } from '../services/mediaLibraryService';

export function MediaViewer({ media, onClose }: { media: GalleryMedia | null; onClose: () => void }) {
  return (
    <Modal visible={Boolean(media)} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {media ? <ViewerBody media={media} onClose={onClose} /> : null}
    </Modal>
  );
}

function ViewerBody({ media, onClose }: { media: GalleryMedia; onClose: () => void }) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title} numberOfLines={1}>{media.displayName}</Text>
          <Text style={styles.meta}>
            {media.kind.toUpperCase()} · {formatBytes(media.sizeBytes)} · {media.availability}
          </Text>
        </View>
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.closeButton}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </View>

      <View style={styles.stage}>
        {media.kind === 'video' ? (
          <VideoStage uri={media.uri} />
        ) : (
          <Image source={{ uri: media.uri }} style={styles.image} resizeMode="contain" />
        )}
      </View>

      <View style={styles.footer}>
        <Text style={styles.sourceText}>{media.sourceName || 'My Space library'}</Text>
        <Text style={styles.uriText} numberOfLines={1}>{media.uri}</Text>
      </View>
    </SafeAreaView>
  );
}

function VideoStage({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });

  return (
    <VideoView
      player={player}
      style={styles.video}
      nativeControls
      fullscreenOptions={{ enable: true }}
      allowsPictureInPicture
      contentFit="contain"
    />
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#050505' },
  header: {
    minHeight: 68,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#242424',
    gap: 12,
  },
  headerText: { flex: 1 },
  title: { color: '#f4f4f4', fontSize: 16, fontWeight: '800' },
  meta: { color: '#858585', fontSize: 11, marginTop: 4 },
  closeButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#151515',
    borderWidth: 1,
    borderColor: '#303030',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: { color: '#fff', fontSize: 28, lineHeight: 30, fontWeight: '300' },
  stage: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
  video: { width: '100%', height: '100%' },
  footer: { paddingHorizontal: 16, paddingVertical: 11, borderTopWidth: 1, borderTopColor: '#202020' },
  sourceText: { color: '#ffb000', fontSize: 11, fontWeight: '800' },
  uriText: { color: '#666', fontSize: 10, marginTop: 3 },
});
