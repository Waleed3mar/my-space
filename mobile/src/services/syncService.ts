import * as SecureStore from 'expo-secure-store';

import type { DeviceDescriptor, PairingResult, SyncOverview } from '../domain/sync';
import { getDatabase, getPendingChangeCount } from '../storage/database';
import { ensureLocalDevice } from './deviceService';

const PEER_TOKEN_PREFIX = 'myspace.peer-token.';

function normalizeEndpoint(endpoint: string) {
  return endpoint.trim().replace(/\/+$/, '');
}

export async function pairWithDesktop(endpoint: string, pairingCode: string): Promise<PairingResult> {
  const localDevice = await ensureLocalDevice();
  const normalizedEndpoint = normalizeEndpoint(endpoint);
  const response = await fetch(`${normalizedEndpoint}/api/sync/pair`, {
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
      (device_id, name, endpoint, device_type, platform, capabilities_json, protocol_version, paired_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(device_id) DO UPDATE SET
       name = excluded.name,
       endpoint = excluded.endpoint,
       device_type = excluded.device_type,
       platform = excluded.platform,
       capabilities_json = excluded.capabilities_json,
       protocol_version = excluded.protocol_version,
       last_seen_at = excluded.last_seen_at`,
    result.localDevice.deviceId,
    result.localDevice.name,
    normalizedEndpoint,
    result.localDevice.deviceType,
    result.localDevice.platform,
    JSON.stringify(result.localDevice.capabilities),
    result.localDevice.protocolVersion,
    now,
    now,
  );

  return result;
}

export async function helloPeer(peer: { deviceId: string; endpoint: string }) {
  const authToken = await SecureStore.getItemAsync(`${PEER_TOKEN_PREFIX}${peer.deviceId}`);
  if (!authToken) throw new Error('Peer token is missing. Pair this device again.');
  const localDevice = await ensureLocalDevice();
  const response = await fetch(`${normalizeEndpoint(peer.endpoint)}/api/sync/hello`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-MySpace-Peer-Id': localDevice.deviceId,
      'X-MySpace-Peer-Token': authToken,
    },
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
