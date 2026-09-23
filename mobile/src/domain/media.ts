export type MediaKind = 'image' | 'video' | 'gif' | 'other';

export interface MediaMetadata extends Record<string, unknown> {
  width?: number;
  height?: number;
  pixelWidth?: number;
  pixelHeight?: number;
  previewUri?: string | null;
  source?: string;
  sourceId?: string;
  extension?: string;
  modifiedAt?: number | null;
}

export interface StorageSource {
  sourceId: string;
  name: string;
  directoryUri: string;
  enabled: boolean;
  createdAt: string;
  lastScannedAt: string | null;
}

export interface GalleryMedia {
  assetId: string;
  kind: MediaKind;
  displayName: string;
  uri: string;
  previewUri: string | null;
  sizeBytes: number | null;
  availability: 'local' | 'remote' | 'missing' | 'pending';
  replicaDeviceId: string;
  sourceName: string | null;
  metadata: MediaMetadata;
  updatedAt: string;
}

export interface ScanProgress {
  scannedEntries: number;
  mediaFound: number;
  currentName: string;
}

export interface ScanResult {
  mediaFound: number;
  errors: number;
  scannedEntries: number;
}
