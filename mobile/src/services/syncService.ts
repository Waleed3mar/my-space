import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';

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
  getDatabase,
  getMeta,
  getPendingChangeCount,
  getPendingChangesForPeer,
  markChangesPushedForPeer,
  queueSyncChange,
  setMeta,
} from '../storage/database';
import { ensureLocalDevice } from './deviceService';

const PEER_TOKEN_PREFIX = 'myspace.peer-token.';
export const MY_SPACE_API_PORT = 18472;
export const USB_SYNC_ENDPOINT = `http://127.0.0.1:${MY_SPACE_API_PORT}`;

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

export async function pairWithDesktop(
  endpoint: string,
  pairingCode: string,
  transport: SyncTransport = 'wifi',
): Promise<PairingResult> {
  const localDevice = await ensureLocalDevice();
  const wifiEndpoint = endpoint.trim() ? normalizeEndpoint(endpoint) : null;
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

  const db = await getDatabase();
  const now = new Date().toISOString();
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

export async function getSyncOverview(): Promise<SyncOverview> {
  const db = await getDatabase();
  const peerRow = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sync_peers');
  return {
    peerCount: Number(peerRow?.count ?? 0),
    pendingChangeCount: await getPendingChangeCount(),
  };
}

export async function listSyncPeers(): Promise<SyncPeer[]> {
  const db = await getDatabase();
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
}

export async function setPeerTransport(
  deviceId: string,
  transport: SyncTransport,
  wifiEndpoint?: string,
) {
  const db = await getDatabase();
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
}

async function applyDesktopLibrary(peer: SyncPeer, manifest: DesktopLibraryManifest) {
  const db = await getDatabase();
  const now = new Date().toISOString();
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
}

async function applyRemoteChange(change: RemoteSyncChange, localDeviceId: string) {
  const db = await getDatabase();
  const deletedAt = change.operation === 'delete' ? new Date().toISOString() : null;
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
    change.baseRevision,
    deletedAt,
    change.createdAt || new Date().toISOString(),
  );

  if (change.originDeviceId === localDeviceId) return;

  if (change.entityType === 'media_asset') {
    const payload = change.payload;
    const kind = typeof payload.kind === 'string' ? payload.kind : 'other';
    const displayName = typeof payload.displayName === 'string' ? payload.displayName : null;
    const revision = typeof payload.revision === 'number' ? payload.revision : 0;
    const updatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : change.createdAt;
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
      revision,
      updatedAt || new Date().toISOString(),
      change.operation === 'delete' ? deletedAt : null,
    );
  }

  if (change.entityType === 'media_replica') {
    const payload = change.payload;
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
      change.entityId,
      assetId,
      deviceId,
      `remote://${deviceId}/${assetId}`,
      typeof payload.sizeBytes === 'number' ? payload.sizeBytes : null,
      typeof payload.fingerprint === 'string' ? payload.fingerprint : null,
      remoteAvailability,
      typeof payload.updatedAt === 'string' ? payload.updatedAt : new Date().toISOString(),
    );
  }
}

async function pushPendingChanges(peer: SyncPeer) {
  const changes = await getPendingChangesForPeer(peer.deviceId, 500);
  if (!changes.length) return 0;
  const response = await authenticatedFetch(peer, '/api/sync/changes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes }),
  });
  if (!response.ok) throw new Error(`Push failed (${response.status}): ${await response.text()}`);
  await markChangesPushedForPeer(peer.deviceId, changes.map((change) => change.changeId));
  return changes.length;
}

async function pullChanges(peer: SyncPeer) {
  const localDevice = await ensureLocalDevice();
  const sequenceKey = `sync.peer.${peer.deviceId}.sequence`;
  const sinceSequence = Number((await getMeta(sequenceKey)) || 0);
  const response = await authenticatedFetch(
    peer,
    `/api/sync/changes?sinceSequence=${encodeURIComponent(String(sinceSequence))}&limit=1000`,
  );
  if (!response.ok) throw new Error(`Pull failed (${response.status}): ${await response.text()}`);
  const result = (await response.json()) as { changes: RemoteSyncChange[]; latestSequence: number };
  for (const change of result.changes) {
    await applyRemoteChange(change, localDevice.deviceId);
  }
  await setMeta(sequenceKey, String(result.latestSequence));
  return result.changes.length;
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
  const pushed = await pushPendingChanges(peer);
  const pulled = await pullChanges(peer);
  const libraryItems = peer.platform === 'windows' ? await bootstrapDesktopLibrary(peer) : 0;
  const db = await getDatabase();
  await db.runAsync('UPDATE sync_peers SET last_seen_at = ? WHERE device_id = ?', new Date().toISOString(), peer.deviceId);
  return { pushed, pulled, libraryItems };
}

export async function syncAllPeers() {
  const peers = await listSyncPeers();
  const results = [] as Array<{ peer: SyncPeer; pushed: number; pulled: number; libraryItems: number }>;
  for (const peer of peers) {
    results.push({ peer, ...(await syncWithPeer(peer)) });
  }
  return results;
}

function safeFileName(name: string) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'media.bin';
}

export async function downloadRemoteMedia(media: GalleryMedia, localDeviceId: string) {
  if (media.availability !== 'remote') return media.uri;
  const peers = await listSyncPeers();
  const peer = peers.find((candidate) => candidate.deviceId === media.replicaDeviceId);
  if (!peer) throw new Error('The device that owns this file is not paired anymore.');
  const token = await getPeerToken(peer.deviceId);
  if (!FileSystem.documentDirectory) throw new Error('Android app storage is unavailable.');
  const directory = `${FileSystem.documentDirectory}synced-media/`;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}${media.assetId.slice(0, 12)}-${safeFileName(media.displayName)}`;
  const localDevice = await ensureLocalDevice();
  const result = await FileSystem.downloadAsync(
    `${endpointForPeer(peer)}/api/sync/media/${encodeURIComponent(media.assetId)}/file`,
    destination,
    {
      headers: {
        'X-MySpace-Peer-Id': localDevice.deviceId,
        'X-MySpace-Peer-Token': token,
      },
    },
  );
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`File download failed (${result.status})`);
  }

  const db = await getDatabase();
  const replicaId = Crypto.randomUUID();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO media_replicas(
       replica_id, asset_id, device_id, source_id, uri, size_bytes,
       fingerprint, availability, updated_at
     ) VALUES (?, ?, ?, NULL, ?, ?, NULL, 'local', ?)`,
    replicaId,
    media.assetId,
    localDeviceId,
    result.uri,
    media.sizeBytes,
    now,
  );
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
  return result.uri;
}
