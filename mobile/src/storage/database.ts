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
      uri TEXT NOT NULL,
      size_bytes INTEGER,
      fingerprint TEXT,
      availability TEXT NOT NULL DEFAULT 'local',
      updated_at TEXT NOT NULL,
      UNIQUE(asset_id, device_id, uri),
      FOREIGN KEY(asset_id) REFERENCES media_assets(asset_id) ON DELETE CASCADE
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
  const row = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) AS count FROM sync_changes WHERE pushed_at IS NULL',
  );
  return Number(row?.count ?? 0);
}
