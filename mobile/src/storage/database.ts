import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';

import type { SyncChange } from '../domain/sync';

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;
let databaseOperationQueue: Promise<void> = Promise.resolve();

export function getDatabase() {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync('my-space-mobile.db');
  }
  return databasePromise;
}

/**
 * Expo SQLite on Android can race prepared-statement lifetime when multiple async
 * operations share one NativeDatabase handle. Keep all work on our shared handle
 * strictly ordered, while still allowing callers to perform multi-statement
 * transactions inside one queued operation.
 */
export function withDatabase<T>(operation: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  const run = databaseOperationQueue.then(async () => operation(await getDatabase()));
  databaseOperationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function initializeDatabase() {
  return withDatabase(async (db) => {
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
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(asset_id, device_id, uri),
      FOREIGN KEY(asset_id) REFERENCES media_assets(asset_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tags (
      tag_id TEXT PRIMARY KEY,
      name TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      favorite INTEGER NOT NULL DEFAULT 0,
      parent_tag_id TEXT,
      avatar_asset_id TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS albums (
      album_id TEXT PRIMARY KEY,
      name TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS characters (
      character_id TEXT PRIMARY KEY,
      name TEXT,
      alias TEXT,
      bio TEXT,
      age INTEGER,
      nationality TEXT,
      gender TEXT,
      race TEXT,
      rating INTEGER NOT NULL DEFAULT 0,
      tags_json TEXT NOT NULL DEFAULT '[]',
      custom_fields_json TEXT NOT NULL DEFAULT '{}',
      favorite INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      avatar_asset_id TEXT,
      banner_asset_id TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS studios (
      studio_id TEXT PRIMARY KEY,
      name TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      favorite INTEGER NOT NULL DEFAULT 0,
      parent_studio_id TEXT,
      image_asset_id TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS media_tags (
      relation_id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS media_albums (
      relation_id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      album_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS media_studios (
      relation_id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL UNIQUE,
      studio_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS character_media (
      relation_id TEXT PRIMARY KEY,
      character_id TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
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

    CREATE TABLE IF NOT EXISTS sync_peer_outcomes (
      change_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      server_revision INTEGER,
      updated_at TEXT NOT NULL,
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
    CREATE INDEX IF NOT EXISTS idx_sync_peer_outcomes_device
      ON sync_peer_outcomes(device_id, status);
    CREATE INDEX IF NOT EXISTS idx_media_replicas_asset
      ON media_replicas(asset_id, availability);
    CREATE INDEX IF NOT EXISTS idx_media_tags_asset
      ON media_tags(asset_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_media_tags_tag
      ON media_tags(tag_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_media_albums_asset
      ON media_albums(asset_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_media_studios_studio
      ON media_studios(studio_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_character_media_character
      ON character_media(character_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_character_media_asset
      ON character_media(asset_id, deleted_at);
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
    if (!replicaColumns.some((column) => column.name === 'revision')) {
      await db.execAsync('ALTER TABLE media_replicas ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;');
    }
    await db.execAsync('CREATE INDEX IF NOT EXISTS idx_media_replicas_source ON media_replicas(source_id, availability);');
    return db;
  });
}

export async function getMeta(key: string) {
  return withDatabase(async (db) => {
    const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', key);
    return row?.value ?? null;
  });
}

export async function setMeta(key: string, value: string) {
  return withDatabase(async (db) => {
    await db.runAsync(
      `INSERT INTO app_meta(key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  });
}

export async function queueSyncChangeInDatabase(
  db: SQLite.SQLiteDatabase,
  change: Omit<SyncChange, 'changeId' | 'createdAt'>,
) {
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

export async function queueSyncChange(change: Omit<SyncChange, 'changeId' | 'createdAt'>) {
  return withDatabase((db) => queueSyncChangeInDatabase(db, change));
}

export async function getPendingChangeCount() {
  return withDatabase(async (db) => {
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
         AND NOT EXISTS (
           SELECT 1 FROM sync_peer_outcomes
           WHERE change_id = sync_changes.change_id AND device_id = sync_peers.device_id
         )
       )`,
    );
    return Number(row?.count ?? 0);
  });
}

export async function getBlockedChangeCount() {
  return withDatabase(async (db) => {
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(DISTINCT outcomes.change_id) AS count
       FROM sync_peer_outcomes AS outcomes
       JOIN sync_peers AS peers ON peers.device_id = outcomes.device_id
       WHERE outcomes.status IN ('conflict', 'rejected')`,
    );
    return Number(row?.count ?? 0);
  });
}

export type BlockedSyncChange = {
  changeId: string;
  deviceId: string;
  peerName: string;
  entityType: string;
  entityId: string;
  operation: SyncChange['operation'];
  status: 'conflict' | 'rejected';
  reason: string | null;
  serverRevision: number | null;
  createdAt: string;
  updatedAt: string;
};

export async function listBlockedSyncChanges(limit = 100): Promise<BlockedSyncChange[]> {
  return withDatabase((db) => db.getAllAsync<BlockedSyncChange>(
    `SELECT
       changes.change_id AS changeId,
       outcomes.device_id AS deviceId,
       peers.name AS peerName,
       changes.entity_type AS entityType,
       changes.entity_id AS entityId,
       changes.operation AS operation,
       outcomes.status AS status,
       outcomes.reason AS reason,
       outcomes.server_revision AS serverRevision,
       changes.created_at AS createdAt,
       outcomes.updated_at AS updatedAt
     FROM sync_peer_outcomes AS outcomes
     JOIN sync_changes AS changes ON changes.change_id = outcomes.change_id
     JOIN sync_peers AS peers ON peers.device_id = outcomes.device_id
     WHERE outcomes.status IN ('conflict', 'rejected')
     ORDER BY outcomes.updated_at DESC
     LIMIT ?`,
    limit,
  ));
}

export async function rebaseBlockedChangeForPeer(changeId: string, deviceId: string) {
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      const outcome = await db.getFirstAsync<{ server_revision: number | null }>(
        'SELECT server_revision FROM sync_peer_outcomes WHERE change_id = ? AND device_id = ?',
        changeId,
        deviceId,
      );
      if (!outcome || outcome.server_revision == null) {
        throw new Error('This conflict has no desktop revision to rebase onto.');
      }
      await db.runAsync(
        'UPDATE sync_changes SET base_revision = ?, pushed_at = NULL WHERE change_id = ?',
        outcome.server_revision,
        changeId,
      );
      await db.runAsync(
        'DELETE FROM sync_peer_outcomes WHERE change_id = ? AND device_id = ?',
        changeId,
        deviceId,
      );
    });
  });
}

export async function getPendingChanges(limit = 200) {
  return withDatabase(async (db) => {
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
  });
}

export async function markChangesPushed(changeIds: string[]) {
  if (!changeIds.length) return;
  const pushedAt = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      for (const changeId of changeIds) {
        await db.runAsync('UPDATE sync_changes SET pushed_at = ? WHERE change_id = ?', pushedAt, changeId);
      }
    });
  });
}

export async function getPendingChangesForPeer(deviceId: string, limit = 500) {
  return withDatabase(async (db) => {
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
     AND NOT EXISTS (
       SELECT 1 FROM sync_peer_outcomes
       WHERE change_id = sync_changes.change_id AND device_id = ?
     )
     ORDER BY sequence ASC
     LIMIT ?`,
    deviceId,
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
  });
}

export async function markChangesPushedForPeer(deviceId: string, changeIds: string[]) {
  if (!changeIds.length) return;
  const pushedAt = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      for (const changeId of changeIds) {
        await db.runAsync(
        `INSERT INTO sync_peer_pushes(change_id, device_id, pushed_at) VALUES (?, ?, ?)
         ON CONFLICT(change_id, device_id) DO NOTHING`,
        changeId,
        deviceId,
        pushedAt,
      );
        await db.runAsync(
        'DELETE FROM sync_peer_outcomes WHERE change_id = ? AND device_id = ?',
        changeId,
        deviceId,
      );
        await db.runAsync(
        'DELETE FROM sync_peer_outcomes WHERE device_id = ? AND change_id IN (' +
          'SELECT previous.change_id FROM sync_changes AS previous ' +
          'JOIN sync_changes AS current ON current.change_id = ? ' +
          'WHERE previous.entity_type = current.entity_type ' +
          'AND previous.entity_id = current.entity_id ' +
          'AND previous.sequence <= current.sequence' +
        ')',
        deviceId,
        changeId,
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
  });
}

export type SyncPeerOutcome = {
  changeId: string;
  status: 'conflict' | 'rejected';
  reason?: string | null;
  revision?: number | null;
};

export async function recordChangeOutcomesForPeer(deviceId: string, outcomes: SyncPeerOutcome[]) {
  if (!outcomes.length) return;
  const updatedAt = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      for (const outcome of outcomes) {
        await db.runAsync(
        `INSERT INTO sync_peer_outcomes(
           change_id, device_id, status, reason, server_revision, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(change_id, device_id) DO UPDATE SET
           status = excluded.status,
           reason = excluded.reason,
           server_revision = excluded.server_revision,
           updated_at = excluded.updated_at`,
        outcome.changeId,
        deviceId,
        outcome.status,
        outcome.reason ?? null,
        typeof outcome.revision === 'number' ? outcome.revision : null,
        updatedAt,
        );
      }
    });
  });
}
