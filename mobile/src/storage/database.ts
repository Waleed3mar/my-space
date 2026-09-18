import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';

import type { SyncChange } from '../domain/sync';

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDatabase() {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync('my-space-mobile.db');
  }
  return databasePromise;
}

export async function initializeDatabase() {
  const db = await getDatabase();
  await db.execAsync(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_device (
      device_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      device_type TEXT NOT NULL,
      platform TEXT NOT NULL,
      capabilities_json TEXT NOT NULL,
      protocol_version INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_peers (
      device_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      wifi_endpoint TEXT,
      transport TEXT NOT NULL DEFAULT 'wifi',
      device_type TEXT NOT NULL,
      platform TEXT NOT NULL,
      capabilities_json TEXT NOT NULL,
      protocol_version INTEGER NOT NULL,
      paired_at TEXT NOT NULL,
      last_seen_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_entity_ids (
      entity_type TEXT NOT NULL,
      local_id TEXT NOT NULL,
      sync_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, local_id)
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      asset_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      display_name TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS media_replicas (
      replica_id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      source_id TEXT,
      uri TEXT NOT NULL,
      size_bytes INTEGER,
      fingerprint TEXT,
      availability TEXT NOT NULL DEFAULT 'local',
      updated_at TEXT NOT NULL,
      UNIQUE(asset_id, device_id, uri),
      FOREIGN KEY(asset_id) REFERENCES media_assets(asset_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS storage_sources (
      source_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      directory_uri TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_scanned_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_remote_entities (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      revision INTEGER,
      deleted_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );

    CREATE TABLE IF NOT EXISTS sync_changes (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      change_id TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      base_revision INTEGER,
      created_at TEXT NOT NULL,
      pushed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_peer_pushes (
      change_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      pushed_at TEXT NOT NULL,
      PRIMARY KEY (change_id, device_id)
    );

    CREATE TABLE IF NOT EXISTS transfer_jobs (
      job_id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      source_device_id TEXT NOT NULL,
      target_device_id TEXT NOT NULL,
      state TEXT NOT NULL,
      bytes_total INTEGER,
      bytes_done INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sync_changes_pending
      ON sync_changes(pushed_at, sequence);
    CREATE INDEX IF NOT EXISTS idx_media_replicas_asset
      ON media_replicas(asset_id, availability);
  `);

  const peerColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(sync_peers)');
  const peerColumnNames = new Set(peerColumns.map((column) => column.name));
  if (!peerColumnNames.has('wifi_endpoint')) {
    await db.execAsync('ALTER TABLE sync_peers ADD COLUMN wifi_endpoint TEXT;');
  }
  if (!peerColumnNames.has('transport')) {
    await db.execAsync("ALTER TABLE sync_peers ADD COLUMN transport TEXT NOT NULL DEFAULT 'wifi';");
  }
  await db.execAsync("UPDATE sync_peers SET wifi_endpoint = endpoint WHERE wifi_endpoint IS NULL AND transport = 'wifi';");

  const replicaColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(media_replicas)');
  if (!replicaColumns.some((column) => column.name === 'source_id')) {
    await db.execAsync('ALTER TABLE media_replicas ADD COLUMN source_id TEXT;');
  }
  await db.execAsync('CREATE INDEX IF NOT EXISTS idx_media_replicas_source ON media_replicas(source_id, availability);');
  return db;
}

export async function getMeta(key: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', key);
  return row?.value ?? null;
}

export async function setMeta(key: string, value: string) {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO app_meta(key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}

export async function queueSyncChange(change: Omit<SyncChange, 'changeId' | 'createdAt'>) {
  const db = await getDatabase();
  const record: SyncChange = {
    ...change,
    changeId: Crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  await db.runAsync(
    `INSERT INTO sync_changes
      (change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    record.changeId,
    record.entityType,
    record.entityId,
    record.operation,
    JSON.stringify(record.payload),
    record.baseRevision,
    record.createdAt,
  );
  return record;
}

export async function getPendingChangeCount() {
  const db = await getDatabase();
  const peerRow = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sync_peers');
  if (!Number(peerRow?.count ?? 0)) {
    const row = await db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM sync_changes WHERE pushed_at IS NULL',
    );
    return Number(row?.count ?? 0);
  }
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM sync_changes
     WHERE EXISTS (
       SELECT 1 FROM sync_peers
       WHERE NOT EXISTS (
         SELECT 1 FROM sync_peer_pushes
         WHERE change_id = sync_changes.change_id AND device_id = sync_peers.device_id
       )
     )`,
  );
  return Number(row?.count ?? 0);
}

export async function getPendingChanges(limit = 200) {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    change_id: string;
    entity_type: string;
    entity_id: string;
    operation: SyncChange['operation'];
    payload_json: string;
    base_revision: number | null;
    created_at: string;
  }>(
    `SELECT change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at
     FROM sync_changes
     WHERE pushed_at IS NULL
     ORDER BY sequence ASC
     LIMIT ?`,
    limit,
  );
  return rows.map<SyncChange>((row) => ({
    changeId: row.change_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    operation: row.operation,
    payload: JSON.parse(row.payload_json || '{}') as Record<string, unknown>,
    baseRevision: row.base_revision,
    createdAt: row.created_at,
  }));
}

export async function markChangesPushed(changeIds: string[]) {
  if (!changeIds.length) return;
  const db = await getDatabase();
  const pushedAt = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    for (const changeId of changeIds) {
      await db.runAsync('UPDATE sync_changes SET pushed_at = ? WHERE change_id = ?', pushedAt, changeId);
    }
  });
}

export async function getPendingChangesForPeer(deviceId: string, limit = 500) {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    change_id: string;
    entity_type: string;
    entity_id: string;
    operation: SyncChange['operation'];
    payload_json: string;
    base_revision: number | null;
    created_at: string;
  }>(
    `SELECT change_id, entity_type, entity_id, operation, payload_json, base_revision, created_at
     FROM sync_changes
     WHERE NOT EXISTS (
       SELECT 1 FROM sync_peer_pushes
       WHERE change_id = sync_changes.change_id AND device_id = ?
     )
     ORDER BY sequence ASC
     LIMIT ?`,
    deviceId,
    limit,
  );
  return rows.map<SyncChange>((row) => ({
    changeId: row.change_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    operation: row.operation,
    payload: JSON.parse(row.payload_json || '{}') as Record<string, unknown>,
    baseRevision: row.base_revision,
    createdAt: row.created_at,
  }));
}

export async function markChangesPushedForPeer(deviceId: string, changeIds: string[]) {
  if (!changeIds.length) return;
  const db = await getDatabase();
  const pushedAt = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    for (const changeId of changeIds) {
      await db.runAsync(
        `INSERT INTO sync_peer_pushes(change_id, device_id, pushed_at) VALUES (?, ?, ?)
         ON CONFLICT(change_id, device_id) DO NOTHING`,
        changeId,
        deviceId,
        pushedAt,
      );
    }
    await db.runAsync(
      `UPDATE sync_changes SET pushed_at = ?
       WHERE pushed_at IS NULL
       AND EXISTS (SELECT 1 FROM sync_peers)
       AND NOT EXISTS (
         SELECT 1 FROM sync_peers
         WHERE NOT EXISTS (
           SELECT 1 FROM sync_peer_pushes
           WHERE change_id = sync_changes.change_id AND device_id = sync_peers.device_id
         )
       )`,
      pushedAt,
    );
  });
}
