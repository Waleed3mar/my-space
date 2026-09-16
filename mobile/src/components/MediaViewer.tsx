import { VideoView, useVideoPlayer } from 'expo-video';
import { useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';

import type { GalleryMedia } from '../domain/media';
import { formatBytes } from '../services/mediaLibraryService';
import { downloadRemoteMedia } from '../services/syncService';

export function MediaViewer({
  media,
  localDeviceId,
  onClose,
  onDownloaded,
}: {
  media: GalleryMedia | null;
  localDeviceId: string;
  onClose: () => void;
  onDownloaded: (assetId: string) => Promise<void> | void;
}) {
  return (
    <Modal visible={Boolean(media)} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {media ? (
        <ViewerBody
          media={media}
          localDeviceId={localDeviceId}
          onClose={onClose}
          onDownloaded={onDownloaded}
        />
      ) : null}
    </Modal>
  );
}

function ViewerBody({
  media,
  localDeviceId,
  onClose,
  onDownloaded,
}: {
  media: GalleryMedia;
  localDeviceId: string;
  onClose: () => void;
  onDownloaded: (assetId: string) => Promise<void> | void;
}) {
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
        {media.availability === 'remote' ? (
          <RemoteStage media={media} localDeviceId={localDeviceId} onDownloaded={onDownloaded} />
        ) : media.kind === 'video' ? (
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

function RemoteStage({
  media,
  localDeviceId,
  onDownloaded,
}: {
  media: GalleryMedia;
  localDeviceId: string;
  onDownloaded: (assetId: string) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function download() {
    setBusy(true);
    setError('');
    try {
      await downloadRemoteMedia(media, localDeviceId);
      await onDownloaded(media.assetId);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : String(downloadError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.remoteStage}>
      <Text style={styles.remoteIcon}>↓</Text>
      <Text style={styles.remoteTitle}>Available on your PC</Text>
      <Text style={styles.remoteBody}>Download this file to the tablet to open it offline.</Text>
      <Pressable disabled={busy} onPress={download} style={[styles.downloadButton, busy && styles.downloadDisabled]}>
        {busy ? <ActivityIndicator color="#080808" /> : <Text style={styles.downloadText}>Download to tablet</Text>}
      </Pressable>
      {error ? <Text style={styles.downloadError}>{error}</Text> : null}
    </View>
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
  remoteStage: { alignItems: 'center', justifyContent: 'center', padding: 28, maxWidth: 520 },
  remoteIcon: { color: '#ffb000', fontSize: 52, fontWeight: '300' },
  remoteTitle: { color: '#f1f1f1', fontSize: 20, fontWeight: '900', marginTop: 8 },
  remoteBody: { color: '#777', fontSize: 12, textAlign: 'center', marginTop: 7, lineHeight: 18 },
  downloadButton: { minHeight: 44, marginTop: 18, backgroundColor: '#ffb000', borderRadius: 12, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  downloadDisabled: { opacity: 0.45 },
  downloadText: { color: '#080808', fontWeight: '900' },
  downloadError: { color: '#ff7086', marginTop: 10, textAlign: 'center', fontSize: 11 },
  footer: { paddingHorizontal: 16, paddingVertical: 11, borderTopWidth: 1, borderTopColor: '#202020' },
  sourceText: { color: '#ffb000', fontSize: 11, fontWeight: '800' },
  uriText: { color: '#666', fontSize: 10, marginTop: 3 },
});
