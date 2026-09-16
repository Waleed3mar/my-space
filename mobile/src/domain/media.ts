export type MediaKind = 'image' | 'video' | 'gif' | 'other';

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
  metadata: Record<string, unknown>;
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
