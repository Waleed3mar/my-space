import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import type { DeviceDescriptor } from '../domain/sync';
import type { GalleryMedia, MediaKind, ScanProgress, StorageSource } from '../domain/media';
import {
  formatBytes,
  listGalleryMedia,
  listStorageSources,
  requestStorageSource,
  scanStorageSource,
} from '../services/mediaLibraryService';
import { MediaViewer } from './MediaViewer';

type GalleryFilter = 'all' | 'image' | 'video';

export function GalleryScreen({ device }: { device: DeviceDescriptor }) {
  const { width } = useWindowDimensions();
  const [sources, setSources] = useState<StorageSource[]>([]);
  const [media, setMedia] = useState<GalleryMedia[]>([]);
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [selected, setSelected] = useState<GalleryMedia | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Ready');

  const columns = width >= 1180 ? 5 : width >= 900 ? 4 : width >= 620 ? 3 : 2;
  const outerPadding = width >= 720 ? 28 : 14;
  const maxContentWidth = Math.min(width, 1240);
  const gap = 10;
  const cardWidth = Math.max(132, (maxContentWidth - outerPadding * 2 - gap * (columns - 1)) / columns);

  const refresh = useCallback(async () => {
    const [nextSources, nextMedia] = await Promise.all([listStorageSources(), listGalleryMedia()]);
    setSources(nextSources);
    setMedia(nextMedia);
    return nextMedia;
  }, []);

  useEffect(() => {
    refresh().catch((error) => setStatus(error instanceof Error ? error.message : String(error)));
  }, [refresh]);

  const visibleMedia = useMemo(() => {
    if (filter === 'all') return media;
    if (filter === 'image') return media.filter((item) => item.kind === 'image' || item.kind === 'gif');
    return media.filter((item) => item.kind === 'video');
  }, [filter, media]);

  const handleProgress = useCallback((progress: ScanProgress) => {
    setStatus(`${progress.mediaFound} media · scanning ${progress.currentName}`);
  }, []);

  async function scanOne(source: StorageSource) {
    setBusy(true);
    setStatus(`Scanning ${source.name}…`);
    try {
      const result = await scanStorageSource(source, device.deviceId, handleProgress);
      setStatus(`${source.name}: ${result.mediaFound} media found${result.errors ? ` · ${result.errors} skipped` : ''}`);
      await refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function addFolder() {
    setBusy(true);
    setStatus('Choose a folder from internal storage or the SD card…');
    try {
      const source = await requestStorageSource();
      if (!source) {
        setStatus('Folder selection cancelled');
        return;
      }
      await scanOne(source);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function rescanAll() {
    if (!sources.length) return;
    setBusy(true);
    try {
      for (const source of sources) {
        setStatus(`Scanning ${source.name}…`);
        await scanStorageSource(source, device.deviceId, handleProgress);
      }
      await refresh();
      setStatus(`Scan complete · ${sources.length} folder${sources.length === 1 ? '' : 's'}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.screen}>
      <FlatList
        key={`media-grid-${columns}`}
        data={visibleMedia}
        numColumns={columns}
        keyExtractor={(item) => item.assetId}
        contentContainerStyle={[styles.listContent, { paddingHorizontal: outerPadding }]}
        columnWrapperStyle={columns > 1 ? styles.row : undefined}
        renderItem={({ item }) => (
          <MediaCard item={item} width={cardWidth} onPress={() => setSelected(item)} />
        )}
        ListHeaderComponent={(
          <View style={styles.headerStack}>
            <View style={styles.heroRow}>
              <View style={styles.heroText}>
                <Text style={styles.kicker}>LOCAL LIBRARY</Text>
                <Text style={styles.title}>Gallery</Text>
                <Text style={styles.subtitle}>Internal storage, SD card, and synced replicas in one library.</Text>
              </View>
              <View style={styles.actionRow}>
                <Pressable disabled={busy} onPress={addFolder} style={[styles.primaryButton, busy && styles.disabled]}>
                  <Text style={styles.primaryButtonText}>+ Add folder</Text>
                </Pressable>
                <Pressable disabled={busy || !sources.length} onPress={rescanAll} style={[styles.secondaryButton, (busy || !sources.length) && styles.disabled]}>
                  <Text style={styles.secondaryButtonText}>Rescan</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.statusBar}>
              {busy ? <ActivityIndicator size="small" color="#ffb000" /> : <View style={styles.readyDot} />}
              <Text style={styles.statusText} numberOfLines={1}>{status}</Text>
              <Text style={styles.countText}>{media.length} items</Text>
            </View>

            {sources.length ? (
              <View style={styles.sourceRow}>
                {sources.map((source) => (
                  <Pressable key={source.sourceId} disabled={busy} onPress={() => scanOne(source)} style={styles.sourceChip}>
                    <Text style={styles.sourceChipText} numberOfLines={1}>{source.name}</Text>
                    <Text style={styles.sourceChipMeta}>{source.lastScannedAt ? 'tap to rescan' : 'not scanned'}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <View style={styles.filterRow}>
              <FilterChip label="All" active={filter === 'all'} onPress={() => setFilter('all')} />
              <FilterChip label="Images" active={filter === 'image'} onPress={() => setFilter('image')} />
              <FilterChip label="Videos" active={filter === 'video'} onPress={() => setFilter('video')} />
            </View>
          </View>
        )}
        ListEmptyComponent={(
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>Your Android library is ready.</Text>
            <Text style={styles.emptyText}>Add a folder, including a folder on the microSD card, and My Space will index supported images, GIFs, and videos without copying them into the app.</Text>
            <Pressable disabled={busy} onPress={addFolder} style={[styles.primaryButton, busy && styles.disabled]}>
              <Text style={styles.primaryButtonText}>Choose media folder</Text>
            </Pressable>
          </View>
        )}
        ListFooterComponent={<View style={{ height: 34 }} />}
      />
      <MediaViewer
        media={selected}
        localDeviceId={device.deviceId}
        onClose={() => setSelected(null)}
        onDownloaded={async (assetId) => {
          const nextMedia = await refresh();
          setSelected(nextMedia.find((item) => item.assetId === assetId) ?? null);
        }}
      />
    </View>
  );
}

function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.filterChip, active && styles.filterChipActive]}>
      <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
    </Pressable>
  );
}

function MediaCard({ item, width, onPress }: { item: GalleryMedia; width: number; onPress: () => void }) {
  const previewUri = item.availability === 'local'
    ? item.previewUri || (item.kind === 'video' ? null : item.uri)
    : item.previewUri;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, { width }, pressed && styles.cardPressed]}>
      <View style={styles.preview}>
        {previewUri ? (
          <Image source={{ uri: previewUri }} style={styles.previewImage} resizeMode="cover" />
        ) : (
          <View style={styles.videoFallback}>
            <Text style={styles.playIcon}>{item.availability === 'remote' ? '↓' : '▶'}</Text>
            <Text style={styles.videoFallbackText}>{item.availability === 'remote' ? 'ON PC' : 'VIDEO'}</Text>
          </View>
        )}
        <View style={styles.kindBadge}><Text style={styles.kindBadgeText}>{kindLabel(item.kind)}</Text></View>
        {item.availability === 'remote' ? <View style={styles.remoteBadge}><Text style={styles.remoteBadgeText}>PC</Text></View> : null}
      </View>
      <View style={styles.cardBody}>
        <Text style={styles.cardTitle} numberOfLines={1}>{item.displayName}</Text>
        <Text style={styles.cardMeta} numberOfLines={1}>{item.sourceName || formatBytes(item.sizeBytes)}</Text>
      </View>
    </Pressable>
  );
}

function kindLabel(kind: MediaKind) {
  if (kind === 'image') return 'IMAGE';
  if (kind === 'gif') return 'GIF';
  if (kind === 'video') return 'VIDEO';
  return 'MEDIA';
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#080808' },
  listContent: { paddingTop: 20, alignSelf: 'center', width: '100%', maxWidth: 1240 },
  row: { gap: 10, marginBottom: 10 },
  headerStack: { gap: 14, marginBottom: 18 },
  heroRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 14 },
  heroText: { flexGrow: 1, flexBasis: 280 },
  kicker: { color: '#ff4c9a', fontWeight: '900', letterSpacing: 2.4, fontSize: 10 },
  title: { color: '#f7f7f7', fontSize: 32, fontWeight: '900', marginTop: 4 },
  subtitle: { color: '#777', fontSize: 13, marginTop: 5, maxWidth: 560 },
  actionRow: { flexDirection: 'row', gap: 8 },
  primaryButton: { backgroundColor: '#ffb000', minHeight: 42, paddingHorizontal: 15, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: '#080808', fontWeight: '900', fontSize: 12 },
  secondaryButton: { backgroundColor: '#141414', minHeight: 42, paddingHorizontal: 15, borderRadius: 12, borderWidth: 1, borderColor: '#303030', alignItems: 'center', justifyContent: 'center' },
  secondaryButtonText: { color: '#d0d0d0', fontWeight: '800', fontSize: 12 },
  disabled: { opacity: 0.35 },
  statusBar: { minHeight: 42, paddingHorizontal: 12, borderRadius: 12, backgroundColor: '#111', borderWidth: 1, borderColor: '#242424', flexDirection: 'row', alignItems: 'center', gap: 8 },
  readyDot: { width: 7, height: 7, borderRadius: 99, backgroundColor: '#45d483' },
  statusText: { color: '#999', flex: 1, fontSize: 11 },
  countText: { color: '#666', fontSize: 10, fontWeight: '800' },
  sourceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sourceChip: { maxWidth: 230, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#111', borderRadius: 12, borderWidth: 1, borderColor: '#292929' },
  sourceChipText: { color: '#d6d6d6', fontWeight: '800', fontSize: 11 },
  sourceChipMeta: { color: '#5f5f5f', fontSize: 9, marginTop: 2 },
  filterRow: { flexDirection: 'row', gap: 7 },
  filterChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, backgroundColor: '#101010', borderWidth: 1, borderColor: '#242424' },
  filterChipActive: { backgroundColor: '#241b08', borderColor: '#7a5b0a' },
  filterText: { color: '#777', fontSize: 11, fontWeight: '800' },
  filterTextActive: { color: '#ffbd22' },
  card: { borderRadius: 16, overflow: 'hidden', backgroundColor: '#111', borderWidth: 1, borderColor: '#232323', marginBottom: 10 },
  cardPressed: { opacity: 0.78, transform: [{ scale: 0.985 }] },
  preview: { width: '100%', aspectRatio: 1.12, backgroundColor: '#0c0c0c' },
  previewImage: { width: '100%', height: '100%' },
  videoFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#121212' },
  playIcon: { color: '#ffb000', fontSize: 30 },
  videoFallbackText: { color: '#595959', fontSize: 9, fontWeight: '900', letterSpacing: 1.8, marginTop: 6 },
  kindBadge: { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(0,0,0,0.76)', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7 },
  kindBadgeText: { color: '#fff', fontSize: 8, fontWeight: '900', letterSpacing: 0.8 },
  remoteBadge: { position: 'absolute', top: 8, right: 8, backgroundColor: '#7b35ff', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7 },
  remoteBadgeText: { color: '#fff', fontSize: 8, fontWeight: '900' },
  cardBody: { paddingHorizontal: 10, paddingVertical: 9 },
  cardTitle: { color: '#e1e1e1', fontSize: 11, fontWeight: '800' },
  cardMeta: { color: '#626262', fontSize: 9, marginTop: 3 },
  emptyState: { minHeight: 310, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 12 },
  emptyTitle: { color: '#e8e8e8', fontSize: 20, fontWeight: '900', textAlign: 'center' },
  emptyText: { color: '#777', lineHeight: 19, textAlign: 'center', maxWidth: 520, fontSize: 12 },
});
