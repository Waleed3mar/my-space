import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import {
  createMetadataEntity,
  listMetadataEntityMediaAssetIds,
  listMetadataEntities,
  renameMetadataEntity,
  type MetadataEntityKind,
  type MetadataListItem,
} from '../services/metadataService';
import type { DeviceDescriptor } from '../domain/sync';
import type { GalleryMedia } from '../domain/media';
import { listGalleryMedia } from '../services/mediaLibraryService';
import {
  EditIcon,
  GroupIcon,
  ListIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
} from '../ui/icons';
import { useRuntimeTheme } from '../ui/RuntimeThemeProvider';
import { section, ui, withAlpha } from '../ui/theme';
import { MediaViewer } from './MediaViewer';

const KIND_LABELS: Record<MetadataEntityKind, { singular: string; plural: string }> = {
  tag: { singular: 'Tag', plural: 'Tags' },
  album: { singular: 'Album', plural: 'Albums' },
  character: { singular: 'Character', plural: 'Characters' },
  studio: { singular: 'Studio', plural: 'Studios' },
};

function kindToCardSection(kind: MetadataEntityKind) {
  return kind === 'character' ? 'characters' : kind;
}

export function MetadataScreen({
  device,
  onChanged,
  initialKind = 'tag',
  lockedKind = false,
  viewSettings,
}: {
  device: DeviceDescriptor;
  onChanged: () => Promise<void>;
  initialKind?: MetadataEntityKind;
  lockedKind?: boolean;
  viewSettings?: unknown;
}) {
  const { width } = useWindowDimensions();
  const theme = useRuntimeTheme();
  const [kind, setKind] = useState<MetadataEntityKind>(initialKind);
  const [items, setItems] = useState<MetadataListItem[]>([]);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [entityMedia, setEntityMedia] = useState<GalleryMedia[]>([]);
  const [selectedMedia, setSelectedMedia] = useState<GalleryMedia | null>(null);
  const labels = KIND_LABELS[kind];
  const accent = kind === 'tag'
    ? section.tags
    : kind === 'album'
      ? section.albums
      : kind === 'studio'
        ? section.studios
        : section.characters;
  const resolvedViewSettings = viewSettings && typeof viewSettings === 'object' && !Array.isArray(viewSettings)
    ? viewSettings as Record<string, unknown>
    : {};
  const responsiveMax = width >= 1240 ? 8 : width >= 900 ? 5 : width >= 620 ? 3 : 2;
  const requestedColumns = Math.max(1, Math.min(12, Number(resolvedViewSettings.cols ?? 4) || 4));
  const columns = viewMode === 'list' ? 1 : Math.min(responsiveMax, requestedColumns);
  const contentPadding = Math.max(0, Math.min(48, Number(resolvedViewSettings.padding ?? (width >= 768 ? 14 : 10)) || 0));
  const gap = Math.max(0, Math.min(48, Number(resolvedViewSettings.gap ?? 12) || 0));
  const zoom = Math.max(50, Math.min(180, Number(resolvedViewSettings.zoom ?? 100) || 100)) / 100;
  const cardWidth = columns === 1
    ? width - contentPadding * 2
    : ((width - contentPadding * 2 - gap * (columns - 1)) / columns) * zoom;

  const refresh = useCallback(async () => {
    setItems(await listMetadataEntities(kind));
  }, [kind]);

  useEffect(() => {
    setEditingId(null);
    setEditingName('');
    setNewName('');
    setMessage('');
    refresh().catch((error) => setMessage(error instanceof Error ? error.message : String(error)));
  }, [refresh]);

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return items;
    return items.filter((item) => item.name.toLowerCase().includes(query));
  }, [items, search]);

  async function handleCreate() {
    if (busy || !newName.trim()) return;
    setBusy(true);
    setMessage('');
    try {
      await createMetadataEntity(kind, newName);
      setNewName('');
      setCreateOpen(false);
      await Promise.all([refresh(), onChanged()]);
      setMessage(labels.singular + ' created locally and queued for sync.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleRename() {
    if (busy || !editingId || !editingName.trim()) return;
    setBusy(true);
    setMessage('');
    try {
      await renameMetadataEntity(kind, editingId, editingName);
      setEditingId(null);
      setEditingName('');
      await Promise.all([refresh(), onChanged()]);
      setMessage(labels.singular + ' updated locally and queued for sync.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  function beginEdit(item: MetadataListItem) {
    setEditingId(item.id);
    setEditingName(item.name);
    setMessage('');
  }

  async function openEntityMedia(item: MetadataListItem) {
    setBusy(true);
    setMessage('');
    try {
      const [assetIds, gallery] = await Promise.all([
        listMetadataEntityMediaAssetIds(item.kind, item.id, item.name),
        listGalleryMedia(),
      ]);
      const ids = new Set(assetIds);
      const scoped = gallery.filter((mediaItem) => ids.has(mediaItem.assetId));
      setEntityMedia(scoped);
      setSelectedMedia(scoped[0] ?? null);
      if (!scoped.length) setMessage('No media is linked to this ' + labels.singular.toLowerCase() + ' yet.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.screen, { backgroundColor: theme.ui.background }]}>
      <View style={[
        styles.commandBar,
        {
          backgroundColor: theme.ui.bar,
          borderColor: theme.ui.stroke,
          borderRadius: theme.rounded.componentRadius.sectionToolbar,
        },
      ]}>
        <View style={styles.toolbar}>
          <View style={[styles.toolbarZone, styles.scopeZone]}>
            {!lockedKind ? (
              <Pressable
                onPress={() => setKind(kind === 'tag' ? 'album' : kind === 'album' ? 'studio' : kind === 'studio' ? 'character' : 'tag')}
                style={styles.scopeLabelButton}
              >
                <Text style={[styles.scopeLabel, { color: accent }]}>{labels.plural.toUpperCase()}</Text>
              </Pressable>
            ) : (
              <Text style={[styles.scopeLabel, { color: accent }]}>{labels.plural.toUpperCase()}</Text>
            )}
            <View style={styles.countBadge}><Text style={styles.countBadgeText}>{items.length}</Text></View>
            <Pressable onPress={() => setCreateOpen((value) => !value)} hitSlop={5} style={styles.iconButton}>
              <PlusIcon color={createOpen ? accent : ui.textSecondary} />
            </Pressable>
          </View>

          <View style={[styles.toolbarZone, styles.workZone]}>
            <View style={styles.iconButton}>
              <SearchIcon color={search ? accent : ui.textSecondary} />
            </View>
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={'Search ' + labels.plural.toLowerCase() + '...'}
              placeholderTextColor={theme.ui.textMuted}
              autoCorrect={false}
              style={[styles.searchInput, { backgroundColor: theme.ui.input, borderColor: theme.ui.hairline, color: theme.ui.text }]}
            />
            <Pressable disabled={busy} onPress={() => refresh()} hitSlop={5} style={styles.iconButton}>
              {busy ? <ActivityIndicator size="small" color={accent} /> : <RefreshIcon color={ui.textSecondary} />}
            </Pressable>
          </View>

          <View style={[styles.toolbarZone, styles.viewZone]}>
            <Pressable onPress={() => setViewMode('grid')} hitSlop={5} style={[styles.iconButton, viewMode === 'grid' && styles.iconButtonActive]}>
              <GroupIcon color={viewMode === 'grid' ? accent : ui.textSecondary} />
            </Pressable>
            <Pressable onPress={() => setViewMode('list')} hitSlop={5} style={[styles.iconButton, viewMode === 'list' && styles.iconButtonActive]}>
              <ListIcon color={viewMode === 'list' ? accent : ui.textSecondary} />
            </Pressable>
          </View>
        </View>

        {createOpen ? (
          <View style={styles.createTray}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              editable={!busy}
              placeholder={labels.singular + ' name'}
              placeholderTextColor={theme.ui.textMuted}
              autoCorrect={false}
              autoFocus
              onSubmitEditing={handleCreate}
              style={[styles.createInput, { backgroundColor: theme.ui.input, borderColor: theme.ui.stroke, color: theme.ui.text }]}
            />
            <Pressable
              disabled={busy || !newName.trim()}
              onPress={handleCreate}
              style={[styles.createButton, { backgroundColor: accent }, (busy || !newName.trim()) && styles.disabled]}
            >
              {busy ? <ActivityIndicator size="small" color={ui.background} /> : <Text style={styles.createButtonText}>Add</Text>}
            </Pressable>
            <Pressable onPress={() => setCreateOpen(false)} style={styles.cancelButton}>
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <FlatList
        key={'metadata-' + kind + '-' + viewMode + '-' + columns}
        data={visibleItems}
        numColumns={columns}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.content,
          {
            paddingHorizontal: contentPadding,
            paddingTop: createOpen ? 112 : 76,
          },
        ]}
        columnWrapperStyle={columns > 1 ? [styles.cardRow, { gap, marginBottom: gap }] : undefined}
        renderItem={({ item }) => (
          <MetadataCard
            item={item}
            width={cardWidth}
            accent={accent}
            listMode={viewMode === 'list'}
            editing={editingId === item.id}
            editingName={editingName}
            busy={busy}
            onBeginEdit={() => beginEdit(item)}
            onEditingName={setEditingName}
            onSave={handleRename}
            onViewMedia={() => openEntityMedia(item)}
            onCancel={() => {
              setEditingId(null);
              setEditingName('');
            }}
          />
        )}
        ListEmptyComponent={(
          <View style={styles.empty}>
            <Text style={[styles.emptyTitle, { color: theme.ui.text }]}>No {labels.plural.toLowerCase()} yet.</Text>
            <Text style={[styles.emptyText, { color: theme.ui.textSecondary }]}>
              {search ? 'Nothing matches the current search.' : 'Use the + button in the command bar to create one.'}
            </Text>
          </View>
        )}
        ListFooterComponent={(
          <View style={styles.footer}>
            {message ? <Text style={styles.message}>{message}</Text> : null}
          </View>
        )}
      />
      <MediaViewer
        media={selectedMedia}
        mediaList={entityMedia}
        localDeviceId={device.deviceId}
        onClose={() => setSelectedMedia(null)}
        onSelect={setSelectedMedia}
        onDownloaded={async (assetId) => {
          const gallery = await listGalleryMedia();
          const next = gallery.filter((mediaItem) => entityMedia.some((current) => current.assetId === mediaItem.assetId));
          setEntityMedia(next);
          setSelectedMedia(next.find((mediaItem) => mediaItem.assetId === assetId) ?? selectedMedia);
        }}
      />
    </View>
  );
}

function MetadataCard({
  item,
  width,
  accent,
  listMode,
  editing,
  editingName,
  busy,
  onBeginEdit,
  onEditingName,
  onSave,
  onViewMedia,
  onCancel,
}: {
  item: MetadataListItem;
  width: number;
  accent: string;
  listMode: boolean;
  editing: boolean;
  editingName: string;
  busy: boolean;
  onBeginEdit: () => void;
  onEditingName: (value: string) => void;
  onSave: () => void;
  onViewMedia: () => void;
  onCancel: () => void;
}) {
  const theme = useRuntimeTheme();
  const initials = item.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.slice(0, 1).toUpperCase())
    .join('') || '—';

  if (listMode) {
    return (
      <View style={[
        styles.listRow,
        {
          width,
          backgroundColor: theme.ui.panel,
          borderColor: theme.ui.hairline,
          borderRadius: theme.radius.global,
        },
      ]}>
        <View style={[styles.listMarker, { backgroundColor: accent }]} />
        {editing ? (
          <>
            <TextInput value={editingName} onChangeText={onEditingName} autoFocus style={styles.editInput} onSubmitEditing={onSave} />
            <Pressable disabled={busy || !editingName.trim()} onPress={onSave} style={styles.rowAction}><Text style={[styles.rowActionText, { color: accent }]}>Save</Text></Pressable>
            <Pressable onPress={onCancel} style={styles.rowAction}><Text style={styles.rowActionText}>Cancel</Text></Pressable>
          </>
        ) : (
          <>
            <Text numberOfLines={1} style={[styles.listName, { color: theme.ui.text }]}>{item.name}</Text>
            <Text style={[styles.listMeta, { color: theme.ui.textMuted }]}>{item.mediaCount} media · rev {item.revision}</Text>
            <Pressable onPress={onBeginEdit} hitSlop={7} style={styles.rowAction}>
              <EditIcon color={ui.textSecondary} size={14} />
            </Pressable>
          </>
        )}
      </View>
    );
  }

  return (
    <View style={[
      styles.card,
      {
        width,
        backgroundColor: theme.ui.panel,
        borderColor: withAlpha(accent, 0.18),
        borderRadius: theme.resolveCard(kindToCardSection(item.kind)).radius,
      },
    ]}>
      <View style={[styles.cardVisual, { backgroundColor: withAlpha(accent, 0.09) }]}>
        <Text style={[styles.initials, { color: accent }]}>{initials}</Text>
        <Text style={[styles.mediaCount, { color: accent }]}>{item.mediaCount}</Text>
      </View>
      <View style={styles.cardBody}>
        {editing ? (
          <>
            <TextInput value={editingName} onChangeText={onEditingName} autoFocus style={styles.cardEditInput} onSubmitEditing={onSave} />
            <View style={styles.editActions}>
              <Pressable disabled={busy || !editingName.trim()} onPress={onSave} style={styles.rowAction}><Text style={[styles.rowActionText, { color: accent }]}>Save</Text></Pressable>
              <Pressable onPress={onCancel} style={styles.rowAction}><Text style={styles.rowActionText}>Cancel</Text></Pressable>
            </View>
          </>
        ) : (
          <>
            <View style={styles.cardTitleRow}>
              <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.ui.text }]}>{item.name}</Text>
              <Text style={[styles.activeText, !item.active && { color: theme.ui.textMuted }]}>{item.active ? 'Active' : 'Inactive'}</Text>
            </View>
            <Text numberOfLines={2} style={[styles.cardDescription, { color: theme.ui.textMuted }]}>{item.description || 'No description yet.'}</Text>
            <View style={styles.cardFooter}>
              <Text style={styles.cardFooterText}>{item.mediaCount} media</Text>
              <Pressable onPress={onBeginEdit} hitSlop={7} style={styles.editIconButton}>
                <EditIcon color={accent} size={12} />
              </Pressable>
              <Pressable onPress={onViewMedia} disabled={busy} style={[styles.viewMediaButton, { backgroundColor: withAlpha(accent, 0.10) }]}>
                <Text style={[styles.viewMediaText, { color: accent }]}>View media</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111111' },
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
  toolbar: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 7 },
  toolbarZone: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    padding: 3,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  scopeZone: { flexShrink: 0 },
  workZone: { flex: 1, minWidth: 0 },
  viewZone: { flexShrink: 0 },
  scopeLabelButton: { justifyContent: 'center', paddingHorizontal: 4, minHeight: 32 },
  scopeLabel: { fontSize: 9, fontWeight: '900', letterSpacing: 0.7 },
  countBadge: { minWidth: 24, height: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.raised },
  countBadgeText: { color: ui.textSecondary, fontSize: 9, fontWeight: '900' },
  iconButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  iconButtonActive: { backgroundColor: withAlpha(ui.accent, 0.16), borderWidth: 1, borderColor: withAlpha(ui.accent, 0.62) },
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
  createTray: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  createInput: {
    flex: 1,
    minWidth: 120,
    height: 30,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: ui.stroke,
    backgroundColor: '#0f172a',
    color: ui.text,
    fontSize: 10,
  },
  createButton: { minWidth: 58, height: 30, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  createButtonText: { color: '#07111f', fontSize: 9, fontWeight: '900' },
  cancelButton: { height: 30, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 9, borderWidth: 1, borderColor: ui.hairline },
  cancelButtonText: { color: ui.textSecondary, fontSize: 9, fontWeight: '800' },
  disabled: { opacity: 0.4 },
  content: { width: '100%' },
  cardRow: { gap: 12, marginBottom: 12 },
  card: {
    minHeight: 262,
    borderWidth: 1,
    backgroundColor: 'rgba(15,23,42,0.96)',
    marginBottom: 12,
  },
  cardVisual: {
    height: 112,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: ui.hairline,
  },
  initials: { fontSize: 30, fontWeight: '900', letterSpacing: 0.8 },
  mediaCount: { fontSize: 25, fontWeight: '900' },
  cardBody: { flex: 1, minHeight: 150, paddingHorizontal: 12, paddingTop: 11, paddingBottom: 10, gap: 7 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, color: ui.text, fontSize: 14, fontWeight: '800' },
  activeText: { color: ui.success, fontSize: 8 },
  cardDescription: { color: ui.textSecondary, fontSize: 10, lineHeight: 15.5 },
  cardFooter: { marginTop: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardFooterText: { flex: 1, color: ui.textMuted, fontSize: 9 },
  editIconButton: { width: 28, height: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.soft },
  viewMediaButton: { minHeight: 26, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  viewMediaText: { fontSize: 8, fontWeight: '800' },
  cardEditInput: { height: 34, borderWidth: 1, borderColor: ui.stroke, backgroundColor: '#0f172a', color: ui.text, paddingHorizontal: 9, fontSize: 11 },
  editActions: { flexDirection: 'row', gap: 6 },
  listRow: {
    minHeight: 58,
    marginBottom: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.raised,
    paddingHorizontal: 12,
    gap: 10,
  },
  listMarker: { width: 3, height: 22 },
  listName: { flex: 1, color: ui.text, fontSize: 12, fontWeight: '700' },
  listMeta: { color: ui.textMuted, fontSize: 9 },
  editInput: { flex: 1, minWidth: 120, height: 34, borderWidth: 1, borderColor: ui.stroke, backgroundColor: '#0f172a', color: ui.text, paddingHorizontal: 9, fontSize: 11 },
  rowAction: { minWidth: 40, height: 30, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 },
  rowActionText: { color: ui.textSecondary, fontSize: 9, fontWeight: '800' },
  empty: { minHeight: 260, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 6 },
  emptyTitle: { color: ui.text, fontSize: 15, fontWeight: '800' },
  emptyText: { color: ui.textSecondary, fontSize: 10, textAlign: 'center' },
  footer: { minHeight: 34, padding: 10 },
  message: { color: ui.info, fontSize: 9, textAlign: 'center' },
});
