import { AppState, NativeEventEmitter, NativeModules, Platform } from 'react-native';

import type { DeviceDescriptor, DevicePresenceState, NearbyDevice } from '../domain/sync';
import {
  getBlockedChangeCount,
  getMeta,
  getPendingChangeCount,
  withDatabase,
} from '../storage/database';

type NativeLanPresenceModule = {
  start: (payload: string) => Promise<boolean>;
  update: (payload: string) => void;
  stop: () => void;
  addListener: (eventName: string) => void;
  removeListeners: (count: number) => void;
};

type NativePresenceEvent = {
  payload?: string;
  address?: string;
};

const nativePresence = NativeModules.MySpaceLanPresence as NativeLanPresenceModule | undefined;
const emitter = nativePresence ? new NativeEventEmitter(nativePresence as never) : null;
const nearby = new Map<string, NearbyDevice>();
const listeners = new Set<(devices: NearbyDevice[]) => void>();
const PEER_TTL_MS = 16_000;
let subscription: { remove: () => void } | null = null;
let localDeviceId = '';
let currentDevice: DeviceDescriptor | null = null;
let currentState: DevicePresenceState | null = null;

function normalizePresenceState(value: unknown): DevicePresenceState {
  const state = value && typeof value === 'object' ? value as Partial<DevicePresenceState> : {};
  const media: Partial<DevicePresenceState['media']> = state.media && typeof state.media === 'object' ? state.media : {};
  return {
    appState: state.appState === 'active' || state.appState === 'background' ? state.appState : 'unknown',
    desktopSynced: Boolean(state.desktopSynced),
    syncState: ['idle', 'syncing', 'offline', 'pending_approval'].includes(String(state.syncState))
      ? state.syncState as DevicePresenceState['syncState']
      : 'unknown',
    pairedDesktopCount: Number(state.pairedDesktopCount || 0),
    pendingChanges: Number(state.pendingChanges || 0),
    blockedChanges: Number(state.blockedChanges || 0),
    lastSyncAt: typeof state.lastSyncAt === 'string' ? state.lastSyncAt : null,
    media: {
      local: Number(media.local || 0),
      remote: Number(media.remote || 0),
      missing: Number(media.missing || 0),
      transfers: Number(media.transfers || 0),
    },
  };
}

function visibleNearbyDevices() {
  const now = Date.now();
  for (const [deviceId, peer] of nearby) {
    if (now - Date.parse(peer.lastSeenAt) > PEER_TTL_MS) nearby.delete(deviceId);
  }
  return [...nearby.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

function emitNearby() {
  const devices = visibleNearbyDevices();
  for (const listener of listeners) listener(devices);
}

function encodePayload(device: DeviceDescriptor, state: DevicePresenceState) {
  return JSON.stringify({
    service: 'my-space-presence',
    protocolVersion: 1,
    device,
    state,
    sentAt: new Date().toISOString(),
  });
}

function ensureSubscription() {
  if (!emitter || subscription) return;
  subscription = emitter.addListener('MySpaceLanPresencePeer', (event: NativePresenceEvent) => {
    if (!event?.payload) return;
    try {
      const decoded = JSON.parse(event.payload) as {
        service?: string;
        device?: DeviceDescriptor;
        state?: DevicePresenceState;
      };
      if (decoded.service !== 'my-space-presence' || !decoded.device?.deviceId) return;
      if (decoded.device.deviceId === localDeviceId) return;
      nearby.set(decoded.device.deviceId, {
        device: decoded.device,
        state: normalizePresenceState(decoded.state),
        address: event.address || null,
        transport: 'lan',
        lastSeenAt: new Date().toISOString(),
      });
      emitNearby();
    } catch {
      // Ignore malformed LAN datagrams from unrelated services.
    }
  });
}

export async function buildLocalPresenceState(options?: {
  desktopSynced?: boolean;
  syncState?: DevicePresenceState['syncState'];
}): Promise<DevicePresenceState> {
  const [pendingChanges, blockedChanges, counts, lastSyncRaw] = await Promise.all([
    getPendingChangeCount(),
    getBlockedChangeCount(),
    withDatabase(async (db) => {
      const local = await db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(DISTINCT asset_id) AS count FROM media_replicas WHERE availability = 'local'",
      );
      const remote = await db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(DISTINCT asset_id) AS count FROM media_replicas WHERE availability = 'remote'",
      );
      const missing = await db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(DISTINCT asset_id) AS count FROM media_replicas WHERE availability = 'missing'",
      );
      const transfers = await db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(*) AS count FROM transfer_jobs WHERE state IN ('queued', 'running')",
      );
      const peers = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sync_peers');
      return {
        local: Number(local?.count || 0),
        remote: Number(remote?.count || 0),
        missing: Number(missing?.count || 0),
        transfers: Number(transfers?.count || 0),
        pairedDesktopCount: Number(peers?.count || 0),
      };
    }),
    getMeta('sync.last-successful-receipt'),
  ]);

  let lastSyncAt: string | null = null;
  if (lastSyncRaw) {
    try {
      const parsed = JSON.parse(lastSyncRaw) as { completedAt?: string };
      lastSyncAt = parsed.completedAt || null;
    } catch {
      lastSyncAt = null;
    }
  }

  const desktopSynced = Boolean(options?.desktopSynced);
  return {
    appState: AppState.currentState === 'active' ? 'active' : 'background',
    desktopSynced,
    syncState: options?.syncState || (desktopSynced ? 'idle' : counts.pairedDesktopCount ? 'offline' : 'unknown'),
    pairedDesktopCount: counts.pairedDesktopCount,
    pendingChanges,
    blockedChanges,
    lastSyncAt,
    media: {
      local: counts.local,
      remote: counts.remote,
      missing: counts.missing,
      transfers: counts.transfers,
    },
  };
}

export async function startLanPresence(device: DeviceDescriptor, state: DevicePresenceState) {
  currentDevice = device;
  currentState = state;
  localDeviceId = device.deviceId;
  if (Platform.OS !== 'android' || !nativePresence) return false;
  ensureSubscription();
  return nativePresence.start(encodePayload(device, state));
}

export function updateLanPresence(state: DevicePresenceState) {
  currentState = state;
  if (!currentDevice || Platform.OS !== 'android' || !nativePresence) return;
  nativePresence.update(encodePayload(currentDevice, state));
}

export function stopLanPresence() {
  if (nativePresence) nativePresence.stop();
  subscription?.remove();
  subscription = null;
  nearby.clear();
  emitNearby();
}

export function getNearbyDevices() {
  return visibleNearbyDevices();
}

export function subscribeNearbyDevices(listener: (devices: NearbyDevice[]) => void) {
  listeners.add(listener);
  listener(visibleNearbyDevices());
  return () => {
    listeners.delete(listener);
  };
}

export function refreshLanPresenceBroadcast() {
  if (currentDevice && currentState && nativePresence) {
    nativePresence.update(encodePayload(currentDevice, currentState));
  }
}
