import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';

import type { DeviceDescriptor } from '../domain/sync';
import type { GalleryMedia, MediaKind, ScanProgress, StorageSource } from '../domain/media';
import type {
  GalleryPresentationSettings,
  PreferenceMode,
} from '../services/devicePreferencesService';
import { useRuntimeTheme } from '../ui/RuntimeThemeProvider';
import {
  listGalleryMedia,
  listStorageSources,
  requestStorageSource,
  scanStorageSource,
} from '../services/mediaLibraryService';
import { getRemoteThumbnailUri } from '../services/syncService';
import {
  CharactersIcon,
  ChevronIcon,
  ChevronUpIcon,
  FilterIcon,
  GroupIcon,
  MediaAllIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SlidersIcon,
  TagIcon,
} from '../ui/icons';
import { section, ui, withAlpha } from '../ui/theme';
import { MediaViewer } from './MediaViewer';

type GalleryFilter = 'all' | 'image' | 'video' | 'animated';
type GallerySortBy = 'date_added' | 'name' | 'size' | 'type' | 'path' | 'album';
type GalleryGroupMode = 'none' | 'type' | 'album' | 'folder' | 'tags' | 'date';
type GalleryFacetTray = 'tags' | 'characters' | null;

function metadataString(item: GalleryMedia, ...keys: string[]) {
  for (const key of keys) {
    const value = item.metadata?.[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return '';
}

function metadataList(item: GalleryMedia, ...keys: string[]) {
  for (const key of keys) {
    const value = item.metadata?.[key];
    if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) return parsed.map((entry) => String(entry).trim()).filter(Boolean);
      } catch {
        return value.split(',').map((entry) => entry.trim()).filter(Boolean);
      }
    }
  }
  return [];
}

export function GalleryScreen({
  device,
  onStatsChange,
  presentation,
  presentationMode,
  onPresentationChange,
  globalSettings,
  onGlobalSettingsChange,
}: {
  device: DeviceDescriptor;
  onStatsChange?: (stats: { displayed: number; total: number; columns: number }) => void;
  presentation: GalleryPresentationSettings;
  presentationMode: PreferenceMode;
  onPresentationChange: (patch: Partial<GalleryPresentationSettings>) => Promise<void>;
  globalSettings: Record<string, unknown>;
  onGlobalSettingsChange: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const { width } = useWindowDimensions();
  const theme = useRuntimeTheme();
  const [sources, setSources] = useState<StorageSource[]>([]);
  const [media, setMedia] = useState<GalleryMedia[]>([]);
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<GallerySortBy>('date_added');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [groupMode, setGroupMode] = useState<GalleryGroupMode>('none');
  const [extension, setExtension] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [albumFilter, setAlbumFilter] = useState('');
  const [studioFilter, setStudioFilter] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedCharacters, setSelectedCharacters] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<GalleryMedia | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Ready');
  const [filterTrayOpen, setFilterTrayOpen] = useState(false);
  const [groupTrayOpen, setGroupTrayOpen] = useState(false);
  const [facetTray, setFacetTray] = useState<GalleryFacetTray>(null);
  const [toolsTrayOpen, setToolsTrayOpen] = useState(false);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const lastScrollY = useRef(0);
  const resolvedCardPresentation = useMemo(() => {
    const cardSettings = (globalSettings.cardPresentation && typeof globalSettings.cardPresentation === 'object'
      ? globalSettings.cardPresentation
      : {}) as {
        style?: string;
        hover?: string;
        radius?: number;
        sections?: Record<string, { style?: string; hover?: string; radius?: number | string }>;
      };
    const rounded = (globalSettings.roundedUI && typeof globalSettings.roundedUI === 'object'
      ? globalSettings.roundedUI
      : {}) as { enabled?: boolean; radius?: number; overrides?: Record<string, unknown> };
    const local = cardSettings.sections?.gallery || {};
    const style = local.style && local.style !== 'inherit' ? local.style : cardSettings.style || 'bordered';
    const hover = local.hover && local.hover !== 'inherit' ? local.hover : cardSettings.hover || 'zoom';
    const sharedRadius = Math.max(0, Math.min(32, Number(rounded.radius ?? 16) || 0));
    const inheritedRadius = rounded.enabled ? sharedRadius : 0;
    const localRadius = local.radius;
    const radius = localRadius !== undefined && localRadius !== null && localRadius !== 'inherit'
      ? Number(localRadius)
      : inheritedRadius;
    const toolbarPolicy = String(rounded.overrides?.sectionToolbar || rounded.overrides?.galleryToolbar || 'inherit');
    const toolbarRounded = toolbarPolicy === 'on' || (toolbarPolicy === 'inherit' && Boolean(rounded.enabled));
    return {
      style,
      hover,
      radius: Math.max(0, Math.min(64, Number.isFinite(radius) ? radius : 0)),
      radiusInherited: localRadius === undefined || localRadius === null || localRadius === 'inherit',
      toolbarRadius: toolbarRounded ? sharedRadius : 0,
      raw: cardSettings,
      local,
    };
  }, [globalSettings]);

  const maxResponsiveColumns = width >= 1280 ? 12 : width >= 980 ? 5 : width >= 720 ? 4 : width >= 520 ? 3 : 2;
  const columns = presentation.layoutMode === 'list'
    ? 1
    : Math.max(1, Math.min(maxResponsiveColumns, presentation.cols));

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
    const query = search.trim().toLowerCase();
    const extClean = extension.trim().toLowerCase().replace(/^\./, '');
    const filtered = media.filter((item) => {
      if (filter === 'image' && item.kind !== 'image' && item.kind !== 'gif') return false;
      if (filter === 'video' && item.kind !== 'video') return false;
      if (filter === 'animated' && item.kind !== 'gif') return false;
      if (!showHidden && Boolean(item.metadata?.isHidden ?? item.metadata?.is_hidden)) return false;
      if (sourceFilter && item.sourceName !== sourceFilter) return false;
      if (albumFilter && metadataString(item, 'album', 'albumName', 'album_name') !== albumFilter) return false;
      if (studioFilter && metadataString(item, 'studio', 'studioName', 'studio_name') !== studioFilter) return false;
      const itemTags = metadataList(item, 'tags');
      if (selectedTags.length && !selectedTags.every((tag) => itemTags.includes(tag))) return false;
      const itemCharacters = metadataList(item, 'characters', 'characterNames', 'character_names');
      if (selectedCharacters.length && !selectedCharacters.every((character) => itemCharacters.includes(character))) return false;
      if (extClean && item.displayName.split('.').pop()?.toLowerCase() !== extClean) return false;
      if (query.length >= 3) {
        const matched = item.displayName.toLowerCase().includes(query)
          || (item.sourceName || '').toLowerCase().includes(query)
          || String(item.metadata?.filePath ?? item.metadata?.path ?? '').toLowerCase().includes(query)
          || String(item.metadata?.sourceDomain ?? item.metadata?.source_domain ?? '').toLowerCase().includes(query)
          || String(item.metadata?.tags || '').toLowerCase().includes(query);
        if (!matched) return false;
      }
      return true;
    });
    const valueFor = (item: GalleryMedia) => {
      if (sortBy === 'name') return item.displayName.toLocaleLowerCase();
      if (sortBy === 'size') return Number(item.sizeBytes || 0);
      if (sortBy === 'type') return item.kind;
      if (sortBy === 'path') return String(item.metadata?.filePath ?? item.metadata?.path ?? item.sourceName ?? '').toLocaleLowerCase();
      if (sortBy === 'album') return String(item.metadata?.album ?? item.metadata?.albumName ?? '').toLocaleLowerCase();
      return Date.parse(item.updatedAt) || 0;
    };
    const direction = sortOrder === 'asc' ? 1 : -1;
    const groupValue = (item: GalleryMedia) => {
      if (groupMode === 'type') return item.kind;
      if (groupMode === 'album') return String(item.metadata?.album ?? item.metadata?.albumName ?? '');
      if (groupMode === 'folder') return item.sourceName || '';
      if (groupMode === 'tags') return String(Array.isArray(item.metadata?.tags) ? item.metadata?.tags[0] ?? '' : item.metadata?.tags ?? '');
      if (groupMode === 'date') return item.updatedAt.slice(0, 10);
      return '';
    };
    return filtered.sort((a, b) => {
      if (groupMode !== 'none') {
        const grouped = groupValue(a).localeCompare(groupValue(b));
        if (grouped) return grouped;
      }
      const left = valueFor(a);
      const right = valueFor(b);
      if (typeof left === 'number' && typeof right === 'number') return (left - right) * direction;
      return String(left).localeCompare(String(right)) * direction;
    });
  }, [
    albumFilter,
    extension,
    filter,
    groupMode,
    media,
    search,
    selectedCharacters,
    selectedTags,
    showHidden,
    sortBy,
    sortOrder,
    sourceFilter,
    studioFilter,
  ]);

  const galleryFacets = useMemo(() => {
    const countValues = (extract: (item: GalleryMedia) => string[]) => {
      const counts = new Map<string, number>();
      media.forEach((item) => extract(item).forEach((value) => counts.set(value, (counts.get(value) || 0) + 1)));
      return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    };
    return {
      albums: countValues((item) => {
        const value = metadataString(item, 'album', 'albumName', 'album_name');
        return value ? [value] : [];
      }),
      studios: countValues((item) => {
        const value = metadataString(item, 'studio', 'studioName', 'studio_name');
        return value ? [value] : [];
      }),
      tags: countValues((item) => metadataList(item, 'tags')),
      characters: countValues((item) => metadataList(item, 'characters', 'characterNames', 'character_names')),
    };
  }, [media]);

  useEffect(() => {
    onStatsChange?.({ displayed: visibleMedia.length, total: media.length, columns });
  }, [columns, media.length, onStatsChange, visibleMedia.length]);

  const handleProgress = useCallback((progress: ScanProgress) => {
    setStatus(progress.mediaFound + ' media · scanning ' + progress.currentName);
  }, []);

  async function scanOne(source: StorageSource) {
    setBusy(true);
    setStatus('Scanning ' + source.name + '…');
    try {
      const result = await scanStorageSource(source, device.deviceId, handleProgress);
      setStatus(source.name + ': ' + result.mediaFound + ' media found' + (result.errors ? ' · ' + result.errors + ' skipped' : ''));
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
        setStatus('Scanning ' + source.name + '…');
        await scanStorageSource(source, device.deviceId, handleProgress);
      }
      await refresh();
      setStatus('Scan complete · ' + sources.length + ' folder' + (sources.length === 1 ? '' : 's'));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.screen, { backgroundColor: theme.ui.background }]}>
      <GalleryCommandBar
        busy={busy}
        filter={filter}
        filterTrayOpen={filterTrayOpen}
        groupTrayOpen={groupTrayOpen}
        facetTray={facetTray}
        toolsTrayOpen={toolsTrayOpen}
        collapsed={toolbarCollapsed}
        search={search}
        status={status}
        sources={sources}
        presentation={presentation}
        presentationMode={presentationMode}
        cardPresentation={resolvedCardPresentation}
        sortBy={sortBy}
        sortOrder={sortOrder}
        groupMode={groupMode}
        extension={extension}
        sourceFilter={sourceFilter}
        albumFilter={albumFilter}
        studioFilter={studioFilter}
        selectedTags={selectedTags}
        selectedCharacters={selectedCharacters}
        facets={galleryFacets}
        showHidden={showHidden}
        onSearch={setSearch}
        onFilter={setFilter}
        onSortBy={setSortBy}
        onSortOrder={setSortOrder}
        onGroupMode={setGroupMode}
        onExtension={setExtension}
        onSourceFilter={setSourceFilter}
        onAlbumFilter={setAlbumFilter}
        onStudioFilter={setStudioFilter}
        onSelectedTags={setSelectedTags}
        onSelectedCharacters={setSelectedCharacters}
        onShowHidden={setShowHidden}
        onPresentationChange={onPresentationChange}
        onCardRadiusChange={async (radius) => {
          const current = resolvedCardPresentation.raw;
          await onGlobalSettingsChange({
            cardPresentation: {
              ...current,
              sections: {
                ...(current.sections || {}),
                gallery: { ...resolvedCardPresentation.local, radius },
              },
            },
          });
        }}
        onCardRadiusReset={async () => {
          const current = resolvedCardPresentation.raw;
          await onGlobalSettingsChange({
            cardPresentation: {
              ...current,
              sections: {
                ...(current.sections || {}),
                gallery: { ...resolvedCardPresentation.local, radius: 'inherit' },
              },
            },
          });
        }}
        onToggleFilter={() => {
          setFilterTrayOpen((value) => !value);
          setGroupTrayOpen(false);
          setFacetTray(null);
          setToolsTrayOpen(false);
        }}
        onToggleGroup={() => {
          setGroupTrayOpen((value) => !value);
          setFilterTrayOpen(false);
          setFacetTray(null);
          setToolsTrayOpen(false);
        }}
        onToggleFacet={(value) => {
          setFacetTray((current) => current === value ? null : value);
          setFilterTrayOpen(false);
          setGroupTrayOpen(false);
          setToolsTrayOpen(false);
        }}
        onToggleTools={() => {
          setToolsTrayOpen((value) => !value);
          setFilterTrayOpen(false);
          setGroupTrayOpen(false);
          setFacetTray(null);
        }}
        onToggleCollapse={() => {
          setToolbarCollapsed((value) => !value);
          setFilterTrayOpen(false);
          setGroupTrayOpen(false);
          setFacetTray(null);
          setToolsTrayOpen(false);
        }}
        onAddFolder={addFolder}
        onRescan={rescanAll}
        onScanSource={scanOne}
      />

      <FlashList
        key={'media-grid-' + presentation.layoutMode + '-' + columns + '-' + presentation.gap}
        data={visibleMedia}
        numColumns={columns}
        masonry={presentation.layoutMode === 'masonry'}
        optimizeItemArrangement={presentation.layoutMode === 'masonry'}
        keyExtractor={(item) => item.assetId}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingTop: toolbarCollapsed ? 0 : presentation.topBarHeight + 8,
            paddingRight: presentation.gap,
            paddingBottom: presentation.gap,
            paddingLeft: presentation.gap,
          },
        ]}
        onScroll={(event) => {
          const nextY = event.nativeEvent.contentOffset.y;
          const delta = nextY - lastScrollY.current;
          if (!filterTrayOpen && !groupTrayOpen && !facetTray && !toolsTrayOpen) {
            if (!toolbarCollapsed && nextY > 56 && delta >= 6) setToolbarCollapsed(true);
            if (toolbarCollapsed && (nextY <= 20 || delta <= -6)) setToolbarCollapsed(false);
          }
          lastScrollY.current = nextY;
        }}
        scrollEventThrottle={32}
        ListHeaderComponent={presentation.layoutMode === 'list' ? (
          <View style={styles.listHeader}>
            <Text style={[styles.listHeaderText, styles.listNameColumn]}>NAME</Text>
            <Text style={[styles.listHeaderText, styles.listTypeColumn]}>TYPE</Text>
            <Text style={[styles.listHeaderText, styles.listSizeColumn]}>SIZE</Text>
            <Text style={[styles.listHeaderText, styles.listSourceColumn]}>SOURCE</Text>
            <Text style={[styles.listHeaderText, styles.listUpdatedColumn]}>UPDATED</Text>
          </View>
        ) : null}
        renderItem={({ item }) => (
          presentation.layoutMode === 'list' ? (
            <MediaListRow item={item} blurred={presentation.isBlurred} onPress={() => setSelected(item)} />
          ) : (
            <View style={{ padding: presentation.gap / 2 }}>
              <MediaCard
                item={item}
                layoutMode={presentation.layoutMode}
                itemPadding={presentation.itemPadding}
                zoom={presentation.zoom}
              radius={resolvedCardPresentation.radius}
              cardStyle={resolvedCardPresentation.style}
              hoverStyle={resolvedCardPresentation.hover}
              blurred={presentation.isBlurred}
                showMediaName={presentation.showMediaName}
                onPress={() => setSelected(item)}
              />
            </View>
          )
        )}
        ListEmptyComponent={(
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>{search || filter !== 'all' ? 'No matching media.' : 'Your Android library is ready.'}</Text>
            <Text style={styles.emptyText}>
              {search || filter !== 'all'
                ? 'Change the Gallery search or media type filter.'
                : 'Add a folder from internal storage or the SD card and My Space will index the supported media in place.'}
            </Text>
            {!search && filter === 'all' ? (
              <Pressable disabled={busy} onPress={addFolder} style={[styles.emptyButton, busy && styles.disabled]}>
                <PlusIcon color={ui.background} size={15} />
                <Text style={styles.emptyButtonText}>Add media folder</Text>
              </Pressable>
            ) : null}
          </View>
        )}
        ListFooterComponent={<View style={{ height: 18 }} />}
      />

      <MediaViewer
        media={selected}
        mediaList={visibleMedia}
        localDeviceId={device.deviceId}
        onClose={() => setSelected(null)}
        onSelect={setSelected}
        onDownloaded={async (assetId) => {
          const nextMedia = await refresh();
          setSelected(nextMedia.find((item) => item.assetId === assetId) ?? null);
        }}
      />
    </View>
  );
}

function GalleryCommandBar({
  busy,
  filter,
  filterTrayOpen,
  groupTrayOpen,
  facetTray,
  toolsTrayOpen,
  collapsed,
  search,
  status,
  sources,
  presentation,
  presentationMode,
  cardPresentation,
  sortBy,
  sortOrder,
  groupMode,
  extension,
  sourceFilter,
  albumFilter,
  studioFilter,
  selectedTags,
  selectedCharacters,
  facets,
  showHidden,
  onSearch,
  onFilter,
  onSortBy,
  onSortOrder,
  onGroupMode,
  onExtension,
  onSourceFilter,
  onAlbumFilter,
  onStudioFilter,
  onSelectedTags,
  onSelectedCharacters,
  onShowHidden,
  onPresentationChange,
  onCardRadiusChange,
  onCardRadiusReset,
  onToggleFilter,
  onToggleGroup,
  onToggleFacet,
  onToggleTools,
  onToggleCollapse,
  onAddFolder,
  onRescan,
  onScanSource,
}: {
  busy: boolean;
  filter: GalleryFilter;
  filterTrayOpen: boolean;
  groupTrayOpen: boolean;
  facetTray: GalleryFacetTray;
  toolsTrayOpen: boolean;
  collapsed: boolean;
  search: string;
  status: string;
  sources: StorageSource[];
  presentation: GalleryPresentationSettings;
  presentationMode: PreferenceMode;
  cardPresentation: {
    style: string;
    hover: string;
    radius: number;
    radiusInherited: boolean;
    toolbarRadius: number;
  };
  sortBy: GallerySortBy;
  sortOrder: 'asc' | 'desc';
  groupMode: GalleryGroupMode;
  extension: string;
  sourceFilter: string;
  albumFilter: string;
  studioFilter: string;
  selectedTags: string[];
  selectedCharacters: string[];
  facets: {
    albums: Array<[string, number]>;
    studios: Array<[string, number]>;
    tags: Array<[string, number]>;
    characters: Array<[string, number]>;
  };
  showHidden: boolean;
  onSearch: (value: string) => void;
  onFilter: (value: GalleryFilter) => void;
  onSortBy: (value: GallerySortBy) => void;
  onSortOrder: (value: 'asc' | 'desc') => void;
  onGroupMode: (value: GalleryGroupMode) => void;
  onExtension: (value: string) => void;
  onSourceFilter: (value: string) => void;
  onAlbumFilter: (value: string) => void;
  onStudioFilter: (value: string) => void;
  onSelectedTags: (value: string[]) => void;
  onSelectedCharacters: (value: string[]) => void;
  onShowHidden: (value: boolean) => void;
  onPresentationChange: (patch: Partial<GalleryPresentationSettings>) => Promise<void>;
  onCardRadiusChange: (radius: number) => Promise<void>;
  onCardRadiusReset: () => Promise<void>;
  onToggleFilter: () => void;
  onToggleGroup: () => void;
  onToggleFacet: (value: Exclude<GalleryFacetTray, null>) => void;
  onToggleTools: () => void;
  onToggleCollapse: () => void;
  onAddFolder: () => void;
  onRescan: () => void;
  onScanSource: (source: StorageSource) => void;
}) {
  const { width } = useWindowDimensions();
  const theme = useRuntimeTheme();
  const commandBarWidth = Math.min(Math.max(320, presentation.topBarWidth), Math.max(320, width - 16));
  return (
    <View style={[
      styles.commandBar,
      {
        borderRadius: cardPresentation.toolbarRadius,
        backgroundColor: theme.ui.bar,
        borderColor: theme.ui.stroke,
        left: Math.max(0, (width - commandBarWidth) / 2),
        right: undefined,
        width: commandBarWidth,
        minHeight: presentation.topBarHeight,
      },
      collapsed && styles.commandBarCollapsed,
    ]}>
      {!collapsed ? (
        <>
          <View style={styles.toolbar}>
            <View style={[styles.toolbarZone, { backgroundColor: theme.ui.soft, borderColor: theme.ui.hairline }]}>
              <ToolbarButton width={36} onPress={onToggleFilter} active={filter !== 'all'} accessibilityLabel="Media type">
                <MediaAllIcon color={filter === 'all' ? ui.textSecondary : section.gallery} />
                <ChevronIcon color={ui.textSecondary} size={8} />
              </ToolbarButton>
            </View>

            <View style={[styles.toolbarZone, styles.toolbarWork, { backgroundColor: theme.ui.soft, borderColor: theme.ui.hairline }]}>
              <ToolbarButton active accessibilityLabel="Search">
                <SearchIcon color={ui.text} />
              </ToolbarButton>
              <TextInput
                value={search}
                onChangeText={onSearch}
                placeholder="Search media by name, path or tag..."
                placeholderTextColor={ui.textMuted}
                autoCorrect={false}
                style={[styles.searchInput, { backgroundColor: theme.ui.input, borderColor: theme.ui.hairline, color: theme.ui.text }]}
              />
              <View style={styles.workActions}>
                <ToolbarButton onPress={onToggleFilter} active={filterTrayOpen || filter !== 'all'} accessibilityLabel="Filter and sort">
                  <FilterIcon color={filterTrayOpen || filter !== 'all' ? section.gallery : ui.textSecondary} />
                </ToolbarButton>
                <ToolbarButton onPress={onToggleGroup} active={groupTrayOpen || groupMode !== 'none'} accessibilityLabel="Group">
                  <GroupIcon color={groupTrayOpen || groupMode !== 'none' ? section.gallery : ui.textSecondary} />
                </ToolbarButton>
                <ToolbarButton
                  onPress={() => onToggleFacet('tags')}
                  active={facetTray === 'tags' || selectedTags.length > 0}
                  accessibilityLabel="Filter by tags"
                >
                  <TagIcon color={facetTray === 'tags' || selectedTags.length ? section.gallery : ui.textSecondary} />
                </ToolbarButton>
                <ToolbarButton
                  onPress={() => onToggleFacet('characters')}
                  active={facetTray === 'characters' || selectedCharacters.length > 0}
                  accessibilityLabel="Filter by characters"
                >
                  <CharactersIcon color={facetTray === 'characters' || selectedCharacters.length ? section.gallery : ui.textSecondary} />
                </ToolbarButton>
              </View>
            </View>

            <View style={[styles.toolbarZone, { backgroundColor: theme.ui.soft, borderColor: theme.ui.hairline }]}>
              <ToolbarButton width={36} onPress={onToggleTools} active={toolsTrayOpen} accessibilityLabel="View tools">
                <ChevronIcon color={ui.textSecondary} size={8} />
                <SlidersIcon color={toolsTrayOpen ? section.gallery : ui.textSecondary} />
              </ToolbarButton>
            </View>
          </View>

          {filterTrayOpen ? (
            <View style={styles.toolbarTray}>
              <TrayChoice label="All" active={filter === 'all'} onPress={() => onFilter('all')} />
              <TrayChoice label="Images" active={filter === 'image'} onPress={() => onFilter('image')} />
              <TrayChoice label="Videos" active={filter === 'video'} onPress={() => onFilter('video')} />
              <TrayChoice label="GIF" active={filter === 'animated'} onPress={() => onFilter('animated')} />
              <TrayDivider />
              {(['date_added', 'name', 'size', 'type', 'path', 'album'] as GallerySortBy[]).map((value) => (
                <TrayChoice key={value} label={'Sort ' + value.replace('_', ' ')} active={sortBy === value} onPress={() => onSortBy(value)} />
              ))}
              <TrayChoice label={sortOrder === 'asc' ? 'Ascending' : 'Descending'} active onPress={() => onSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')} />
              <TextInput
                value={extension}
                onChangeText={onExtension}
                placeholder="Extension"
                placeholderTextColor={ui.textMuted}
                autoCapitalize="none"
                style={styles.trayInput}
              />
              <TrayChoice label="All sources" active={!sourceFilter} onPress={() => onSourceFilter('')} />
              {Array.from(new Set(sources.map((source) => source.name))).slice(0, 5).map((sourceName) => (
                <TrayChoice key={sourceName} label={sourceName} active={sourceFilter === sourceName} onPress={() => onSourceFilter(sourceName)} />
              ))}
              {facets.albums.length ? <TrayDivider /> : null}
              {facets.albums.length ? <TrayChoice label="All albums" active={!albumFilter} onPress={() => onAlbumFilter('')} /> : null}
              {facets.albums.slice(0, 8).map(([name, count]) => (
                <TrayChoice key={'album-' + name} label={name + ' · ' + count} active={albumFilter === name} onPress={() => onAlbumFilter(albumFilter === name ? '' : name)} />
              ))}
              {facets.studios.length ? <TrayDivider /> : null}
              {facets.studios.length ? <TrayChoice label="All studios" active={!studioFilter} onPress={() => onStudioFilter('')} /> : null}
              {facets.studios.slice(0, 8).map(([name, count]) => (
                <TrayChoice key={'studio-' + name} label={name + ' · ' + count} active={studioFilter === name} onPress={() => onStudioFilter(studioFilter === name ? '' : name)} />
              ))}
              <TrayChoice label="Hidden" active={showHidden} onPress={() => onShowHidden(!showHidden)} />
            </View>
          ) : null}

          {groupTrayOpen ? (
            <View style={styles.toolbarTray}>
              {(['none', 'type', 'album', 'folder', 'tags', 'date'] as GalleryGroupMode[]).map((mode) => (
                <TrayChoice key={mode} label={mode === 'none' ? 'None' : mode[0].toUpperCase() + mode.slice(1)} active={groupMode === mode} onPress={() => onGroupMode(mode)} />
              ))}
            </View>
          ) : null}

          {facetTray === 'tags' ? (
            <View style={styles.toolbarTray}>
              <Text style={styles.traySectionLabel}>TAGS · AND</Text>
              {facets.tags.length ? facets.tags.slice(0, 24).map(([name, count]) => {
                const active = selectedTags.includes(name);
                return (
                  <TrayChoice
                    key={'tag-' + name}
                    label={name + ' · ' + count}
                    active={active}
                    onPress={() => onSelectedTags(active ? selectedTags.filter((value) => value !== name) : [...selectedTags, name])}
                  />
                );
              }) : <Text style={styles.trayStatus}>No tag metadata in the current library.</Text>}
              {selectedTags.length ? <TrayChoice label="Clear" active={false} onPress={() => onSelectedTags([])} /> : null}
            </View>
          ) : null}

          {facetTray === 'characters' ? (
            <View style={styles.toolbarTray}>
              <Text style={styles.traySectionLabel}>CHARACTERS · AND</Text>
              {facets.characters.length ? facets.characters.slice(0, 24).map(([name, count]) => {
                const active = selectedCharacters.includes(name);
                return (
                  <TrayChoice
                    key={'character-' + name}
                    label={name + ' · ' + count}
                    active={active}
                    onPress={() => onSelectedCharacters(active ? selectedCharacters.filter((value) => value !== name) : [...selectedCharacters, name])}
                  />
                );
              }) : <Text style={styles.trayStatus}>No character metadata in the current library.</Text>}
              {selectedCharacters.length ? <TrayChoice label="Clear" active={false} onPress={() => onSelectedCharacters([])} /> : null}
            </View>
          ) : null}

          {toolsTrayOpen ? (
            <View style={styles.toolbarTray}>
              <Text style={styles.traySectionLabel}>VIEW · {presentationMode === 'desktop' ? 'DESKTOP SYNC' : 'TABLET'}</Text>
              {presentationMode === 'desktop' ? (
                <Text style={styles.trayStatus}>Desktop presentation is read-only here. Turn style sync off in Settings to edit the saved tablet layout.</Text>
              ) : null}
              {(['masonry', 'grid', 'list'] as const).map((mode) => (
                <TrayChoice
                  key={mode}
                  label={mode[0].toUpperCase() + mode.slice(1)}
                  active={presentation.layoutMode === mode}
                  disabled={presentationMode === 'desktop'}
                  onPress={() => onPresentationChange({ layoutMode: mode })}
                />
              ))}
              {presentation.layoutMode !== 'list' ? (
                <>
                  <DisplayStepper
                    label="Cols"
                    value={presentation.cols}
                    min={1}
                    max={12}
                    step={1}
                    suffix=""
                    disabled={presentationMode === 'desktop'}
                    onChange={(cols) => onPresentationChange({ cols })}
                  />
                  <DisplayStepper
                    label="Gap"
                    value={presentation.gap}
                    min={0}
                    max={64}
                    step={2}
                    suffix="px"
                    disabled={presentationMode === 'desktop'}
                    onChange={(gap) => onPresentationChange({ gap })}
                  />
                  <DisplayStepper
                    label="Scale"
                    value={presentation.zoom}
                    min={60}
                    max={160}
                    step={5}
                    suffix="%"
                    disabled={presentationMode === 'desktop'}
                    onChange={(zoom) => onPresentationChange({ zoom })}
                  />
                  <DisplayStepper
                    label="Pad"
                    value={presentation.itemPadding}
                    min={0}
                    max={32}
                    step={1}
                    suffix="px"
                    disabled={presentationMode === 'desktop'}
                    onChange={(itemPadding) => onPresentationChange({ itemPadding })}
                  />
                  <DisplayStepper
                    label="Radius"
                    value={cardPresentation.radius}
                    min={0}
                    max={64}
                    step={1}
                    suffix="px"
                    disabled={presentationMode === 'desktop'}
                    onChange={onCardRadiusChange}
                  />
                  {!cardPresentation.radiusInherited ? (
                    <TrayChoice
                      label="Radius: use global"
                      active={false}
                      disabled={presentationMode === 'desktop'}
                      onPress={onCardRadiusReset}
                    />
                  ) : null}
                </>
              ) : null}
              <TrayChoice
                label="Names"
                active={presentation.showMediaName}
                disabled={presentationMode === 'desktop'}
                onPress={() => onPresentationChange({ showMediaName: !presentation.showMediaName })}
              />
              <TrayChoice
                label="Privacy blur"
                active={presentation.isBlurred}
                disabled={presentationMode === 'desktop'}
                onPress={() => onPresentationChange({ isBlurred: !presentation.isBlurred })}
              />
              <TrayChoice
                label="Hover preview"
                active={presentation.hoverAutoplay}
                disabled={presentationMode === 'desktop'}
                onPress={() => onPresentationChange({ hoverAutoplay: !presentation.hoverAutoplay })}
              />
              <TrayDivider />
              <Pressable disabled={busy} onPress={onAddFolder} style={[styles.trayAction, busy && styles.disabled]}>
                <PlusIcon color={section.gallery} size={14} />
                <Text style={styles.trayActionText}>Add folder</Text>
              </Pressable>
              <Pressable disabled={busy || !sources.length} onPress={onRescan} style={[styles.trayAction, (busy || !sources.length) && styles.disabled]}>
                {busy ? <ActivityIndicator size="small" color={section.gallery} /> : <RefreshIcon color={section.gallery} size={14} />}
                <Text style={styles.trayActionText}>Rescan</Text>
              </Pressable>
              {sources.slice(0, 4).map((source) => (
                <Pressable key={source.sourceId} disabled={busy} onPress={() => onScanSource(source)} style={styles.traySource}>
                  <Text numberOfLines={1} style={styles.traySourceText}>{source.name}</Text>
                </Pressable>
              ))}
              <View style={styles.trayGrow} />
              <Text numberOfLines={1} style={styles.trayStatus}>{status}</Text>
            </View>
          ) : null}
        </>
      ) : null}

      <Pressable onPress={onToggleCollapse} hitSlop={6} style={[styles.collapseHandle, collapsed && styles.collapseHandleCollapsed]}>
        <ChevronUpIcon color={ui.textSecondary} size={14} />
      </Pressable>
    </View>
  );
}

function ToolbarButton({
  children,
  active = false,
  width = 32,
  onPress,
  accessibilityLabel,
}: {
  children: React.ReactNode;
  active?: boolean;
  width?: number;
  onPress?: () => void;
  accessibilityLabel: string;
}) {
  const theme = useRuntimeTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={5}
      style={({ pressed }) => [
        styles.toolbarButton,
        {
          width,
          borderColor: theme.ui.hairline,
          backgroundColor: active ? withAlpha(theme.ui.accent, 0.12) : theme.ui.soft,
          borderRadius: theme.radius.global,
        },
        active && { borderColor: withAlpha(theme.ui.accent, 0.58) },
        pressed && { backgroundColor: withAlpha(theme.ui.accent, 0.16) },
      ]}
    >
      {children}
    </Pressable>
  );
}

function TrayChoice({
  label,
  active,
  disabled = false,
  onPress,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useRuntimeTheme();
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.trayChoice,
        { borderColor: theme.ui.hairline, backgroundColor: theme.ui.soft, borderRadius: theme.radius.global },
        active && { borderColor: withAlpha(theme.ui.accent, 0.6), backgroundColor: withAlpha(theme.ui.accent, 0.12) },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.trayChoiceText, { color: active ? theme.ui.accent : theme.ui.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

function TrayDivider() {
  return <View style={styles.trayDivider} />;
}

function DisplayStepper({
  label,
  value,
  min,
  max,
  step,
  suffix,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const theme = useRuntimeTheme();
  return (
    <View style={[styles.stepper, { borderColor: theme.ui.hairline, borderRadius: theme.radius.global }, disabled && styles.disabled]}>
      <Text style={[styles.stepperLabel, { color: theme.ui.textMuted }]}>{label}</Text>
      <Pressable disabled={disabled} onPress={() => onChange(Math.max(min, value - step))} style={[styles.stepperButton, { backgroundColor: theme.ui.soft }]}><Text style={[styles.stepperButtonText, { color: theme.ui.text }]}>−</Text></Pressable>
      <Text style={[styles.stepperValue, { color: theme.ui.textSecondary }]}>{value}{suffix}</Text>
      <Pressable disabled={disabled} onPress={() => onChange(Math.min(max, value + step))} style={[styles.stepperButton, { backgroundColor: theme.ui.soft }]}><Text style={[styles.stepperButtonText, { color: theme.ui.text }]}>+</Text></Pressable>
    </View>
  );
}

function useRemoteThumbnailUri(item: GalleryMedia) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (item.availability !== 'remote') {
      setUri(null);
      return;
    }
    getRemoteThumbnailUri(item)
      .then((next) => {
        if (!cancelled) setUri(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [item]);
  return uri;
}

function formatMediaSize(sizeBytes: number | null) {
  if (!sizeBytes || sizeBytes <= 0) return '—';
  if (sizeBytes >= 1024 * 1024 * 1024) return (sizeBytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
  if (sizeBytes >= 1024 * 1024) return (sizeBytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(sizeBytes / 1024)) + ' KB';
}

function MediaListRow({ item, blurred, onPress }: { item: GalleryMedia; blurred: boolean; onPress: () => void }) {
  const theme = useRuntimeTheme();
  const remoteThumb = useRemoteThumbnailUri(item);
  const previewUri = item.availability === 'local'
    ? item.previewUri || (item.kind === 'video' ? null : item.uri)
    : item.previewUri || remoteThumb;
  const updated = Number.isFinite(Date.parse(item.updatedAt))
    ? new Date(item.updatedAt).toLocaleDateString()
    : '—';

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onPress}
      delayLongPress={420}
      style={({ pressed }) => [
        styles.listRow,
        { backgroundColor: theme.ui.background, borderBottomColor: theme.ui.hairline },
        pressed && { backgroundColor: withAlpha(theme.ui.accent, 0.10) },
      ]}
    >
      <View style={[styles.listNameColumn, styles.listNameCell]}>
        <View style={styles.listThumb}>
          {previewUri ? <Image source={{ uri: previewUri }} blurRadius={blurred ? 22 : 0} resizeMode="cover" style={styles.listThumbImage} /> : <Text style={styles.listThumbFallback}>▶</Text>}
        </View>
        <View style={styles.listNameCopy}>
          <Text numberOfLines={1} style={[styles.listPrimary, { color: theme.ui.text }]}>{item.displayName}</Text>
          <Text numberOfLines={1} style={[styles.listSecondary, { color: theme.ui.textMuted }]}>{metadataString(item, 'filePath', 'path') || item.sourceName || 'Local library'}</Text>
        </View>
      </View>
      <Text numberOfLines={1} style={[styles.listCellText, styles.listTypeColumn]}>{kindLabel(item.kind)}</Text>
      <Text numberOfLines={1} style={[styles.listCellText, styles.listSizeColumn]}>{formatMediaSize(item.sizeBytes)}</Text>
      <Text numberOfLines={1} style={[styles.listCellText, styles.listSourceColumn]}>{item.sourceName || (item.availability === 'remote' ? 'Desktop' : 'Local')}</Text>
      <Text numberOfLines={1} style={[styles.listCellText, styles.listUpdatedColumn]}>{updated}</Text>
    </Pressable>
  );
}

function MediaCard({
  item,
  layoutMode,
  itemPadding,
  zoom,
  radius,
  cardStyle,
  hoverStyle,
  blurred,
  showMediaName,
  onPress,
}: {
  item: GalleryMedia;
  layoutMode: GalleryPresentationSettings['layoutMode'];
  itemPadding: number;
  zoom: number;
  radius: number;
  cardStyle: string;
  hoverStyle: string;
  blurred: boolean;
  showMediaName: boolean;
  onPress: () => void;
}) {
  const theme = useRuntimeTheme();
  const remoteThumb = useRemoteThumbnailUri(item);
  const previewUri = item.availability === 'local'
    ? item.previewUri || (item.kind === 'video' ? null : item.uri)
    : item.previewUri || remoteThumb;
  const metadataWidth = Number(item.metadata?.width || item.metadata?.pixelWidth || 0);
  const metadataHeight = Number(item.metadata?.height || item.metadata?.pixelHeight || 0);
  const ratio = metadataWidth > 0 && metadataHeight > 0 ? metadataWidth / metadataHeight : 1;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onPress}
      delayLongPress={420}
      style={({ pressed }) => [
        styles.card,
        {
          padding: itemPadding,
          borderRadius: radius,
          borderWidth: cardStyle === 'floating' ? 0 : 2,
          backgroundColor: theme.ui.raised,
          borderColor: theme.ui.stroke,
          flexDirection: layoutMode === 'list' ? 'row' : 'column',
          minHeight: layoutMode === 'list' ? 96 : undefined,
          gap: layoutMode === 'list' ? 12 : 0,
          shadowColor: cardStyle === 'floating' || hoverStyle === 'glow' ? '#000000' : undefined,
          shadowOpacity: cardStyle === 'floating' ? 0.32 : pressed && hoverStyle === 'glow' ? 0.32 : 0,
          shadowRadius: cardStyle === 'floating' ? 18 : pressed && hoverStyle === 'glow' ? 28 : 0,
          elevation: cardStyle === 'floating' ? 10 : pressed && hoverStyle === 'glow' ? 8 : 0,
        },
        pressed && hoverStyle === 'zoom' && styles.cardPressedZoom,
        pressed && hoverStyle === 'lift' && styles.cardPressedLift,
        pressed && hoverStyle === 'glow' && styles.cardPressedGlow,
      ]}
    >
      {({ pressed }) => (
        <>
          <View style={[
            styles.preview,
            {
              aspectRatio: layoutMode === 'masonry' ? ratio : layoutMode === 'grid' ? 1 : undefined,
              width: layoutMode === 'list' ? 96 : '100%',
              height: layoutMode === 'list' ? 76 : undefined,
              minHeight: layoutMode === 'list' ? 76 : 84,
              borderRadius: Math.max(0, radius - itemPadding),
            },
          ]}>
            {previewUri ? (
              <Image
                source={{ uri: previewUri }}
                blurRadius={blurred ? 22 : 0}
                style={[
                  styles.previewImage,
                  { transform: [{ scale: zoom / 100 }] },
                  pressed && hoverStyle !== 'none' && styles.previewImagePressed,
                ]}
                resizeMode="cover"
              />
            ) : (
              <View style={styles.videoFallback}>
                <Text style={styles.playIcon}>{item.availability === 'remote' ? '↓' : '▶'}</Text>
                <Text style={styles.videoFallbackText}>{item.availability === 'remote' ? 'ON PC' : 'VIDEO'}</Text>
              </View>
            )}
            {item.kind === 'video' ? (
              <View style={styles.kindBadge}><Text style={styles.kindBadgeText}>{kindLabel(item.kind)}</Text></View>
            ) : null}
            {item.availability === 'remote' ? (
              <View style={styles.remoteBadge}><Text style={styles.remoteBadgeText}>PC</Text></View>
            ) : null}
          </View>
          {showMediaName ? (
            <View style={[styles.cardBody, layoutMode === 'list' && styles.cardBodyList]}>
              <Text style={[styles.cardTitle, layoutMode === 'list' && styles.cardTitleList]} numberOfLines={1}>{item.displayName}</Text>
              {layoutMode === 'list' ? (
                <Text numberOfLines={1} style={styles.cardMeta}>
                  {kindLabel(item.kind)} · {item.sourceName || 'Local'} · {item.sizeBytes ? Math.round(item.sizeBytes / 1024) + ' KB' : '—'}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      )}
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
  screen: { flex: 1, backgroundColor: ui.background },
  commandBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 160,
    minHeight: 60,
    padding: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: ui.stroke,
    backgroundColor: ui.bar,
    elevation: 18,
  },
  commandBarCollapsed: {
    minHeight: 0,
    height: 0,
    padding: 0,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    elevation: 0,
  },
  toolbar: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  toolbarZone: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    padding: 3,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  toolbarWork: { flex: 1, minWidth: 0 },
  toolbarButton: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },
  toolbarButtonActive: {
    borderColor: withAlpha(ui.accent, 0.62),
    backgroundColor: withAlpha(ui.accent, 0.16),
  },
  toolbarButtonPressed: {
    backgroundColor: ui.raised,
  },
  searchInput: {
    flex: 1,
    minWidth: 60,
    height: 32,
    paddingHorizontal: 10,
    color: ui.text,
    backgroundColor: 'rgba(15,23,42,0.75)',
    borderWidth: 1,
    borderColor: ui.hairline,
    fontSize: 11,
  },
  workActions: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  toolbarTray: {
    minHeight: 40,
    paddingHorizontal: 9,
    paddingVertical: 7,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  trayChoice: {
    minHeight: 28,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: 'transparent',
  },
  trayChoiceActive: {
    borderColor: withAlpha(section.gallery, 0.7),
    backgroundColor: withAlpha(section.gallery, 0.12),
  },
  trayChoiceText: { color: ui.textSecondary, fontSize: 9, fontWeight: '800' },
  trayChoiceTextActive: { color: section.gallery },
  traySectionLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '900', letterSpacing: 1.1 },
  trayDivider: { width: 1, alignSelf: 'stretch', minHeight: 26, backgroundColor: ui.hairline },
  trayInput: {
    width: 92,
    height: 28,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.input,
    color: ui.text,
    fontSize: 9,
  },
  stepper: { height: 28, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: ui.hairline },
  stepperLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '800', paddingHorizontal: 6 },
  stepperButton: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.soft },
  stepperButtonText: { color: ui.text, fontSize: 14, fontWeight: '700' },
  stepperValue: { minWidth: 42, textAlign: 'center', color: ui.textSecondary, fontSize: 8, fontWeight: '800' },
  trayAction: {
    minHeight: 28,
    paddingHorizontal: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: 'transparent',
  },
  trayActionText: { color: ui.textSecondary, fontSize: 9, fontWeight: '800' },
  traySource: {
    maxWidth: 150,
    minHeight: 28,
    paddingHorizontal: 9,
    justifyContent: 'center',
    borderLeftWidth: 1,
    borderLeftColor: ui.hairline,
  },
  traySourceText: { color: ui.textMuted, fontSize: 9 },
  trayGrow: { flex: 1, minWidth: 6 },
  trayStatus: { maxWidth: 240, color: ui.textMuted, fontSize: 8 },
  collapseHandle: {
    position: 'absolute',
    left: '50%',
    bottom: -23,
    width: 46,
    height: 23,
    marginLeft: -23,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: ui.stroke,
    backgroundColor: ui.bar,
  },
  collapseHandleCollapsed: {
    top: 0,
    bottom: undefined,
    opacity: 0.45,
  },
  listContent: { width: '100%' },
  listHeader: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: ui.stroke,
    backgroundColor: ui.panel,
  },
  listHeaderText: { color: ui.textMuted, fontSize: 9, fontWeight: '900', letterSpacing: 0.9 },
  listRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: ui.hairline,
    backgroundColor: ui.background,
  },
  listRowPressed: { backgroundColor: withAlpha(ui.accent, 0.10) },
  listNameColumn: { flex: 3.1, minWidth: 220 },
  listTypeColumn: { flex: 0.72, minWidth: 64 },
  listSizeColumn: { flex: 0.78, minWidth: 68 },
  listSourceColumn: { flex: 1.35, minWidth: 100 },
  listUpdatedColumn: { flex: 1.05, minWidth: 92 },
  listNameCell: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 12 },
  listThumb: { width: 44, height: 44, overflow: 'hidden', backgroundColor: ui.backgroundDeep, alignItems: 'center', justifyContent: 'center' },
  listThumbImage: { width: '100%', height: '100%' },
  listThumbFallback: { color: ui.accent, fontSize: 16 },
  listNameCopy: { flex: 1, minWidth: 0 },
  listPrimary: { color: ui.text, fontSize: 12, fontWeight: '600' },
  listSecondary: { color: ui.textMuted, fontSize: 8, marginTop: 3 },
  listCellText: { color: ui.textSecondary, fontSize: 10, paddingRight: 8 },
  card: {
    width: '100%',
    backgroundColor: 'rgba(30,41,59,0.80)',
    borderWidth: 2,
    borderColor: 'rgba(51,65,85,0.60)',
  },
  cardPressedZoom: {
    transform: [{ scale: 1.018 }],
    borderColor: withAlpha(ui.accent, 0.50),
    elevation: 10,
  },
  cardPressedLift: {
    transform: [{ translateY: -5 }],
    borderColor: withAlpha(ui.accent, 0.44),
    elevation: 12,
  },
  cardPressedGlow: {
    borderColor: withAlpha(ui.accent, 0.62),
    elevation: 12,
  },
  preview: {
    width: '100%',
    minHeight: 84,
    overflow: 'hidden',
    backgroundColor: '#0f172a',
  },
  previewImage: { width: '100%', height: '100%' },
  previewImagePressed: { transform: [{ scale: 1.1 }] },
  videoFallback: { flex: 1, minHeight: 120, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0f172a' },
  playIcon: { color: ui.accent, fontSize: 28 },
  videoFallbackText: { color: ui.textSecondary, fontSize: 9, fontWeight: '900', letterSpacing: 1.6, marginTop: 5 },
  kindBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    backgroundColor: 'rgba(15,23,42,0.82)',
  },
  kindBadgeText: { color: '#fff', fontSize: 8, fontWeight: '900', letterSpacing: 0.8 },
  remoteBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    backgroundColor: ui.accent,
  },
  remoteBadgeText: { color: '#fff', fontSize: 8, fontWeight: '900' },
  cardBody: { height: 28, paddingTop: 7, alignItems: 'center' },
  cardBodyList: { flex: 1, height: 'auto', minHeight: 76, paddingTop: 0, alignItems: 'flex-start', justifyContent: 'center' },
  cardTitle: { width: '100%', color: ui.text, fontSize: 14, fontWeight: '500', textAlign: 'center' },
  cardTitleList: { textAlign: 'left' },
  cardMeta: { color: ui.textMuted, fontSize: 9, marginTop: 5 },
  emptyState: { minHeight: 310, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 12 },
  emptyTitle: { color: ui.text, fontSize: 18, fontWeight: '800', textAlign: 'center' },
  emptyText: { color: ui.textSecondary, lineHeight: 18, textAlign: 'center', maxWidth: 520, fontSize: 11 },
  emptyButton: {
    minHeight: 36,
    paddingHorizontal: 12,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    backgroundColor: section.gallery,
  },
  emptyButtonText: { color: ui.background, fontSize: 10, fontWeight: '900' },
  disabled: { opacity: 0.35 },
});
