import { BlurView } from 'expo-blur';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { GalleryMedia } from '../domain/media';
import { formatBytes } from '../services/mediaLibraryService';
import { downloadRemoteMedia, getRemoteFileUrl, resolvePlayableUri } from '../services/syncService';
import {
  ActualIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ExpandIcon,
  FitIcon,
} from '../ui/icons';
import {
  type RuntimeThemeContextValue,
  useRuntimeTheme,
} from '../ui/RuntimeThemeProvider';
import { withAlpha } from '../ui/theme';

type ViewerMode = 'fit' | 'expand' | 'actual';

export function MediaViewer({
  media,
  mediaList = [],
  localDeviceId,
  onClose,
  onSelect,
  onDownloaded,
}: {
  media: GalleryMedia | null;
  mediaList?: GalleryMedia[];
  localDeviceId: string;
  onClose: () => void;
  onSelect?: (media: GalleryMedia) => void;
  onDownloaded: (assetId: string) => Promise<void> | void;
}) {
  return (
    <Modal
      visible={Boolean(media)}
      animationType="none"
      transparent
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      {media ? (
        <ViewerBody
          media={media}
          mediaList={mediaList}
          localDeviceId={localDeviceId}
          onClose={onClose}
          onSelect={onSelect}
          onDownloaded={onDownloaded}
        />
      ) : null}
    </Modal>
  );
}

function usePlayableUri(media: GalleryMedia) {
  const [uri, setUri] = useState(media.uri);
  useEffect(() => {
    let cancelled = false;
    if (media.availability === 'local' && media.uri.startsWith('content://')) {
      resolvePlayableUri(media.uri)
        .then((next) => {
          if (!cancelled) setUri(next);
        })
        .catch(() => undefined);
    } else {
      setUri(media.uri);
    }
    return () => {
      cancelled = true;
    };
  }, [media]);
  return uri;
}

function ViewerBody({
  media,
  mediaList,
  localDeviceId,
  onClose,
  onSelect,
  onDownloaded,
}: {
  media: GalleryMedia;
  mediaList: GalleryMedia[];
  localDeviceId: string;
  onClose: () => void;
  onSelect?: (media: GalleryMedia) => void;
  onDownloaded: (assetId: string) => Promise<void> | void;
}) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { section, ui } = theme;
  const playableUri = usePlayableUri(media);
  const configuredMode = normalizeViewerMode(theme.presentation.globalSettings.viewerZoomMode);
  const animationsEnabled = theme.presentation.globalSettings.enableAnimations !== false;
  const openAnimation = String(theme.presentation.globalSettings.openSurfaceAnimation || 'morph');
  const [mode, setMode] = useState<ViewerMode>(configuredMode);
  const [zoomed, setZoomed] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const progress = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef(0);

  const index = useMemo(() => mediaList.findIndex((item) => item.assetId === media.assetId), [media.assetId, mediaList]);
  const previous = index >= 0 && mediaList.length ? mediaList[(index - 1 + mediaList.length) % mediaList.length] : null;
  const next = index >= 0 && mediaList.length ? mediaList[(index + 1) % mediaList.length] : null;

  useEffect(() => {
    progress.setValue(animationsEnabled ? 0 : 1);
    Animated.timing(progress, {
      toValue: 1,
      duration: animationsEnabled ? 200 : 0,
      easing: Easing.bezier(0.23, 1, 0.32, 1),
      useNativeDriver: true,
    }).start();
    setZoomed(false);
    revealControls();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [animationsEnabled, media.assetId, progress]);

  useEffect(() => {
    setMode(configuredMode);
    setZoomed(false);
  }, [configuredMode]);

  function revealControls() {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), 2500);
  }

  function chooseMedia(nextMedia: GalleryMedia | null) {
    if (!nextMedia || !onSelect) return;
    onSelect(nextMedia);
    revealControls();
  }

  function handleImageTap() {
    revealControls();
    const now = Date.now();
    if (mode === 'fit' && now - lastTap.current < 320) {
      setZoomed((value) => !value);
      lastTap.current = 0;
      return;
    }
    lastTap.current = now;
  }

  return (
    <View style={styles.overlay} onTouchStart={revealControls}>
      <BlurView intensity={34} tint="dark" style={StyleSheet.absoluteFill}>
        <Pressable onPress={onClose} style={styles.backdrop} />
      </BlurView>

      {controlsVisible ? (
        <Animated.View
          style={[
            styles.zoomPanel,
            {
              opacity: progress,
              transform: [{
                translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }),
              }],
            },
          ]}
        >
          <ViewerModeButton mode="fit" active={mode === 'fit'} onPress={() => { setMode('fit'); setZoomed(false); }} />
          <ViewerModeButton mode="expand" active={mode === 'expand'} onPress={() => { setMode('expand'); setZoomed(false); }} />
          <ViewerModeButton mode="actual" active={mode === 'actual'} onPress={() => { setMode('actual'); setZoomed(false); }} />
          <View style={styles.zoomDivider} />
          <Pressable onPress={onClose} hitSlop={8} style={styles.closeButton}>
            <CloseIcon color={ui.error} size={14} />
          </Pressable>
        </Animated.View>
      ) : null}

      {controlsVisible && previous ? (
        <Animated.View style={[styles.navArrowWrap, styles.navArrowLeft, { opacity: progress }]}>
          <Pressable onPress={() => chooseMedia(previous)} hitSlop={8} style={styles.navArrow}>
            <ChevronLeftIcon color="#fff" size={28} />
          </Pressable>
        </Animated.View>
      ) : null}

      {controlsVisible && next ? (
        <Animated.View style={[styles.navArrowWrap, styles.navArrowRight, { opacity: progress }]}>
          <Pressable onPress={() => chooseMedia(next)} hitSlop={8} style={styles.navArrow}>
            <ChevronRightIcon color="#fff" size={28} />
          </Pressable>
        </Animated.View>
      ) : null}

      <Animated.View
        style={[
          styles.stage,
          mode === 'expand' ? styles.stageExpanded : styles.stagePadded,
          {
            opacity: progress,
            transform: [{
              scale: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [openAnimation === 'morph' ? 0.96 : 1, 1],
              }),
            }],
          },
        ]}
      >
        {media.availability === 'remote' ? (
          <RemoteStage media={media} localDeviceId={localDeviceId} onDownloaded={onDownloaded} />
        ) : media.kind === 'video' ? (
          <VideoStage uri={playableUri} expand={mode === 'expand'} />
        ) : (
          <ImageStage
            media={media}
            uri={playableUri}
            mode={mode}
            zoomed={zoomed}
            onTap={handleImageTap}
          />
        )}
      </Animated.View>

      <View style={styles.viewerStatusBar}>
        <View style={styles.viewerStatusIdentity}>
          <Text numberOfLines={1} style={styles.viewerName}>{media.displayName}</Text>
          <Text numberOfLines={1} style={styles.viewerPath}>{media.uri}</Text>
        </View>
        <View style={styles.viewerStatusDivider} />
        <ViewerMetric label="SIZE" value={formatBytes(media.sizeBytes)} color="#67e8f9" />
        <ViewerMetric
          label="DIMENSIONS"
          value={dimensionLabel(media)}
          color="#f0abfc"
        />
        <ViewerMetric label="TYPE" value={media.kind.toUpperCase()} color="#fcd34d" />
      </View>
    </View>
  );
}

function ViewerModeButton({ mode, active, onPress }: { mode: ViewerMode; active: boolean; onPress: () => void }) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const Icon = mode === 'fit' ? FitIcon : mode === 'expand' ? ExpandIcon : ActualIcon;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={7}
      style={[styles.modeButton, active && styles.modeButtonActive]}
    >
      <Icon color={active ? theme.ui.backgroundDeep : theme.ui.textSecondary} size={14} />
    </Pressable>
  );
}

function ImageStage({
  media,
  uri,
  mode,
  zoomed,
  onTap,
}: {
  media: GalleryMedia;
  uri: string;
  mode: ViewerMode;
  zoomed: boolean;
  onTap: () => void;
}) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const metadataWidth = Number(media.metadata?.width || media.metadata?.pixelWidth || 0);
  const metadataHeight = Number(media.metadata?.height || media.metadata?.pixelHeight || 0);
  const animatedScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.timing(animatedScale, {
      toValue: zoomed ? 2 : 1,
      duration: theme.presentation.globalSettings.enableAnimations === false ? 0 : 300,
      useNativeDriver: true,
    }).start();
  }, [animatedScale, theme.presentation.globalSettings.enableAnimations, zoomed]);

  if (mode === 'actual' && metadataWidth > 0 && metadataHeight > 0) {
    return (
      <ScrollView horizontal contentContainerStyle={styles.actualHorizontal}>
        <ScrollView contentContainerStyle={styles.actualVertical}>
          <Pressable onPress={onTap}>
            <Image source={{ uri }} style={{ width: metadataWidth, height: metadataHeight }} resizeMode="contain" />
          </Pressable>
        </ScrollView>
      </ScrollView>
    );
  }

  return (
    <Pressable onPress={onTap} style={styles.imagePressable}>
      <Animated.Image
        source={{ uri }}
        style={[
          styles.image,
          mode === 'expand' && styles.imageExpanded,
          { transform: [{ scale: animatedScale }] },
        ]}
        resizeMode="contain"
      />
    </Pressable>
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
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null);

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
    <View style={styles.remoteViewerStage}>
      <StreamStage media={media} onAvailabilityChange={setAvailable} />
      {available ? (
        <Pressable disabled={busy} onPress={download} style={[styles.offlineSaveButton, busy && styles.disabled]}>
          {busy ? (
            <ActivityIndicator color={theme.ui.backgroundDeep} />
          ) : (
            <Text style={styles.downloadText}>Save offline</Text>
          )}
        </Pressable>
      ) : null}
      {error ? <Text style={styles.offlineSaveError}>{error}</Text> : null}
    </View>
  );
}

function StreamStage({
  media,
  onAvailabilityChange,
}: {
  media: GalleryMedia;
  onAvailabilityChange?: (available: boolean) => void;
}) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [source, setSource] = useState<{ url: string; headers: Record<string, string> } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    setSource(null);
    setError('');
    onAvailabilityChange?.(false);
    (async () => {
      try {
        const next = await getRemoteFileUrl(media);
        const response = await fetch(next.url, {
          method: 'HEAD',
          headers: next.headers,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Remote media check failed (${response.status})`);
        if (!cancelled) {
          setSource(next);
          onAvailabilityChange?.(true);
        }
      } catch {
        if (!cancelled) {
          setError('This media is not available for viewing right now. Connect this device to the PC over USB or Wi-Fi and try again.');
          onAvailabilityChange?.(false);
        }
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [media, onAvailabilityChange]);

  if (error) {
    return (
      <View style={styles.remoteStage}>
        <Text style={styles.remoteTitle}>Unavailable right now</Text>
        <Text style={styles.downloadError}>{error}</Text>
      </View>
    );
  }
  if (!source) {
    return (
      <View style={styles.remoteStage}>
        <ActivityIndicator color={theme.section.gallery} />
        <Text style={styles.remoteBody}>Connecting to your PC…</Text>
      </View>
    );
  }
  if (media.kind === 'video') return <StreamVideo url={source.url} headers={source.headers} />;
  return <StreamImage url={source.url} headers={source.headers} fileName={media.displayName} />;
}

function StreamVideo({ url, headers }: { url: string; headers: Record<string, string> }) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const player = useVideoPlayer({ uri: url, headers }, (instance) => instance.play());
  return <VideoView player={player} style={styles.video} nativeControls fullscreenOptions={{ enable: true }} allowsPictureInPicture contentFit="contain" />;
}

function StreamImage({ url, headers, fileName }: { url: string; headers: Record<string, string>; fileName: string }) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!FileSystem.cacheDirectory) throw new Error('Android app storage is unavailable.');
        const dir = FileSystem.cacheDirectory + 'preview/';
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
        const dest = dir + 'preview-' + fileName.replace(/[^a-zA-Z0-9.]/g, '_').slice(-48);
        if (!(await FileSystem.getInfoAsync(dest)).exists) {
          const result = await FileSystem.downloadAsync(url, dest, { headers });
          if (result.status < 200 || result.status >= 300) throw new Error('Preview failed (' + result.status + ')');
        }
        if (!cancelled) setUri(dest);
      } catch (previewError) {
        if (!cancelled) setError(previewError instanceof Error ? previewError.message : String(previewError));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fileName, headers, url]);

  if (error) return <View style={styles.remoteStage}><Text style={styles.downloadError}>{error}</Text></View>;
  if (!uri) return <View style={styles.remoteStage}><ActivityIndicator color={theme.section.gallery} /><Text style={styles.remoteBody}>Loading preview…</Text></View>;
  return <Image source={{ uri }} style={styles.image} resizeMode="contain" />;
}

function VideoStage({ uri, expand }: { uri: string; expand: boolean }) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });
  return (
    <VideoView
      player={player}
      style={[styles.video, expand && styles.videoExpanded]}
      nativeControls
      fullscreenOptions={{ enable: true }}
      allowsPictureInPicture
      contentFit="contain"
    />
  );
}

function ViewerMetric({ label, value, color }: { label: string; value: string; color: string }) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text numberOfLines={1} style={[styles.metricValue, { color }]}>{value}</Text>
    </View>
  );
}

function dimensionLabel(media: GalleryMedia) {
  const width = Number(media.metadata?.width || media.metadata?.pixelWidth || 0);
  const height = Number(media.metadata?.height || media.metadata?.pixelHeight || 0);
  return width > 0 && height > 0 ? width + 'x' + height : 'N/A';
}

function normalizeViewerMode(value: unknown): ViewerMode {
  return value === 'expand' || value === 'actual' ? value : 'fit';
}

function createStyles(theme: RuntimeThemeContextValue) {
  const { section, ui } = theme;
  return StyleSheet.create({
  overlay: { flex: 1, backgroundColor: theme.base.overlay },
  backdrop: { flex: 1, backgroundColor: withAlpha(theme.base.root, theme.id === 'white_default' ? 0.82 : 0.72) },
  zoomPanel: {
    position: 'absolute',
    top: 16,
    right: 16,
    zIndex: 130,
    minHeight: 40,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: ui.stroke,
    backgroundColor: theme.effects.glassBackground,
    elevation: 18,
  },
  modeButton: { width: 34, height: 30, alignItems: 'center', justifyContent: 'center' },
  modeButtonActive: { backgroundColor: ui.accent, elevation: 5 },
  zoomDivider: { width: 1, height: 20, marginHorizontal: 4, backgroundColor: ui.stroke },
  closeButton: { width: 32, height: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: withAlpha(ui.error, 0.08) },
  navArrowWrap: { position: 'absolute', top: '50%', zIndex: 120, marginTop: -28 },
  navArrowLeft: { left: 16 },
  navArrowRight: { right: 16 },
  navArrow: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: ui.stroke,
    backgroundColor: theme.effects.glassBackground,
    elevation: 18,
  },
  stage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 48,
    left: 0,
    zIndex: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stagePadded: { padding: 32 },
  stageExpanded: { padding: 0 },
  imagePressable: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
  image: { maxWidth: '100%', maxHeight: '100%', width: '100%', height: '100%' },
  imageExpanded: { width: '100%', height: '100%' },
  actualHorizontal: { minWidth: '100%', minHeight: '100%', alignItems: 'center', justifyContent: 'center' },
  actualVertical: { minWidth: '100%', minHeight: '100%', alignItems: 'center', justifyContent: 'center' },
  video: { width: '100%', height: '100%', maxWidth: 1280, maxHeight: 760, backgroundColor: ui.backgroundDeep },
  videoExpanded: { maxWidth: '100%', maxHeight: '100%' },
  remoteViewerStage: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
  remoteStage: { alignItems: 'center', justifyContent: 'center', padding: 28, maxWidth: 520 },
  remoteIcon: { color: section.gallery, fontSize: 50, fontWeight: '300' },
  remoteTitle: { color: ui.text, fontSize: 20, fontWeight: '900', marginTop: 8 },
  remoteBody: { color: ui.textSecondary, fontSize: 12, textAlign: 'center', marginTop: 7, lineHeight: 18 },
  previewButton: { minHeight: 40, marginTop: 18, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: withAlpha(ui.accent, 0.72), backgroundColor: ui.soft },
  previewText: { color: section.gallery, fontWeight: '900', fontSize: 10 },
  downloadButton: { minHeight: 40, marginTop: 10, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.accent },
  offlineSaveButton: {
    position: 'absolute',
    right: 18,
    bottom: 16,
    minHeight: 38,
    minWidth: 112,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.global,
    backgroundColor: ui.accent,
  },
  offlineSaveError: {
    position: 'absolute',
    right: 18,
    bottom: 60,
    maxWidth: 360,
    color: ui.error,
    backgroundColor: withAlpha(ui.backgroundDeep, 0.88),
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: theme.radius.global,
    fontSize: 10,
    textAlign: 'right',
  },
  downloadText: { color: ui.backgroundDeep, fontWeight: '900', fontSize: 10 },
  downloadError: { color: ui.error, marginTop: 10, textAlign: 'center', fontSize: 11 },
  disabled: { opacity: 0.45 },
  viewerStatusBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 140,
    height: 48,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    borderTopWidth: 1,
    borderTopColor: ui.stroke,
    backgroundColor: theme.base.header,
  },
  viewerStatusIdentity: { minWidth: 0, maxWidth: 360, flexShrink: 1 },
  viewerName: { color: ui.text, fontSize: 11, fontWeight: '700', letterSpacing: 0.2 },
  viewerPath: { color: ui.textSecondary, fontSize: 9, marginTop: 2 },
  viewerStatusDivider: { width: 1, height: 24, backgroundColor: ui.stroke },
  metric: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 0 },
  metricLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '900', letterSpacing: 1.2 },
  metricValue: { fontSize: 10, fontWeight: '600' },
  });
}
