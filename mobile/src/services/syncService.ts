import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { GalleryMedia } from '../domain/media';
import type {
  DesktopLibraryManifest,
  DeviceDescriptor,
  PairingResult,
  RemoteSyncChange,
  SyncOverview,
  SyncPeer,
  SyncTransport,
} from '../domain/sync';
import {
  type BlockedSyncChange,
  getBlockedChangeCount,
  getMeta,
  getPendingChangeCount,
  getPendingChangesForPeer,
  listBlockedSyncChanges as listBlockedChangesFromDatabase,
  markChangesPushedForPeer,
  queueSyncChange,
  rebaseBlockedChangeForPeer,
  recordChangeOutcomesForPeer,
  setMeta,
  withDatabase,
} from '../storage/database';
import { ensureLocalDevice } from './deviceService';

const PEER_TOKEN_PREFIX = 'myspace.peer-token.';
export const MY_SPACE_API_PORT = 18472;
export const USB_SYNC_ENDPOINT = `http://127.0.0.1:${MY_SPACE_API_PORT}`;
const activeUploadTasks = new Map<string, ReturnType<typeof FileSystem.createUploadTask>>();

export type TransferJob = {
  jobId: string;
  assetId: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  state: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  bytesTotal: number | null;
  bytesDone: number;
  createdAt: string;
  updatedAt: string;
};

function normalizeEndpoint(endpoint: string) {
  return endpoint.trim().replace(/\/+$/, '');
}

async function getPeerToken(deviceId: string) {
  const token = await SecureStore.getItemAsync(`${PEER_TOKEN_PREFIX}${deviceId}`);
  if (!token) throw new Error('Peer token is missing. Pair this device again.');
  return token;
}

function endpointForPeer(peer: Pick<SyncPeer, 'endpoint' | 'wifiEndpoint' | 'transport'>) {
  if (peer.transport === 'usb') return USB_SYNC_ENDPOINT;
  return normalizeEndpoint(peer.wifiEndpoint || peer.endpoint);
}

async function authenticatedFetch(peer: Pick<SyncPeer, 'deviceId' | 'endpoint' | 'wifiEndpoint' | 'transport'>, path: string, init?: RequestInit) {
  const localDevice = await ensureLocalDevice();
  const token = await getPeerToken(peer.deviceId);
  const headers = new Headers(init?.headers);
  headers.set('X-MySpace-Peer-Id', localDevice.deviceId);
  headers.set('X-MySpace-Peer-Token', token);
  return fetch(`${endpointForPeer(peer)}${path}`, { ...init, headers });
}

async function preferredDesktopPeer() {
  const peers = await listSyncPeers();
  if (!peers.length) throw new Error('Pair this tablet with the desktop before enabling desktop-synced settings.');
  return peers[0];
}

export async function getDesktopSetting(key: string) {
  const peer = await preferredDesktopPeer();
  const response = await authenticatedFetch(peer, `/api/settings/${encodeURIComponent(key)}`);
  if (!response.ok) throw new Error(`Could not read desktop setting "${key}" (${response.status}).`);
  const payload = await response.json() as { value?: string | null };
  return {
    value: payload.value ?? null,
    etag: response.headers.get('etag'),
    peer,
  };
}

export async function putDesktopSetting(key: string, value: string, etag?: string | null) {
  const peer = await preferredDesktopPeer();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (etag) headers['If-Match'] = etag;
  const response = await authenticatedFetch(peer, `/api/settings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ value }),
  });
  if (!response.ok) throw new Error(`Could not update desktop setting "${key}" (${response.status}).`);
  return {
    payload: await response.json().catch(() => ({})),
    etag: response.headers.get('etag'),
  };
}

export async function pairWithDesktop(
  endpoint: string,
  pairingCode: string,
  transport: SyncTransport = 'wifi',
): Promise<PairingResult> {
  const localDevice = await ensureLocalDevice();
  const wifiEndpoint = transport === 'wifi' && endpoint.trim() ? normalizeEndpoint(endpoint) : null;
  const effectiveEndpoint = transport === 'usb' ? USB_SYNC_ENDPOINT : wifiEndpoint;
  if (!effectiveEndpoint) throw new Error('Enter the PC Wi-Fi endpoint first.');
  const response = await fetch(`${effectiveEndpoint}/api/sync/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairingCode, device: localDevice }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Pairing failed (${response.status}): ${errorBody}`);
  }

  const result = (await response.json()) as PairingResult;
  await SecureStore.setItemAsync(`${PEER_TOKEN_PREFIX}${result.localDevice.deviceId}`, result.authToken);

  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.runAsync(
      `INSERT INTO sync_peers
        (device_id, name, endpoint, wifi_endpoint, transport, device_type, platform, capabilities_json, protocol_version, paired_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         name = excluded.name,
         endpoint = excluded.endpoint,
         wifi_endpoint = COALESCE(excluded.wifi_endpoint, sync_peers.wifi_endpoint),
         transport = excluded.transport,
         device_type = excluded.device_type,
         platform = excluded.platform,
         capabilities_json = excluded.capabilities_json,
         protocol_version = excluded.protocol_version,
         last_seen_at = excluded.last_seen_at`,
      result.localDevice.deviceId,
      result.localDevice.name,
      effectiveEndpoint,
      wifiEndpoint,
      transport,
      result.localDevice.deviceType,
      result.localDevice.platform,
      JSON.stringify(result.localDevice.capabilities),
      result.localDevice.protocolVersion,
      now,
      now,
    );
  });

  return result;
}

export async function helloPeer(peer: Pick<SyncPeer, 'deviceId' | 'endpoint' | 'wifiEndpoint' | 'transport'>) {
  const localDevice = await ensureLocalDevice();
  const response = await authenticatedFetch(peer, '/api/sync/hello', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: localDevice }),
  });
  if (!response.ok) throw new Error(`Peer hello failed (${response.status})`);
  return response.json() as Promise<{ localDevice: DeviceDescriptor; serverTime: string }>;
}

export type PeerConnectionProbe = {
  online: boolean;
  checkedAt: string;
  remoteDevice?: DeviceDescriptor;
  serverTime?: string;
  error?: string;
};

export async function probePeerConnection(
  peer: Pick<SyncPeer, 'deviceId' | 'endpoint' | 'wifiEndpoint' | 'transport'>,
  timeoutMs = 4500,
): Promise<PeerConnectionProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const checkedAt = new Date().toISOString();
  try {
    const localDevice = await ensureLocalDevice();
    const response = await authenticatedFetch(peer, '/api/sync/hello', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: localDevice }),
    });
    if (!response.ok) throw new Error(`Connection check failed (${response.status})`);
    const result = (await response.json()) as { localDevice: DeviceDescriptor; serverTime: string };
    await withDatabase(async (db) => {
      await db.runAsync('UPDATE sync_peers SET last_seen_at = ? WHERE device_id = ?', checkedAt, peer.deviceId);
    });
    return {
      online: true,
      checkedAt,
      remoteDevice: result.localDevice,
      serverTime: result.serverTime,
    };
  } catch (error) {
    const message = error instanceof Error
      ? (error.name === 'AbortError' ? 'Connection check timed out' : error.message)
      : String(error);
    return { online: false, checkedAt, error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function getSyncOverview(): Promise<SyncOverview> {
  const peerCount = await withDatabase(async (db) => {
    const peerRow = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sync_peers');
    return Number(peerRow?.count ?? 0);
  });
  return {
    peerCount,
    pendingChangeCount: await getPendingChangeCount(),
    blockedChangeCount: await getBlockedChangeCount(),
  };
}

export async function listBlockedChanges(): Promise<BlockedSyncChange[]> {
  return listBlockedChangesFromDatabase();
}

export async function resolveBlockedChange(
  change: Pick<BlockedSyncChange, 'changeId' | 'deviceId'>,
  resolution: 'keep_local' | 'use_desktop',
) {
  if (resolution === 'keep_local') {
    await rebaseBlockedChangeForPeer(change.changeId, change.deviceId);
  } else {
    await markChangesPushedForPeer(change.deviceId, [change.changeId]);
  }
}

export async function listSyncPeers(): Promise<SyncPeer[]> {
  return withDatabase(async (db) => {
    const rows = await db.getAllAsync<{
      device_id: string;
      name: string;
      endpoint: string;
      wifi_endpoint: string | null;
      transport: SyncTransport;
      device_type: SyncPeer['deviceType'];
      platform: SyncPeer['platform'];
      capabilities_json: string;
      protocol_version: number;
      last_seen_at: string | null;
    }>('SELECT * FROM sync_peers ORDER BY paired_at ASC');
    return rows.map((row) => ({
      deviceId: row.device_id,
      name: row.name,
      endpoint: row.endpoint,
      wifiEndpoint: row.wifi_endpoint,
      transport: row.transport === 'usb' ? 'usb' : 'wifi',
      deviceType: row.device_type,
      platform: row.platform,
      capabilities: JSON.parse(row.capabilities_json || '[]') as string[],
      protocolVersion: row.protocol_version,
      lastSeenAt: row.last_seen_at,
    }));
  });
}

export async function setPeerTransport(
  deviceId: string,
  transport: SyncTransport,
  wifiEndpoint?: string,
) {
  return withDatabase(async (db) => {
    const row = await db.getFirstAsync<{ endpoint: string; wifi_endpoint: string | null; transport: string }>(
      'SELECT endpoint, wifi_endpoint, transport FROM sync_peers WHERE device_id = ?',
      deviceId,
    );
    if (!row) throw new Error('Paired PC was not found.');

    if (transport === 'usb') {
      await db.runAsync(
        "UPDATE sync_peers SET transport = 'usb', endpoint = ? WHERE device_id = ?",
        USB_SYNC_ENDPOINT,
        deviceId,
      );
      return;
    }

    const candidate = wifiEndpoint?.trim()
      ? normalizeEndpoint(wifiEndpoint)
      : row.wifi_endpoint || (row.transport === 'wifi' ? normalizeEndpoint(row.endpoint) : null);
    if (!candidate) throw new Error('Enter the PC Wi-Fi endpoint before switching to Wi-Fi.');
    await db.runAsync(
      "UPDATE sync_peers SET transport = 'wifi', endpoint = ?, wifi_endpoint = ? WHERE device_id = ?",
      candidate,
      candidate,
      deviceId,
    );
  });
}

async function applyDesktopLibrary(peer: SyncPeer, manifest: DesktopLibraryManifest) {
  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      await db.runAsync(
      `UPDATE media_replicas
       SET availability = 'missing', updated_at = ?
       WHERE device_id = ? AND uri LIKE 'remote://%'`,
      now,
      peer.deviceId,
    );

      for (const item of manifest.items) {
        await db.runAsync(
        `INSERT INTO media_assets(asset_id, kind, display_name, metadata_json, revision, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(asset_id) DO UPDATE SET
           kind = excluded.kind,
           display_name = excluded.display_name,
           metadata_json = excluded.metadata_json,
           revision = excluded.revision,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`,
        item.assetId,
        item.kind,
        item.displayName,
        JSON.stringify(item.metadata || {}),
        item.revision,
        item.updatedAt,
        item.deletedAt,
      );
        const remoteAvailability = item.replica.availability === 'missing' ? 'missing' : 'remote';
        await db.runAsync(
        `INSERT INTO media_replicas(
           replica_id, asset_id, device_id, source_id, uri, size_bytes,
           fingerprint, availability, updated_at
         ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
         ON CONFLICT(replica_id) DO UPDATE SET
           asset_id = excluded.asset_id,
           device_id = excluded.device_id,
           uri = excluded.uri,
           size_bytes = excluded.size_bytes,
           fingerprint = excluded.fingerprint,
           availability = excluded.availability,
           updated_at = excluded.updated_at`,
        item.replica.replicaId,
        item.assetId,
        item.replica.deviceId,
        `remote://${item.replica.deviceId}/${item.assetId}`,
        item.replica.sizeBytes,
        item.replica.fingerprint,
        remoteAvailability,
        item.replica.updatedAt,
        );
      }
    });
  });
}

async function applyRemoteChange(change: RemoteSyncChange, localDeviceId: string) {
  const deletedAt = change.operation === 'delete' || change.operation === 'unlink'
    ? new Date().toISOString()
    : null;
  const revision = typeof change.revision === 'number' ? change.revision : 0;
  const updatedAt = typeof change.payload.updatedAt === 'string'
    ? change.payload.updatedAt
    : (change.createdAt || new Date().toISOString());
  return withDatabase(async (db) => {
    await db.runAsync(
    `INSERT INTO sync_remote_entities(entity_type, entity_id, payload_json, revision, deleted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(entity_type, entity_id) DO UPDATE SET
       payload_json = excluded.payload_json,
       revision = excluded.revision,
       deleted_at = excluded.deleted_at,
       updated_at = excluded.updated_at`,
    change.entityType,
    change.entityId,
    JSON.stringify(change.payload || {}),
    change.revision,
    deletedAt,
    change.createdAt || new Date().toISOString(),
  );

    if (change.originDeviceId === localDeviceId) return;

  if (change.entityType === 'media_asset') {
    const payload = change.payload;
    const kind = typeof payload.kind === 'string' ? payload.kind : 'other';
    const displayName = typeof payload.displayName === 'string' ? payload.displayName : null;
    const assetRevision = typeof change.revision === 'number'
      ? change.revision
      : (typeof payload.revision === 'number' ? payload.revision : 0);
    const assetUpdatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : change.createdAt;
    await db.runAsync(
      `INSERT INTO media_assets(asset_id, kind, display_name, metadata_json, revision, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(asset_id) DO UPDATE SET
         kind = excluded.kind,
         display_name = excluded.display_name,
         metadata_json = excluded.metadata_json,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at`,
      change.entityId,
      kind,
      displayName,
      JSON.stringify(payload.metadata || {}),
      assetRevision,
      assetUpdatedAt || new Date().toISOString(),
      change.operation === 'delete' ? deletedAt : null,
    );
  }

  if (change.entityType === 'media_replica') {
    const payload = change.payload;
    if (change.operation === 'delete') {
      await db.runAsync('DELETE FROM media_replicas WHERE replica_id = ?', change.entityId);
      return;
    }
    const assetId = typeof payload.assetId === 'string' ? payload.assetId : '';
    const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId : change.originDeviceId;
    if (!assetId) return;
    const assetExists = await db.getFirstAsync<{ asset_id: string }>(
      'SELECT asset_id FROM media_assets WHERE asset_id = ?',
      assetId,
    );
    if (!assetExists) return;
    const remoteAvailability = payload.availability === 'missing' ? 'missing' : 'remote';
    await db.runAsync(
      `INSERT INTO media_replicas(
         replica_id, asset_id, device_id, source_id, uri, size_bytes,
         fingerprint, availability, revision, updated_at
       ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(replica_id) DO UPDATE SET
         asset_id = excluded.asset_id,
         device_id = excluded.device_id,
         uri = excluded.uri,
         size_bytes = excluded.size_bytes,
         fingerprint = excluded.fingerprint,
         availability = excluded.availability,
         revision = excluded.revision,
         updated_at = excluded.updated_at`,
      change.entityId,
      assetId,
      deviceId,
      `remote://${deviceId}/${assetId}`,
      typeof payload.sizeBytes === 'number' ? payload.sizeBytes : null,
      typeof payload.fingerprint === 'string' ? payload.fingerprint : null,
      remoteAvailability,
      revision,
      updatedAt,
    );
  }

  if (change.entityType === 'tag') {
    const payload = change.payload;
    if (change.operation === 'delete') {
      await db.runAsync(
        'UPDATE tags SET revision = ?, updated_at = ?, deleted_at = ? WHERE tag_id = ?',
        revision,
        updatedAt,
        deletedAt,
        change.entityId,
      );
      return;
    }
    await db.runAsync(
      `INSERT INTO tags(
         tag_id, name, is_active, aliases_json, description, favorite,
         parent_tag_id, avatar_asset_id, revision, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(tag_id) DO UPDATE SET
         name = excluded.name,
         is_active = excluded.is_active,
         aliases_json = excluded.aliases_json,
         description = excluded.description,
         favorite = excluded.favorite,
         parent_tag_id = excluded.parent_tag_id,
         avatar_asset_id = excluded.avatar_asset_id,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = NULL`,
      change.entityId,
      typeof payload.name === 'string' ? payload.name : null,
      payload.isActive === false ? 0 : 1,
      JSON.stringify(Array.isArray(payload.aliases) ? payload.aliases : []),
      typeof payload.description === 'string' ? payload.description : '',
      payload.favorite ? 1 : 0,
      typeof payload.parentTagId === 'string' ? payload.parentTagId : null,
      typeof payload.avatarAssetId === 'string' ? payload.avatarAssetId : null,
      revision,
      updatedAt,
    );
  }

  if (change.entityType === 'album') {
    const payload = change.payload;
    if (change.operation === 'delete') {
      await db.runAsync(
        'UPDATE albums SET revision = ?, updated_at = ?, deleted_at = ? WHERE album_id = ?',
        revision,
        updatedAt,
        deletedAt,
        change.entityId,
      );
      return;
    }
    await db.runAsync(
      `INSERT INTO albums(album_id, name, is_active, revision, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, NULL)
       ON CONFLICT(album_id) DO UPDATE SET
         name = excluded.name,
         is_active = excluded.is_active,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = NULL`,
      change.entityId,
      typeof payload.name === 'string' ? payload.name : null,
      payload.isActive === false ? 0 : 1,
      revision,
      updatedAt,
    );
  }

  if (change.entityType === 'studio') {
    const payload = change.payload;
    if (change.operation === 'delete') {
      await db.runAsync('UPDATE studios SET parent_studio_id = NULL WHERE parent_studio_id = ?', change.entityId);
      await db.runAsync(
        'UPDATE studios SET revision = ?, updated_at = ?, deleted_at = ? WHERE studio_id = ?',
        revision,
        updatedAt,
        deletedAt,
        change.entityId,
      );
      return;
    }
    await db.runAsync(
      `INSERT INTO studios(
         studio_id, name, is_active, aliases_json, description, url, favorite,
         parent_studio_id, image_asset_id, revision, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(studio_id) DO UPDATE SET
         name = excluded.name,
         is_active = excluded.is_active,
         aliases_json = excluded.aliases_json,
         description = excluded.description,
         url = excluded.url,
         favorite = excluded.favorite,
         parent_studio_id = excluded.parent_studio_id,
         image_asset_id = excluded.image_asset_id,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = NULL`,
      change.entityId,
      typeof payload.name === 'string' ? payload.name : null,
      payload.isActive === false ? 0 : 1,
      JSON.stringify(Array.isArray(payload.aliases) ? payload.aliases : []),
      typeof payload.description === 'string' ? payload.description : '',
      typeof payload.url === 'string' ? payload.url : '',
      payload.favorite ? 1 : 0,
      typeof payload.parentStudioId === 'string' ? payload.parentStudioId : null,
      typeof payload.imageAssetId === 'string' ? payload.imageAssetId : null,
      revision,
      updatedAt,
    );
  }

  if (change.entityType === 'character') {
    const payload = change.payload;
    if (change.operation === 'delete') {
      await db.runAsync(
        'UPDATE characters SET revision = ?, updated_at = ?, deleted_at = ? WHERE character_id = ?',
        revision,
        updatedAt,
        deletedAt,
        change.entityId,
      );
      return;
    }
    await db.runAsync(
      `INSERT INTO characters(
         character_id, name, alias, bio, age, nationality, gender, race,
         rating, tags_json, custom_fields_json, favorite, hidden, archived,
         avatar_asset_id, banner_asset_id, revision, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(character_id) DO UPDATE SET
         name = excluded.name,
         alias = excluded.alias,
         bio = excluded.bio,
         age = excluded.age,
         nationality = excluded.nationality,
         gender = excluded.gender,
         race = excluded.race,
         rating = excluded.rating,
         tags_json = excluded.tags_json,
         custom_fields_json = excluded.custom_fields_json,
         favorite = excluded.favorite,
         hidden = excluded.hidden,
         archived = excluded.archived,
         avatar_asset_id = excluded.avatar_asset_id,
         banner_asset_id = excluded.banner_asset_id,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = NULL`,
      change.entityId,
      typeof payload.name === 'string' ? payload.name : null,
      typeof payload.alias === 'string' ? payload.alias : null,
      typeof payload.bio === 'string' ? payload.bio : null,
      typeof payload.age === 'number' ? payload.age : null,
      typeof payload.nationality === 'string' ? payload.nationality : null,
      typeof payload.gender === 'string' ? payload.gender : null,
      typeof payload.race === 'string' ? payload.race : null,
      typeof payload.rating === 'number' ? payload.rating : 0,
      JSON.stringify(Array.isArray(payload.tags) ? payload.tags : []),
      JSON.stringify(payload.customFields && typeof payload.customFields === 'object' ? payload.customFields : {}),
      payload.favorite ? 1 : 0,
      payload.hidden ? 1 : 0,
      payload.archived ? 1 : 0,
      typeof payload.avatarAssetId === 'string' ? payload.avatarAssetId : null,
      typeof payload.bannerAssetId === 'string' ? payload.bannerAssetId : null,
      revision,
      updatedAt,
    );
  }

  if (change.entityType === 'media_tag') {
    const payload = change.payload;
    const assetId = typeof payload.assetId === 'string' ? payload.assetId : '';
    const tagId = typeof payload.tagId === 'string' ? payload.tagId : '';
    if (!assetId || !tagId) return;
    await db.runAsync(
      `INSERT INTO media_tags(relation_id, asset_id, tag_id, revision, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(relation_id) DO UPDATE SET
         asset_id = excluded.asset_id,
         tag_id = excluded.tag_id,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at`,
      change.entityId,
      assetId,
      tagId,
      revision,
      updatedAt,
      change.operation === 'unlink' ? deletedAt : null,
    );
  }

  if (change.entityType === 'media_album') {
    const payload = change.payload;
    const assetId = typeof payload.assetId === 'string' ? payload.assetId : '';
    const albumId = typeof payload.albumId === 'string' ? payload.albumId : '';
    if (change.operation === 'delete') {
      await db.runAsync(
        'UPDATE media_albums SET revision = ?, updated_at = ?, deleted_at = ? WHERE relation_id = ?',
        revision,
        updatedAt,
        deletedAt,
        change.entityId,
      );
      return;
    }
    if (!assetId || !albumId) return;
    await db.runAsync(
      `INSERT INTO media_albums(relation_id, asset_id, album_id, revision, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, NULL)
       ON CONFLICT(relation_id) DO UPDATE SET
         asset_id = excluded.asset_id,
         album_id = excluded.album_id,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = NULL`,
      change.entityId,
      assetId,
      albumId,
      revision,
      updatedAt,
    );
  }

  if (change.entityType === 'media_studio') {
    const payload = change.payload;
    const assetId = typeof payload.assetId === 'string' ? payload.assetId : change.entityId;
    const studioId = typeof payload.studioId === 'string' ? payload.studioId : '';
    const relationId = change.entityId;
    const asset = await db.getFirstAsync<{ metadata_json: string }>('SELECT metadata_json FROM media_assets WHERE asset_id = ?', assetId);
    if (!asset) return;
    let metadata: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(asset.metadata_json || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>;
    } catch {
      metadata = {};
    }
    if (change.operation === 'delete') {
      await db.runAsync(
        'UPDATE media_studios SET revision = ?, updated_at = ?, deleted_at = ? WHERE relation_id = ?',
        revision,
        updatedAt,
        deletedAt,
        relationId,
      );
      delete metadata.studioId;
      delete metadata.studio_id;
      delete metadata.studio;
      delete metadata.studioName;
    } else {
      if (!studioId) return;
      await db.runAsync(
        `INSERT INTO media_studios(relation_id, asset_id, studio_id, revision, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(relation_id) DO UPDATE SET asset_id = excluded.asset_id, studio_id = excluded.studio_id,
           revision = excluded.revision, updated_at = excluded.updated_at, deleted_at = NULL`,
        relationId,
        assetId,
        studioId,
        revision,
        updatedAt,
      );
      metadata.studioId = studioId;
      metadata.studioName = typeof payload.studioName === 'string' ? payload.studioName : '';
      delete metadata.studio_id;
      delete metadata.studio;
    }
    await db.runAsync('UPDATE media_assets SET metadata_json = ?, updated_at = ? WHERE asset_id = ?', JSON.stringify(metadata), updatedAt, assetId);
  }

  if (change.entityType === 'character_media') {
    const payload = change.payload;
    const characterId = typeof payload.characterId === 'string' ? payload.characterId : '';
    const assetId = typeof payload.assetId === 'string' ? payload.assetId : '';
    if (!characterId || !assetId) return;
    await db.runAsync(
      `INSERT INTO character_media(
         relation_id, character_id, asset_id, revision, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(relation_id) DO UPDATE SET
         character_id = excluded.character_id,
         asset_id = excluded.asset_id,
         revision = excluded.revision,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at`,
      change.entityId,
      characterId,
      assetId,
      revision,
      updatedAt,
      change.operation === 'unlink' ? deletedAt : null,
    );
  }
  });
}

async function setLocalEntityRevision(
  db: SQLiteDatabase,
  outcome: { entityType: string; entityId: string; revision: number | null },
) {
  if (typeof outcome.revision !== 'number') return;
  if (outcome.entityType === 'media_asset') {
    await db.runAsync('UPDATE media_assets SET revision = ? WHERE asset_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'media_replica') {
    await db.runAsync('UPDATE media_replicas SET revision = ? WHERE replica_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'tag') {
    await db.runAsync('UPDATE tags SET revision = ? WHERE tag_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'album') {
    await db.runAsync('UPDATE albums SET revision = ? WHERE album_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'studio') {
    await db.runAsync('UPDATE studios SET revision = ? WHERE studio_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'character') {
    await db.runAsync('UPDATE characters SET revision = ? WHERE character_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'media_tag') {
    await db.runAsync('UPDATE media_tags SET revision = ? WHERE relation_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'media_album') {
    await db.runAsync('UPDATE media_albums SET revision = ? WHERE relation_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'media_studio') {
    await db.runAsync('UPDATE media_studios SET revision = ? WHERE relation_id = ?', outcome.revision, outcome.entityId);
  } else if (outcome.entityType === 'character_media') {
    await db.runAsync('UPDATE character_media SET revision = ? WHERE relation_id = ?', outcome.revision, outcome.entityId);
  }
}

async function pushPendingChanges(peer: SyncPeer) {
  let appliedTotal = 0;
  const blockedTotal: SyncBlockedOutcome[] = [];

  for (;;) {
    const changes = await getPendingChangesForPeer(peer.deviceId, 500);
    if (!changes.length) return { applied: appliedTotal, blocked: blockedTotal };

    const response = await authenticatedFetch(peer, '/api/sync/changes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes }),
    });
    if (!response.ok) throw new Error(`Push failed (${response.status}): ${await response.text()}`);
    const result = (await response.json()) as {
      results?: Array<{
        changeId: string;
        entityType: string;
        entityId: string;
        status: string;
        revision: number | null;
        reason?: string | null;
      }>;
    };
    const outcomes = Array.isArray(result.results) ? result.results : [];
    if (
      outcomes.length !== changes.length
      || changes.some((change) => !outcomes.some((outcome) => outcome.changeId === change.changeId))
    ) {
      throw new Error('Push response did not contain a result for every submitted change.');
    }
    const unexpected = outcomes.find(
      (outcome) => !['applied', 'conflict', 'rejected'].includes(outcome.status),
    );
    if (unexpected) {
      throw new Error(`Unexpected sync result status: ${unexpected.status}`);
    }
    const applied = outcomes.filter((outcome) => outcome.status === 'applied');
    if (applied.length) {
      await withDatabase(async (db) => {
        await db.withTransactionAsync(async () => {
          for (const outcome of applied) {
            await setLocalEntityRevision(db, outcome);
          }
        });
      });
      await markChangesPushedForPeer(peer.deviceId, applied.map((outcome) => outcome.changeId));
      appliedTotal += applied.length;
    }

    const blocked = outcomes.filter(
      (outcome): outcome is SyncBlockedOutcome => outcome.status === 'conflict' || outcome.status === 'rejected',
    );
    if (blocked.length) {
      await withDatabase(async (db) => {
        await db.withTransactionAsync(async () => {
          for (const outcome of blocked) {
            await setLocalEntityRevision(db, outcome);
          }
        });
      });
      await recordChangeOutcomesForPeer(peer.deviceId, blocked);
      blockedTotal.push(...blocked);
    }
  }
}

async function pullChanges(peer: SyncPeer) {
  const localDevice = await ensureLocalDevice();
  const sequenceKey = `sync.peer.${peer.deviceId}.sequence`;
  let cursor = Number((await getMeta(sequenceKey)) || 0);
  let pulled = 0;
  for (;;) {
    const previousCursor = cursor;
    const response = await authenticatedFetch(
      peer,
      `/api/sync/changes?sinceSequence=${encodeURIComponent(String(cursor))}&limit=1000`,
    );
    if (!response.ok) throw new Error(`Pull failed (${response.status}): ${await response.text()}`);
    const result = (await response.json()) as {
      changes: RemoteSyncChange[];
      latestSequence: number;
      hasMore?: boolean;
    };
    for (const change of result.changes) {
      await applyRemoteChange(change, localDevice.deviceId);
    }
    pulled += result.changes.length;

    const nextCursor = Number(result.latestSequence || previousCursor);
    if (nextCursor < previousCursor) throw new Error('Sync change cursor moved backwards.');
    if (nextCursor > previousCursor) {
      cursor = nextCursor;
      await setMeta(sequenceKey, String(cursor));
    }
    if (!result.hasMore) break;
    if (nextCursor <= previousCursor) throw new Error('Sync change pagination did not advance.');
  }
  return pulled;
}

async function bootstrapDesktopLibrary(peer: SyncPeer) {
  const items: DesktopLibraryManifest['items'] = [];
  let afterId = 0;
  while (true) {
    const response = await authenticatedFetch(peer, `/api/sync/library?limit=1000&afterId=${afterId}`);
    if (!response.ok) throw new Error(`Library sync failed (${response.status}): ${await response.text()}`);
    const manifest = (await response.json()) as DesktopLibraryManifest;
    if (manifest.device.deviceId !== peer.deviceId || !Array.isArray(manifest.items)) {
      throw new Error('Invalid library response from the paired PC.');
    }
    if (!Object.hasOwn(manifest, 'nextAfterId')) {
      throw new Error('Update and restart My Space on the PC before syncing this library.');
    }
    items.push(...manifest.items);
    if (manifest.nextAfterId == null) {
      await applyDesktopLibrary(peer, { ...manifest, items });
      return items.length;
    }
    if (!Number.isSafeInteger(manifest.nextAfterId) || manifest.nextAfterId <= afterId) {
      throw new Error('Library pagination did not advance. Try syncing again.');
    }
    afterId = manifest.nextAfterId;
  }
}

export async function syncWithPeer(peer: SyncPeer) {
  await helloPeer(peer);
  const pushResult = await pushPendingChanges(peer);
  const transfers = await uploadLocalFilesToPeer(peer);
  const pulled = await pullChanges(peer);
  const libraryItems = peer.platform === 'windows' ? await bootstrapDesktopLibrary(peer) : 0;
  await withDatabase(async (db) => {
    await db.runAsync('UPDATE sync_peers SET last_seen_at = ? WHERE device_id = ?', new Date().toISOString(), peer.deviceId);
  });
  return {
    pushed: pushResult.applied,
    blocked: pushResult.blocked,
    transfers,
    pulled,
    libraryItems,
  };
}

export async function syncAllPeers() {
  const peers = await listSyncPeers();
  const results = [] as Array<{
    peer: SyncPeer;
    pushed: number;
    blocked: SyncBlockedOutcome[];
    transfers: { uploaded: number; skipped: number; failed: number };
    pulled: number;
    libraryItems: number;
  }>;
  for (const peer of peers) {
    try {
      results.push({ peer, ...(await syncWithPeer(peer)) });
    } catch (primaryError) {
      const fallbackTransport: SyncTransport = peer.transport === 'usb' ? 'wifi' : 'usb';
      const canTryFallback = fallbackTransport === 'usb' || Boolean(peer.wifiEndpoint);
      if (!canTryFallback) throw primaryError;

      const fallbackPeer: SyncPeer = {
        ...peer,
        transport: fallbackTransport,
        endpoint: fallbackTransport === 'usb' ? USB_SYNC_ENDPOINT : peer.wifiEndpoint!,
      };
      try {
        const fallbackResult = await syncWithPeer(fallbackPeer);
        await setPeerTransport(peer.deviceId, fallbackTransport, peer.wifiEndpoint || undefined);
        results.push({ peer: fallbackPeer, ...fallbackResult });
      } catch {
        throw primaryError;
      }
    }
  }
  const receipt: LastSyncReceipt = {
    completedAt: new Date().toISOString(),
    peerCount: results.length,
    libraryItems: results.reduce((sum, result) => sum + result.libraryItems, 0),
    pushed: results.reduce((sum, result) => sum + result.pushed, 0),
    blocked: results.reduce((sum, result) => sum + result.blocked.length, 0),
    pulled: results.reduce((sum, result) => sum + result.pulled, 0),
  };
  await setMeta(LAST_SYNC_RECEIPT_KEY, JSON.stringify(receipt));
  return results;
}

export type LastSyncReceipt = {
  completedAt: string;
  peerCount: number;
  libraryItems: number;
  pushed: number;
  blocked: number;
  pulled: number;
};

export type SyncBlockedOutcome = {
  changeId: string;
  entityType: string;
  entityId: string;
  status: 'conflict' | 'rejected';
  revision: number | null;
  reason?: string | null;
};

const LAST_SYNC_RECEIPT_KEY = 'sync.last-successful-receipt';

export async function getLastSyncReceipt(): Promise<LastSyncReceipt | null> {
  try {
    const raw = await getMeta(LAST_SYNC_RECEIPT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastSyncReceipt;
    if (!parsed?.completedAt) return null;
    return {
      ...parsed,
      blocked: Number(parsed.blocked || 0),
    };
  } catch {
    return null;
  }
}

function safeFileName(name: string) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'media.bin';
}

export type DownloadLocation =
  | { type: 'internal' }
  | { type: 'saf'; uri: string; label: string; available: boolean };
const DOWNLOAD_LOCATION_KEY = 'downloads.location';

export async function getDownloadLocation(): Promise<DownloadLocation> {
  try {
    const raw = await getMeta(DOWNLOAD_LOCATION_KEY);
    if (!raw) return { type: 'internal' };
    const parsed = JSON.parse(raw) as Partial<DownloadLocation> & { type?: string; uri?: string; label?: string };
    if (parsed?.type === 'saf' && parsed.uri) {
      let available = false;
      try {
        await FileSystem.StorageAccessFramework.readDirectoryAsync(parsed.uri);
        available = true;
      } catch {
        // Persisted SAF grants can outlive a folder that was renamed, moved, or deleted.
      }
      return {
        type: 'saf',
        uri: parsed.uri,
        label: parsed.label || 'SD card folder',
        available,
      };
    }
  } catch {
    // Corrupt setting falls back to internal storage.
  }
  return { type: 'internal' };
}

export async function setDownloadLocationInternal() {
  await setMeta(DOWNLOAD_LOCATION_KEY, JSON.stringify({ type: 'internal' }));
}

export async function setDownloadLocationSaf(uri: string, label: string) {
  await setMeta(DOWNLOAD_LOCATION_KEY, JSON.stringify({ type: 'saf', uri, label }));
}

function guessMimeType(fileName: string) {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return (
    {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      heic: 'image/heic',
      heif: 'image/heif',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      mkv: 'video/x-matroska',
      webm: 'video/webm',
    } as Record<string, string>
  )[ext] ?? 'application/octet-stream';
}

async function copyFileToSaf(sourceUri: string, dirUri: string, fileName: string) {
  const baseName = fileName.replace(/\.[^.]*$/, '') || 'media';
  const created = await FileSystem.StorageAccessFramework.createFileAsync(
    dirUri,
    baseName,
    guessMimeType(fileName),
  );
  const CHUNK_BYTES = 1024 * 1024;
  let position = 0;
  let first = true;
  for (;;) {
    const chunk = await FileSystem.readAsStringAsync(sourceUri, {
      encoding: FileSystem.EncodingType.Base64,
      position,
      length: CHUNK_BYTES,
    });
    if (!chunk) break;
    await FileSystem.writeAsStringAsync(created, chunk, {
      encoding: FileSystem.EncodingType.Base64,
      append: !first,
    });
    first = false;
    position += CHUNK_BYTES;
  }
  return created;
}

function shortHash(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
  return Math.abs(hash).toString(36);
}

async function peerAuthHeaders(peer: Pick<SyncPeer, 'deviceId' | 'endpoint' | 'wifiEndpoint' | 'transport'>) {
  const localDevice = await ensureLocalDevice();
  const token = await getPeerToken(peer.deviceId);
  return {
    'X-MySpace-Peer-Id': localDevice.deviceId,
    'X-MySpace-Peer-Token': token,
  };
}

export async function listTransferJobs(): Promise<TransferJob[]> {
  return withDatabase(async (db) => {
    const rows = await db.getAllAsync<{
      job_id: string;
      asset_id: string;
      source_device_id: string;
      target_device_id: string;
      state: TransferJob['state'];
      bytes_total: number | null;
      bytes_done: number;
      created_at: string;
      updated_at: string;
    }>('SELECT * FROM transfer_jobs ORDER BY updated_at DESC');
    return rows.map((row) => ({
      jobId: row.job_id,
      assetId: row.asset_id,
      sourceDeviceId: row.source_device_id,
      targetDeviceId: row.target_device_id,
      state: row.state,
      bytesTotal: row.bytes_total,
      bytesDone: Number(row.bytes_done || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  });
}

export async function cancelTransferJob(jobId: string) {
  const task = activeUploadTasks.get(jobId);
  if (task) await task.cancelAsync();
  await withDatabase(async (db) => {
    await db.runAsync(
      "UPDATE transfer_jobs SET state = 'canceled', updated_at = ? WHERE job_id = ?",
      new Date().toISOString(),
      jobId,
    );
  });
}

export async function retryTransferJob(jobId: string) {
  await withDatabase(async (db) => {
    await db.runAsync(
      "UPDATE transfer_jobs SET state = 'queued', bytes_done = 0, updated_at = ? WHERE job_id = ?",
      new Date().toISOString(),
      jobId,
    );
  });
}

async function uploadLocalFilesToPeer(peer: SyncPeer) {
  if (peer.platform !== 'windows') return { uploaded: 0, skipped: 0, failed: 0 };
  const localDevice = await ensureLocalDevice();
  const rows = await withDatabase(async (db) => db.getAllAsync<{
    asset_id: string;
    uri: string;
    size_bytes: number | null;
    display_name: string | null;
  }>(
    `SELECT r.asset_id, r.uri, r.size_bytes, a.display_name
     FROM media_replicas r
     JOIN media_assets a ON a.asset_id = r.asset_id
     WHERE r.device_id = ? AND r.availability = 'local' AND a.deleted_at IS NULL`,
    localDevice.deviceId,
  ));
  let uploaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of rows) {
    const path = `/api/sync/media/${encodeURIComponent(row.asset_id)}/file`;
    const existing = await authenticatedFetch(peer, path, { method: 'HEAD' });
    if (existing.ok) {
      skipped += 1;
      continue;
    }
    if (existing.status !== 404) {
      failed += 1;
      continue;
    }

    const jobId = `${peer.deviceId}:${row.asset_id}`;
    const existingJob = await withDatabase(async (db) => db.getFirstAsync<{ state: TransferJob['state'] }>(
      'SELECT state FROM transfer_jobs WHERE job_id = ?',
      jobId,
    ));
    if (existingJob?.state === 'canceled') {
      skipped += 1;
      continue;
    }

    let uploadUri = row.uri;
    let stagedUri: string | null = null;
    try {
      if (uploadUri.startsWith('content://')) {
        stagedUri = await resolvePlayableUri(uploadUri);
        uploadUri = stagedUri;
      }
      const info = await FileSystem.getInfoAsync(uploadUri);
      if (!info.exists) {
        failed += 1;
        continue;
      }
      const bytesTotal = row.size_bytes ?? (typeof info.size === 'number' ? info.size : null);
      const now = new Date().toISOString();
      await withDatabase(async (db) => {
        await db.runAsync(
          `INSERT INTO transfer_jobs(job_id, asset_id, source_device_id, target_device_id, state, bytes_total, bytes_done, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'running', ?, 0, ?, ?)
           ON CONFLICT(job_id) DO UPDATE SET state = 'running', bytes_total = excluded.bytes_total, bytes_done = 0, updated_at = excluded.updated_at`,
          jobId,
          row.asset_id,
          localDevice.deviceId,
          peer.deviceId,
          bytesTotal,
          now,
          now,
        );
      });
      const headers: Record<string, string> = await peerAuthHeaders(peer);
      if (bytesTotal != null) headers['X-MySpace-File-Size'] = String(bytesTotal);
      headers['Content-Type'] = guessMimeType(row.display_name || row.uri);
      let lastProgressWrite = 0;
      const task = FileSystem.createUploadTask(
        `${endpointForPeer(peer)}${path}`,
        uploadUri,
        {
          httpMethod: 'PUT',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers,
        },
        (progress) => {
          const stamp = Date.now();
          if (stamp - lastProgressWrite < 300 && progress.totalBytesSent < progress.totalBytesExpectedToSend) return;
          lastProgressWrite = stamp;
          void withDatabase(async (db) => {
            await db.runAsync(
              'UPDATE transfer_jobs SET bytes_done = ?, bytes_total = ?, updated_at = ? WHERE job_id = ?',
              progress.totalBytesSent,
              progress.totalBytesExpectedToSend || bytesTotal,
              new Date().toISOString(),
              jobId,
            );
          });
        },
      );
      activeUploadTasks.set(jobId, task);
      const result = await task.uploadAsync();
      if (!result) {
        await withDatabase(async (db) => db.runAsync(
          "UPDATE transfer_jobs SET state = 'canceled', updated_at = ? WHERE job_id = ?",
          new Date().toISOString(),
          jobId,
        ));
        skipped += 1;
        continue;
      }
      if (result.status < 200 || result.status >= 300) throw new Error(`Upload failed (${result.status})`);
      await withDatabase(async (db) => db.runAsync(
        "UPDATE transfer_jobs SET state = 'done', bytes_done = COALESCE(bytes_total, bytes_done), updated_at = ? WHERE job_id = ?",
        new Date().toISOString(),
        jobId,
      ));
      uploaded += 1;
    } catch {
      failed += 1;
      await withDatabase(async (db) => db.runAsync(
        "UPDATE transfer_jobs SET state = 'failed', updated_at = ? WHERE job_id = ?",
        new Date().toISOString(),
        jobId,
      )).catch(() => undefined);
    } finally {
      activeUploadTasks.delete(jobId);
      if (stagedUri) await FileSystem.deleteAsync(stagedUri, { idempotent: true }).catch(() => undefined);
    }
  }
  return { uploaded, skipped, failed };
}

export async function getRemoteFileUrl(media: GalleryMedia) {
  if (media.availability !== 'remote') throw new Error('Only PC files can be streamed.');
  const peers = await listSyncPeers();
  const peer = peers.find((candidate) => candidate.deviceId === media.replicaDeviceId);
  if (!peer) throw new Error('The device that owns this file is not paired anymore.');
  return {
    url: `${endpointForPeer(peer)}/api/sync/media/${encodeURIComponent(media.assetId)}/file`,
    headers: await peerAuthHeaders(peer),
  };
}

export async function getRemoteThumbnailUri(media: GalleryMedia): Promise<string | null> {
  if (media.availability !== 'remote') return null;
  if (media.kind !== 'image' && media.kind !== 'video' && media.kind !== 'gif') return null;
  if (!FileSystem.cacheDirectory) return null;
  try {
    const dir = `${FileSystem.cacheDirectory}thumb-cache/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    const prefix = media.assetId.slice(0, 16);
    const dest = `${dir}${prefix}-${shortHash(media.updatedAt)}.jpg`;
    if ((await FileSystem.getInfoAsync(dest)).exists) return dest;
    const peers = await listSyncPeers();
    const peer = peers.find((candidate) => candidate.deviceId === media.replicaDeviceId);
    if (!peer) return null;
    const result = await FileSystem.downloadAsync(
      `${endpointForPeer(peer)}/api/sync/media/${encodeURIComponent(media.assetId)}/thumbnail?size=320`,
      dest,
      { headers: await peerAuthHeaders(peer) },
    );
    if (result.status !== 200) {
      await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => undefined);
      return null;
    }
    const names = await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[]);
    await Promise.all(
      names
        .filter((name) => name.startsWith(prefix) && name !== `${prefix}-${shortHash(media.updatedAt)}.jpg`)
        .map((name) => FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true }).catch(() => undefined)),
    );
    return dest;
  } catch {
    return null;
  }
}

export async function getDesktopMediaThumbnailUri(mediaId: string | number, size = 640): Promise<string | null> {
  if (!FileSystem.cacheDirectory) return null;
  try {
    const peer = await preferredDesktopPeer();
    const dir = `${FileSystem.cacheDirectory}home-thumb-cache/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    const safeId = String(mediaId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeSize = Math.max(120, Math.min(1280, Math.round(size)));
    const destination = `${dir}${safeId}-${safeSize}.jpg`;
    if ((await FileSystem.getInfoAsync(destination)).exists) return destination;
    const result = await FileSystem.downloadAsync(
      `${endpointForPeer(peer)}/api/thumbnail/${encodeURIComponent(String(mediaId))}?size=${safeSize}`,
      destination,
      { headers: await peerAuthHeaders(peer) },
    );
    if (result.status !== 200) {
      await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
      return null;
    }
    return destination;
  } catch {
    return null;
  }
}

export async function resolvePlayableUri(uri: string) {
  if (!uri.startsWith('content://')) return uri;
  if (!FileSystem.cacheDirectory) throw new Error('Android app storage is unavailable.');
  const stagingDir = `${FileSystem.cacheDirectory}playback/`;
  await FileSystem.makeDirectoryAsync(stagingDir, { intermediates: true });
  const safeName = uri.replace(/[^a-zA-Z0-9]/g, '_').slice(-48) || 'media';
  const destination = `${stagingDir}${Date.now()}-${safeName}`;
  await FileSystem.copyAsync({ from: uri, to: destination });
  return destination;
}

export async function downloadRemoteMedia(media: GalleryMedia, localDeviceId: string) {
  if (media.availability !== 'remote') return media.uri;
  const peers = await listSyncPeers();
  const peer = peers.find((candidate) => candidate.deviceId === media.replicaDeviceId);
  if (!peer) throw new Error('The device that owns this file is not paired anymore.');
  const token = await getPeerToken(peer.deviceId);
  const localDevice = await ensureLocalDevice();
  const headers = {
    'X-MySpace-Peer-Id': localDevice.deviceId,
    'X-MySpace-Peer-Token': token,
  };
  const fileName = `${media.assetId.slice(0, 12)}-${safeFileName(media.displayName)}`;
  const url = `${endpointForPeer(peer)}/api/sync/media/${encodeURIComponent(media.assetId)}/file`;
  const location = await getDownloadLocation();
  let finalUri: string;
  if (location.type === 'saf') {
    if (!location.available) {
      throw new Error('The saved SD card folder is no longer available. Open Sync > Downloads and choose a folder again.');
    }
    if (!FileSystem.cacheDirectory) throw new Error('Android app storage is unavailable.');
    const stagingDir = `${FileSystem.cacheDirectory}download-staging/`;
    await FileSystem.makeDirectoryAsync(stagingDir, { intermediates: true });
    const staging = `${stagingDir}${fileName}`;
    const result = await FileSystem.downloadAsync(url, staging, { headers });
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`File download failed (${result.status})`);
    }
    try {
      finalUri = await copyFileToSaf(result.uri, location.uri, fileName);
    } catch (error) {
      await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
      throw error instanceof Error ? error : new Error(String(error));
    }
    await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
  } else {
    if (!FileSystem.documentDirectory) throw new Error('Android app storage is unavailable.');
    const directory = `${FileSystem.documentDirectory}synced-media/`;
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    const result = await FileSystem.downloadAsync(url, `${directory}${fileName}`, { headers });
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`File download failed (${result.status})`);
    }
    finalUri = result.uri;
  }

  const replicaId = Crypto.randomUUID();
  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.runAsync(
      `INSERT INTO media_replicas(
         replica_id, asset_id, device_id, source_id, uri, size_bytes,
         fingerprint, availability, updated_at
       ) VALUES (?, ?, ?, NULL, ?, ?, NULL, 'local', ?)`,
      replicaId,
      media.assetId,
      localDeviceId,
      finalUri,
      media.sizeBytes,
      now,
    );
  });
  await queueSyncChange({
    entityType: 'media_replica',
    entityId: replicaId,
    operation: 'upsert',
    payload: {
      replicaId,
      assetId: media.assetId,
      deviceId: localDeviceId,
      sizeBytes: media.sizeBytes,
      fingerprint: null,
      availability: 'local',
      updatedAt: now,
    },
    baseRevision: 0,
  });
  return finalUri;
}
