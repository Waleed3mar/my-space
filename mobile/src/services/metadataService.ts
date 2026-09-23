import * as Crypto from 'expo-crypto';

import { queueSyncChangeInDatabase, withDatabase } from '../storage/database';

export type MetadataEntityKind = 'tag' | 'album' | 'character' | 'studio';

export type MetadataListItem = {
  id: string;
  kind: MetadataEntityKind;
  name: string;
  revision: number;
  updatedAt: string;
  description: string;
  mediaCount: number;
  active: boolean;
  favorite: boolean;
};

type TagRow = {
  tag_id: string;
  name: string | null;
  is_active: number;
  aliases_json: string;
  description: string;
  favorite: number;
  parent_tag_id: string | null;
  avatar_asset_id: string | null;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
};

type AlbumRow = {
  album_id: string;
  name: string | null;
  is_active: number;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
};

type CharacterRow = {
  character_id: string;
  name: string | null;
  alias: string | null;
  bio: string | null;
  age: number | null;
  nationality: string | null;
  gender: string | null;
  race: string | null;
  rating: number;
  tags_json: string;
  custom_fields_json: string;
  favorite: number;
  hidden: number;
  archived: number;
  avatar_asset_id: string | null;
  banner_asset_id: string | null;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
};

type StudioRow = {
  studio_id: string;
  name: string | null;
  is_active: number;
  aliases_json: string;
  description: string;
  url: string;
  favorite: number;
  parent_studio_id: string | null;
  image_asset_id: string | null;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
};

function parseStringArray(raw: string | null | undefined) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parseObject(raw: string | null | undefined) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function normalizeName(kind: MetadataEntityKind, value: string) {
  const name = value.trim();
  if (!name) throw new Error('Name is required.');
  if (kind === 'character' && name.length > 200) throw new Error('Character names must be 200 characters or less.');
  if (kind === 'tag' && ['FAV', 'HIDDEN'].includes(name.toUpperCase())) {
    throw new Error('FAV and HIDDEN are reserved media states.');
  }
  return name;
}

function tagPayload(row: TagRow, name: string, revision: number, updatedAt: string) {
  return {
    name,
    isActive: row.is_active !== 0,
    aliases: parseStringArray(row.aliases_json),
    description: row.description || '',
    favorite: row.favorite !== 0,
    parentTagId: row.parent_tag_id,
    avatarAssetId: row.avatar_asset_id,
    revision,
    updatedAt,
    deletedAt: null,
  };
}

function albumPayload(row: AlbumRow, name: string, revision: number, updatedAt: string) {
  return {
    name,
    isActive: row.is_active !== 0,
    revision,
    updatedAt,
    deletedAt: null,
  };
}

function characterPayload(row: CharacterRow, name: string, revision: number, updatedAt: string) {
  return {
    name,
    alias: row.alias,
    bio: row.bio,
    age: row.age,
    nationality: row.nationality,
    gender: row.gender,
    race: row.race,
    rating: Number(row.rating || 0),
    tags: parseStringArray(row.tags_json),
    customFields: parseObject(row.custom_fields_json),
    favorite: row.favorite !== 0,
    hidden: row.hidden !== 0,
    archived: row.archived !== 0,
    avatarAssetId: row.avatar_asset_id,
    bannerAssetId: row.banner_asset_id,
    revision,
    updatedAt,
    deletedAt: null,
  };
}

function studioPayload(row: StudioRow, name: string, revision: number, updatedAt: string) {
  return {
    name,
    isActive: row.is_active !== 0,
    aliases: parseStringArray(row.aliases_json),
    description: row.description || '',
    url: row.url || '',
    favorite: row.favorite !== 0,
    parentStudioId: row.parent_studio_id,
    imageAssetId: row.image_asset_id,
    revision,
    updatedAt,
    deletedAt: null,
  };
}

async function ensureUniqueName(
  kind: MetadataEntityKind,
  name: string,
  excludingId?: string,
) {
  return withDatabase(async (db) => {
    const table = kind === 'tag' ? 'tags' : kind === 'album' ? 'albums' : kind === 'studio' ? 'studios' : 'characters';
    const idColumn = kind === 'tag' ? 'tag_id' : kind === 'album' ? 'album_id' : kind === 'studio' ? 'studio_id' : 'character_id';
    const row = excludingId
      ? await db.getFirstAsync<{ id: string }>(
          'SELECT ' + idColumn + ' AS id FROM ' + table + ' WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND ' + idColumn + ' <> ? LIMIT 1',
          name,
          excludingId,
        )
      : await db.getFirstAsync<{ id: string }>(
          'SELECT ' + idColumn + ' AS id FROM ' + table + ' WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL LIMIT 1',
          name,
        );
    if (row) throw new Error('Another ' + kind + ' already uses this name.');
  });
}

export async function listMetadataEntities(kind: MetadataEntityKind): Promise<MetadataListItem[]> {
  return withDatabase(async (db) => {
    if (kind === 'tag') {
      const rows = await db.getAllAsync<TagRow & { media_count: number }>(
        `SELECT tags.*,
          (SELECT COUNT(*) FROM media_tags
           WHERE media_tags.tag_id = tags.tag_id AND media_tags.deleted_at IS NULL) AS media_count
         FROM tags WHERE tags.deleted_at IS NULL
         ORDER BY tags.name COLLATE NOCASE, tags.tag_id`,
      );
      return rows.map((row) => ({
        id: row.tag_id,
        kind,
        name: row.name || 'Untitled tag',
        revision: Number(row.revision || 0),
        updatedAt: row.updated_at,
        description: row.description || '',
        mediaCount: Number(row.media_count || 0),
        active: row.is_active !== 0,
        favorite: row.favorite !== 0,
      }));
    }
    if (kind === 'album') {
      const rows = await db.getAllAsync<AlbumRow & { media_count: number }>(
        `SELECT albums.*,
          (SELECT COUNT(*) FROM media_albums
           WHERE media_albums.album_id = albums.album_id AND media_albums.deleted_at IS NULL) AS media_count
         FROM albums WHERE albums.deleted_at IS NULL
         ORDER BY albums.name COLLATE NOCASE, albums.album_id`,
      );
      return rows.map((row) => ({
        id: row.album_id,
        kind,
        name: row.name || 'Untitled album',
        revision: Number(row.revision || 0),
        updatedAt: row.updated_at,
        description: '',
        mediaCount: Number(row.media_count || 0),
        active: row.is_active !== 0,
        favorite: false,
      }));
    }
    if (kind === 'studio') {
      const rows = await db.getAllAsync<StudioRow & { media_count: number }>(
        `SELECT studios.*,
          (SELECT COUNT(*) FROM media_assets
           WHERE media_assets.deleted_at IS NULL
             AND (
               json_extract(media_assets.metadata_json, '$.studioId') = studios.studio_id
               OR json_extract(media_assets.metadata_json, '$.studio_id') = studios.studio_id
               OR json_extract(media_assets.metadata_json, '$.studio') = studios.name
               OR json_extract(media_assets.metadata_json, '$.studioName') = studios.name
             )) AS media_count
         FROM studios WHERE studios.deleted_at IS NULL
         ORDER BY studios.name COLLATE NOCASE, studios.studio_id`,
      );
      return rows.map((row) => ({
        id: row.studio_id,
        kind,
        name: row.name || 'Untitled studio',
        revision: Number(row.revision || 0),
        updatedAt: row.updated_at,
        description: row.description || '',
        mediaCount: Number(row.media_count || 0),
        active: row.is_active !== 0,
        favorite: row.favorite !== 0,
      }));
    }
    const rows = await db.getAllAsync<CharacterRow & { media_count: number }>(
      `SELECT characters.*,
        (SELECT COUNT(*) FROM character_media
         WHERE character_media.character_id = characters.character_id AND character_media.deleted_at IS NULL) AS media_count
       FROM characters WHERE characters.deleted_at IS NULL
       ORDER BY characters.name COLLATE NOCASE, characters.character_id`,
    );
    return rows.map((row) => ({
      id: row.character_id,
      kind,
      name: row.name || 'Untitled character',
      revision: Number(row.revision || 0),
      updatedAt: row.updated_at,
      description: row.bio || '',
      mediaCount: Number(row.media_count || 0),
      active: row.archived === 0,
      favorite: row.favorite !== 0,
    }));
  });
}

export async function listMetadataEntityMediaAssetIds(
  kind: MetadataEntityKind,
  id: string,
  name?: string,
): Promise<string[]> {
  return withDatabase(async (db) => {
    if (kind === 'tag') {
      const rows = await db.getAllAsync<{ asset_id: string }>(
        'SELECT asset_id FROM media_tags WHERE tag_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
        id,
      );
      return rows.map((row) => row.asset_id);
    }
    if (kind === 'album') {
      const rows = await db.getAllAsync<{ asset_id: string }>(
        'SELECT asset_id FROM media_albums WHERE album_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
        id,
      );
      return rows.map((row) => row.asset_id);
    }
    if (kind === 'character') {
      const rows = await db.getAllAsync<{ asset_id: string }>(
        'SELECT asset_id FROM character_media WHERE character_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
        id,
      );
      return rows.map((row) => row.asset_id);
    }
    const rows = await db.getAllAsync<{ asset_id: string }>(
      `SELECT asset_id FROM media_assets
       WHERE deleted_at IS NULL AND (
         json_extract(metadata_json, '$.studioId') = ?
         OR json_extract(metadata_json, '$.studio_id') = ?
         OR json_extract(metadata_json, '$.studio') = ?
         OR json_extract(metadata_json, '$.studioName') = ?
       )
       ORDER BY updated_at DESC`,
      id,
      id,
      name || '',
      name || '',
    );
    return rows.map((row) => row.asset_id);
  });
}

export async function createMetadataEntity(kind: MetadataEntityKind, rawName: string) {
  const name = normalizeName(kind, rawName);
  await ensureUniqueName(kind, name);
  const id = Crypto.randomUUID();
  const now = new Date().toISOString();
  const revision = 1;

  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      if (kind === 'tag') {
        await db.runAsync(
        'INSERT INTO tags(tag_id, name, revision, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL)',
        id,
        name,
        revision,
        now,
      );
        const row = await db.getFirstAsync<TagRow>('SELECT * FROM tags WHERE tag_id = ?', id);
        if (!row) throw new Error('Could not create the local tag.');
        await queueSyncChangeInDatabase(db, {
        entityType: 'tag',
        entityId: id,
        operation: 'upsert',
        payload: tagPayload(row, name, revision, now),
        baseRevision: 0,
      });
        return;
      }
      if (kind === 'album') {
        await db.runAsync(
        'INSERT INTO albums(album_id, name, revision, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL)',
        id,
        name,
        revision,
        now,
      );
        const row = await db.getFirstAsync<AlbumRow>('SELECT * FROM albums WHERE album_id = ?', id);
        if (!row) throw new Error('Could not create the local album.');
        await queueSyncChangeInDatabase(db, {
        entityType: 'album',
        entityId: id,
        operation: 'upsert',
        payload: albumPayload(row, name, revision, now),
        baseRevision: 0,
        });
        return;
      }

      if (kind === 'studio') {
        await db.runAsync(
          'INSERT INTO studios(studio_id, name, revision, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL)',
          id,
          name,
          revision,
          now,
        );
        const row = await db.getFirstAsync<StudioRow>('SELECT * FROM studios WHERE studio_id = ?', id);
        if (!row) throw new Error('Could not create the local studio.');
        await queueSyncChangeInDatabase(db, {
          entityType: 'studio',
          entityId: id,
          operation: 'upsert',
          payload: studioPayload(row, name, revision, now),
          baseRevision: 0,
        });
        return;
      }

      await db.runAsync(
      'INSERT INTO characters(character_id, name, revision, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL)',
      id,
      name,
      revision,
      now,
    );
      const row = await db.getFirstAsync<CharacterRow>('SELECT * FROM characters WHERE character_id = ?', id);
      if (!row) throw new Error('Could not create the local character.');
      await queueSyncChangeInDatabase(db, {
      entityType: 'character',
      entityId: id,
      operation: 'upsert',
      payload: characterPayload(row, name, revision, now),
      baseRevision: 0,
      });
    });
  });
  return id;
}

export async function renameMetadataEntity(
  kind: MetadataEntityKind,
  id: string,
  rawName: string,
) {
  const name = normalizeName(kind, rawName);
  await ensureUniqueName(kind, name, id);
  const now = new Date().toISOString();

  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      if (kind === 'tag') {
        const row = await db.getFirstAsync<TagRow>(
        'SELECT * FROM tags WHERE tag_id = ? AND deleted_at IS NULL',
        id,
      );
        if (!row) throw new Error('Tag was not found.');
        if ((row.name || '') === name) return;
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync(
        'UPDATE tags SET name = ?, revision = ?, updated_at = ? WHERE tag_id = ?',
        name,
        revision,
        now,
        id,
      );
        await queueSyncChangeInDatabase(db, {
        entityType: 'tag',
        entityId: id,
        operation: 'upsert',
        payload: tagPayload(row, name, revision, now),
        baseRevision,
      });
        return;
      }

      if (kind === 'album') {
        const row = await db.getFirstAsync<AlbumRow>(
        'SELECT * FROM albums WHERE album_id = ? AND deleted_at IS NULL',
        id,
      );
        if (!row) throw new Error('Album was not found.');
        if ((row.name || '') === name) return;
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync(
        'UPDATE albums SET name = ?, revision = ?, updated_at = ? WHERE album_id = ?',
        name,
        revision,
        now,
        id,
      );
        await queueSyncChangeInDatabase(db, {
        entityType: 'album',
        entityId: id,
        operation: 'upsert',
        payload: albumPayload(row, name, revision, now),
        baseRevision,
        });
        return;
      }

      if (kind === 'studio') {
        const row = await db.getFirstAsync<StudioRow>(
          'SELECT * FROM studios WHERE studio_id = ? AND deleted_at IS NULL',
          id,
        );
        if (!row) throw new Error('Studio was not found.');
        if ((row.name || '') === name) return;
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync(
          'UPDATE studios SET name = ?, revision = ?, updated_at = ? WHERE studio_id = ?',
          name,
          revision,
          now,
          id,
        );
        await queueSyncChangeInDatabase(db, {
          entityType: 'studio',
          entityId: id,
          operation: 'upsert',
          payload: studioPayload(row, name, revision, now),
          baseRevision,
        });
        return;
      }

      const row = await db.getFirstAsync<CharacterRow>(
      'SELECT * FROM characters WHERE character_id = ? AND deleted_at IS NULL',
      id,
    );
      if (!row) throw new Error('Character was not found.');
      if ((row.name || '') === name) return;
      const baseRevision = Number(row.revision || 0);
      const revision = baseRevision + 1;
      await db.runAsync(
      'UPDATE characters SET name = ?, revision = ?, updated_at = ? WHERE character_id = ?',
      name,
      revision,
      now,
      id,
    );
      await queueSyncChangeInDatabase(db, {
      entityType: 'character',
      entityId: id,
      operation: 'upsert',
      payload: characterPayload(row, name, revision, now),
      baseRevision,
      });
    });
  });
}
