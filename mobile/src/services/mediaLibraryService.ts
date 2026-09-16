import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Platform } from 'react-native';

import type { GalleryMedia, MediaKind, ScanProgress, ScanResult, StorageSource } from '../domain/media';
import { getDatabase } from '../storage/database';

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

async function maybeCreateVideoPreview(uri: string) {
  try {
    const result = await VideoThumbnails.getThumbnailAsync(uri, { time: 250, quality: 0.55 });
    return result.uri;
  } catch {
    return null;
  }
}

export async function requestStorageSource(): Promise<StorageSource | null> {
  if (Platform.OS !== 'android') throw new Error('Folder access is only available on Android.');
  const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permission.granted) return null;

  const db = await getDatabase();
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
}

export async function listStorageSources(): Promise<StorageSource[]> {
  const db = await getDatabase();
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
    const previewUri = entry.kind === 'video' ? await maybeCreateVideoPreview(entry.uri) : entry.uri;
    const metadata = {
      source: 'android-saf',
      sourceId: source.sourceId,
      extension: getExtension(entry.name),
      modifiedAt: entry.modifiedAt,
      previewUri,
    };
    prepared.push({
      ...entry,
      assetId,
      replicaId,
      assetChangeId,
      replicaChangeId,
      previewUri,
      metadataJson: JSON.stringify(metadata),
    });
    onProgress?.({
      scannedEntries: scan.scannedEntries,
      mediaFound: index + 1,
      currentName: entry.name,
    });
  }

  const db = await getDatabase();
  const now = new Date().toISOString();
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
      };
      await db.runAsync(
        `INSERT OR IGNORE INTO sync_changes
          (change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at)
         VALUES (?, 'media_asset', ?, 'upsert', ?, 0, ?)`,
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
        now,
      );
      await db.runAsync(
        `INSERT OR IGNORE INTO sync_changes
          (change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at)
         VALUES (?, 'media_replica', ?, 'upsert', ?, 0, ?)`,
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
        now,
      );
    }

    await db.runAsync('UPDATE storage_sources SET last_scanned_at = ? WHERE source_id = ?', now, source.sourceId);
  });

  return { mediaFound: prepared.length, errors: scan.errors, scannedEntries: scan.scannedEntries };
}

export async function listGalleryMedia(limit = 2000): Promise<GalleryMedia[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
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
  }>(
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
    limit,
  );

  return rows.map((row) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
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
    };
  });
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
