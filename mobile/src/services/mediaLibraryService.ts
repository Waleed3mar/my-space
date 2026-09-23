import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Image, Platform } from 'react-native';

import type { GalleryMedia, MediaKind, MediaMetadata, ScanProgress, ScanResult, StorageSource } from '../domain/media';
import { withDatabase } from '../storage/database';

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'heic', 'heif', 'avif']);
const GIF_EXTENSIONS = new Set(['gif']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', '3gp', 'ts', 'm2ts']);
const MAX_MEDIA_PER_SCAN = 5000;
const MAX_SCAN_DEPTH = 12;

type ScannedEntry = {
  uri: string;
  name: string;
  kind: MediaKind;
  sizeBytes: number | null;
  modifiedAt: number | null;
};

type MediaDimensions = {
  width: number;
  height: number;
};

type GalleryRow = {
  asset_id: string;
  kind: MediaKind;
  display_name: string | null;
  metadata_json: string;
  updated_at: string;
  uri: string;
  size_bytes: number | null;
  availability: GalleryMedia['availability'];
  device_id: string;
  source_name: string | null;
};

function decodeSafName(uri: string) {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // Keep the original URI when a provider returns malformed escaping.
  }
  const documentPart = decoded.split('/document/').pop() ?? decoded;
  const finalPart = documentPart.split('/').pop() ?? documentPart;
  const colonTail = finalPart.split(':').pop() ?? finalPart;
  return colonTail.trim() || 'Android folder';
}

function getExtension(name: string) {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function classifyMedia(name: string): MediaKind | null {
  const extension = getExtension(name);
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (GIF_EXTENSIONS.has(extension)) return 'gif';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  return null;
}

async function stableId(seed: string) {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, seed);
}

async function collectMediaEntries(
  rootUri: string,
  onProgress?: (progress: ScanProgress) => void,
): Promise<{ entries: ScannedEntry[]; errors: number; scannedEntries: number }> {
  const queue: Array<{ uri: string; depth: number }> = [{ uri: rootUri, depth: 0 }];
  const entries: ScannedEntry[] = [];
  let errors = 0;
  let scannedEntries = 0;

  while (queue.length && entries.length < MAX_MEDIA_PER_SCAN) {
    const current = queue.shift();
    if (!current) break;
    let children: string[] = [];
    try {
      children = await FileSystem.StorageAccessFramework.readDirectoryAsync(current.uri);
    } catch {
      errors += 1;
      continue;
    }

    for (const childUri of children) {
      scannedEntries += 1;
      const name = decodeSafName(childUri);
      onProgress?.({ scannedEntries, mediaFound: entries.length, currentName: name });
      try {
        const info = await FileSystem.getInfoAsync(childUri);
        if (!info.exists) continue;
        if (info.isDirectory) {
          if (current.depth < MAX_SCAN_DEPTH) queue.push({ uri: childUri, depth: current.depth + 1 });
          continue;
        }
        const kind = classifyMedia(name);
        if (!kind) continue;
        entries.push({
          uri: childUri,
          name,
          kind,
          sizeBytes: typeof info.size === 'number' ? info.size : null,
          modifiedAt: typeof info.modificationTime === 'number' ? info.modificationTime : null,
        });
        if (entries.length >= MAX_MEDIA_PER_SCAN) break;
      } catch {
        errors += 1;
      }
    }
  }

  return { entries, errors, scannedEntries };
}

function normalizeDimensions(width: number, height: number): MediaDimensions | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return {
    width: Math.round(width),
    height: Math.round(height),
  };
}

function dimensionsFromMetadata(metadata: MediaMetadata): MediaDimensions | null {
  const width = Number(metadata.width ?? metadata.pixelWidth ?? 0);
  const height = Number(metadata.height ?? metadata.pixelHeight ?? 0);
  return normalizeDimensions(width, height);
}

async function getImageDimensions(uri: string): Promise<MediaDimensions | null> {
  try {
    const result = await Image.getSize(uri);
    return normalizeDimensions(result.width, result.height);
  } catch {
    return null;
  }
}

async function createVideoPreview(uri: string) {
  try {
    const result = await VideoThumbnails.getThumbnailAsync(uri, { time: 250, quality: 0.55 });
    return {
      previewUri: result.uri,
      dimensions: normalizeDimensions(result.width, result.height),
    };
  } catch {
    return { previewUri: null, dimensions: null };
  }
}

async function resolveLocalDimensions(
  kind: MediaKind,
  uri: string,
  previewUri: string | null,
): Promise<{ dimensions: MediaDimensions | null; previewUri: string | null }> {
  if (kind === 'image' || kind === 'gif') {
    return { dimensions: await getImageDimensions(uri), previewUri };
  }
  if (kind !== 'video') return { dimensions: null, previewUri };

  if (previewUri) {
    const dimensions = await getImageDimensions(previewUri);
    if (dimensions) return { dimensions, previewUri };
  }
  const preview = await createVideoPreview(uri);
  return preview;
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(concurrency, 1), items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const item = items[nextIndex];
      nextIndex += 1;
      await worker(item);
    }
  }));
}

async function backfillLocalDimensions(media: GalleryMedia[]) {
  const candidates = media.filter((item) => (
    item.availability === 'local'
    && (item.kind === 'image' || item.kind === 'gif' || item.kind === 'video')
    && !dimensionsFromMetadata(item.metadata)
  ));
  if (!candidates.length) return;

  const updates: Array<{ assetId: string; metadata: MediaMetadata }> = [];
  await runWithConcurrency(candidates, 6, async (item) => {
    const resolved = await resolveLocalDimensions(item.kind, item.uri, item.previewUri);
    if (!resolved.dimensions) return;
    const metadata: MediaMetadata = {
      ...item.metadata,
      width: resolved.dimensions.width,
      height: resolved.dimensions.height,
    };
    if (resolved.previewUri && resolved.previewUri !== item.previewUri) {
      metadata.previewUri = resolved.previewUri;
      item.previewUri = resolved.previewUri;
    }
    item.metadata = metadata;
    updates.push({ assetId: item.assetId, metadata });
  });

  if (!updates.length) return;
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      for (const update of updates) {
        const current = await db.getFirstAsync<{ metadata_json: string }>(
          'SELECT metadata_json FROM media_assets WHERE asset_id = ?',
          update.assetId,
        );
        let latestMetadata: MediaMetadata = {};
        try {
          latestMetadata = JSON.parse(current?.metadata_json || '{}') as MediaMetadata;
        } catch {
          latestMetadata = {};
        }
        const mergedMetadata: MediaMetadata = {
          ...latestMetadata,
          width: update.metadata.width,
          height: update.metadata.height,
        };
        if (typeof update.metadata.previewUri === 'string') {
          mergedMetadata.previewUri = update.metadata.previewUri;
        }
        await db.runAsync(
          'UPDATE media_assets SET metadata_json = ? WHERE asset_id = ?',
          JSON.stringify(mergedMetadata),
          update.assetId,
        );
      }
    });
  });
}

export async function requestStorageSource(): Promise<StorageSource | null> {
  if (Platform.OS !== 'android') throw new Error('Folder access is only available on Android.');
  const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permission.granted) return null;

  return withDatabase(async (db) => {
    const existing = await db.getFirstAsync<{
      source_id: string;
      name: string;
      directory_uri: string;
      enabled: number;
      created_at: string;
      last_scanned_at: string | null;
    }>('SELECT * FROM storage_sources WHERE directory_uri = ?', permission.directoryUri);
    if (existing) {
      return {
        sourceId: existing.source_id,
        name: existing.name,
        directoryUri: existing.directory_uri,
        enabled: Boolean(existing.enabled),
        createdAt: existing.created_at,
        lastScannedAt: existing.last_scanned_at,
      };
    }

    const source: StorageSource = {
      sourceId: Crypto.randomUUID(),
      name: decodeSafName(permission.directoryUri),
      directoryUri: permission.directoryUri,
      enabled: true,
      createdAt: new Date().toISOString(),
      lastScannedAt: null,
    };
    await db.runAsync(
      `INSERT INTO storage_sources(source_id, name, directory_uri, enabled, created_at, last_scanned_at)
       VALUES (?, ?, ?, 1, ?, NULL)`,
      source.sourceId,
      source.name,
      source.directoryUri,
      source.createdAt,
    );
    return source;
  });
}

export async function listStorageSources(): Promise<StorageSource[]> {
  return withDatabase(async (db) => {
    const rows = await db.getAllAsync<{
      source_id: string;
      name: string;
      directory_uri: string;
      enabled: number;
      created_at: string;
      last_scanned_at: string | null;
    }>('SELECT * FROM storage_sources WHERE enabled = 1 ORDER BY created_at ASC');
    return rows.map((row) => ({
      sourceId: row.source_id,
      name: row.name,
      directoryUri: row.directory_uri,
      enabled: Boolean(row.enabled),
      createdAt: row.created_at,
      lastScannedAt: row.last_scanned_at,
    }));
  });
}

export async function scanStorageSource(
  source: StorageSource,
  deviceId: string,
  onProgress?: (progress: ScanProgress) => void,
): Promise<ScanResult> {
  const scan = await collectMediaEntries(source.directoryUri, onProgress);
  const prepared = [] as Array<
    ScannedEntry & {
      assetId: string;
      replicaId: string;
      assetChangeId: string;
      replicaChangeId: string;
      previewUri: string | null;
      width: number | null;
      height: number | null;
      metadataJson: string;
    }
  >;

  for (let index = 0; index < scan.entries.length; index += 1) {
    const entry = scan.entries[index];
    const assetId = await stableId(`${deviceId}|${entry.uri}`);
    const replicaId = await stableId(`replica|${deviceId}|${entry.uri}`);
    const changeSeed = `${entry.name}|${entry.sizeBytes ?? ''}|${entry.modifiedAt ?? ''}`;
    const assetChangeId = await stableId(`change|media_asset|${assetId}|${changeSeed}`);
    const replicaChangeId = await stableId(`change|media_replica|${replicaId}|${changeSeed}`);
    const resolved = entry.kind === 'video'
      ? await resolveLocalDimensions(entry.kind, entry.uri, null)
      : await resolveLocalDimensions(entry.kind, entry.uri, entry.uri);
    const previewUri = entry.kind === 'video' ? resolved.previewUri : entry.uri;
    const metadata: MediaMetadata = {
      source: 'android-saf',
      sourceId: source.sourceId,
      extension: getExtension(entry.name),
      modifiedAt: entry.modifiedAt,
      previewUri,
      ...(resolved.dimensions || {}),
    };
    prepared.push({
      ...entry,
      assetId,
      replicaId,
      assetChangeId,
      replicaChangeId,
      previewUri,
      width: resolved.dimensions?.width ?? null,
      height: resolved.dimensions?.height ?? null,
      metadataJson: JSON.stringify(metadata),
    });
    onProgress?.({
      scannedEntries: scan.scannedEntries,
      mediaFound: index + 1,
      currentName: entry.name,
    });
  }

  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      await db.runAsync(
      `UPDATE media_replicas
       SET availability = 'missing', updated_at = ?
       WHERE source_id = ? AND device_id = ?`,
      now,
      source.sourceId,
      deviceId,
    );

      for (const entry of prepared) {
        const existingAsset = await db.getFirstAsync<{ revision: number }>(
        'SELECT revision FROM media_assets WHERE asset_id = ?',
        entry.assetId,
      );
        const existingReplica = await db.getFirstAsync<{ revision: number }>(
        'SELECT revision FROM media_replicas WHERE replica_id = ?',
        entry.replicaId,
      );
        const assetBaseRevision = Number(existingAsset?.revision ?? 0);
        const replicaBaseRevision = Number(existingReplica?.revision ?? 0);

        await db.runAsync(
        `INSERT INTO media_assets(asset_id, kind, display_name, metadata_json, revision, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, 0, ?, NULL)
         ON CONFLICT(asset_id) DO UPDATE SET
           kind = excluded.kind,
           display_name = excluded.display_name,
           metadata_json = excluded.metadata_json,
           updated_at = excluded.updated_at,
           deleted_at = NULL`,
        entry.assetId,
        entry.kind,
        entry.name,
        entry.metadataJson,
        now,
      );
        await db.runAsync(
        `INSERT INTO media_replicas(replica_id, asset_id, device_id, source_id, uri, size_bytes, fingerprint, availability, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'local', ?)
         ON CONFLICT(replica_id) DO UPDATE SET
           asset_id = excluded.asset_id,
           source_id = excluded.source_id,
           uri = excluded.uri,
           size_bytes = excluded.size_bytes,
           availability = 'local',
           updated_at = excluded.updated_at`,
        entry.replicaId,
        entry.assetId,
        deviceId,
        source.sourceId,
        entry.uri,
        entry.sizeBytes,
        now,
      );
      const syncMetadata = {
        source: 'android-saf',
        extension: getExtension(entry.name),
        modifiedAt: entry.modifiedAt,
        ...(entry.width && entry.height ? { width: entry.width, height: entry.height } : {}),
      };
        await db.runAsync(
        `INSERT OR IGNORE INTO sync_changes
          (change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at)
         VALUES (?, 'media_asset', ?, 'upsert', ?, ?, ?)`,
        entry.assetChangeId,
        entry.assetId,
        JSON.stringify({
          kind: entry.kind,
          displayName: entry.name,
          metadata: syncMetadata,
          revision: 0,
          updatedAt: now,
          deletedAt: null,
        }),
        assetBaseRevision,
        now,
      );
        await db.runAsync(
        `INSERT OR IGNORE INTO sync_changes
          (change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at)
         VALUES (?, 'media_replica', ?, 'upsert', ?, ?, ?)`,
        entry.replicaChangeId,
        entry.replicaId,
        JSON.stringify({
          replicaId: entry.replicaId,
          assetId: entry.assetId,
          deviceId,
          sizeBytes: entry.sizeBytes,
          fingerprint: null,
          availability: 'local',
          updatedAt: now,
        }),
        replicaBaseRevision,
        now,
      );
      }

      await db.runAsync('UPDATE storage_sources SET last_scanned_at = ? WHERE source_id = ?', now, source.sourceId);
    });
  });

  return { mediaFound: prepared.length, errors: scan.errors, scannedEntries: scan.scannedEntries };
}

export async function listGalleryMedia(limit?: number): Promise<GalleryMedia[]> {
  const rows = await withDatabase((db) => db.getAllAsync<GalleryRow>(
    `SELECT a.asset_id, a.kind, a.display_name, a.metadata_json, a.updated_at,
            r.uri, r.size_bytes, r.availability, r.device_id, s.name AS source_name
     FROM media_assets a
     JOIN media_replicas r ON r.rowid = (
       SELECT r2.rowid
       FROM media_replicas r2
       WHERE r2.asset_id = a.asset_id AND r2.availability IN ('local', 'remote')
       ORDER BY CASE r2.availability WHEN 'local' THEN 0 ELSE 1 END, r2.updated_at DESC
       LIMIT 1
     )
     LEFT JOIN storage_sources s ON s.source_id = r.source_id
     WHERE a.deleted_at IS NULL
     ORDER BY a.updated_at DESC
     LIMIT ?`,
    limit ?? -1,
  ));

  const media = rows.map((row) => {
    let metadata: MediaMetadata = {};
    try {
      metadata = JSON.parse(row.metadata_json || '{}') as MediaMetadata;
    } catch {
      metadata = {};
    }
    return {
      assetId: row.asset_id,
      kind: row.kind,
      displayName: row.display_name || 'Untitled media',
      uri: row.uri,
      previewUri: typeof metadata.previewUri === 'string' ? metadata.previewUri : null,
      sizeBytes: row.size_bytes,
      availability: row.availability,
      replicaDeviceId: row.device_id,
      sourceName: row.source_name,
      metadata,
      updatedAt: row.updated_at,
    } satisfies GalleryMedia;
  });
  await backfillLocalDimensions(media);
  return media;
}

export function formatBytes(bytes: number | null) {
  if (bytes == null || Number.isNaN(bytes)) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}
