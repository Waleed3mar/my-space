export const SYNC_PROTOCOL_VERSION = 1 as const;

export type DeviceCapability =
  | 'local_media'
  | 'removable_storage'
  | 'android_share'
  | 'file_transfer'
  | 'remote_jobs'
  | 'touch_ui'
  | 'background_sync';

export type DeviceKind = 'desktop' | 'tablet' | 'phone' | 'unknown';
export type SyncTransport = 'wifi' | 'usb';

export interface DeviceDescriptor {
  deviceId: string;
  name: string;
  deviceType: DeviceKind;
  platform: 'android' | 'windows';
  capabilities: DeviceCapability[] | string[];
  protocolVersion: number;
}

export interface MediaAsset {
  assetId: string;
  kind: 'image' | 'video' | 'gif' | 'other';
  displayName: string | null;
  metadata: Record<string, unknown>;
  revision: number;
  updatedAt: string;
  deletedAt: string | null;
}

export interface MediaReplica {
  replicaId: string;
  assetId: string;
  deviceId: string;
  uri: string;
  sizeBytes: number | null;
  fingerprint: string | null;
  availability: 'local' | 'remote' | 'missing' | 'pending';
  updatedAt: string;
}

export interface SyncChange {
  changeId: string;
  entityType: string;
  entityId: string;
  operation: 'upsert' | 'delete' | 'link' | 'unlink';
  payload: Record<string, unknown>;
  baseRevision: number | null;
  createdAt: string;
}

export interface PairingResult {
  protocolVersion: number;
  authToken: string;
  localDevice: DeviceDescriptor;
  pairedDeviceId: string;
}

export interface SyncOverview {
  peerCount: number;
  pendingChangeCount: number;
  blockedChangeCount: number;
}

export interface SyncPeer {
  deviceId: string;
  name: string;
  endpoint: string;
  wifiEndpoint: string | null;
  transport: SyncTransport;
  deviceType: DeviceKind;
  platform: 'android' | 'windows';
  capabilities: string[];
  protocolVersion: number;
  lastSeenAt: string | null;
}

export interface RemoteSyncChange extends SyncChange {
  sequence: number;
  originDeviceId: string;
  applyStatus: string;
  revision: number | null;
}

export interface DesktopLibraryItem extends MediaAsset {
  replica: Omit<MediaReplica, 'uri'>;
}

export interface DesktopLibraryManifest {
  items: DesktopLibraryItem[];
  device: DeviceDescriptor;
  nextAfterId?: number | null;
}
