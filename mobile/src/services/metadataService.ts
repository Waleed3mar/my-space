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

export type MetadataEntityDetails = {
  id: string;
  kind: MetadataEntityKind;
  name: string;
  revision: number;
  updatedAt: string;
  active: boolean;
  aliases: string[];
  description: string;
  favorite: boolean;
  parentId: string | null;
  url: string;
  alias: string;
  bio: string;
  age: number | null;
  nationality: string;
  gender: string;
  race: string;
  rating: number;
  tags: string[];
  customFields: Record<string, unknown>;
  hidden: boolean;
  archived: boolean;
  avatarAssetId: string | null;
  bannerAssetId: string | null;
  imageAssetId: string | null;
};

export type MetadataEntityUpdate = Omit<MetadataEntityDetails, 'id' | 'kind' | 'revision' | 'updatedAt'>;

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

function normalizeStrings(values: string[]) {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function nullableText(value: string | null | undefined) {
  const trimmed = String(value || '').trim();
  return trimmed || null;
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
          (SELECT COUNT(*) FROM (
             SELECT media_studios.asset_id AS asset_id
             FROM media_studios
             WHERE media_studios.studio_id = studios.studio_id AND media_studios.deleted_at IS NULL
             UNION
             SELECT media_assets.asset_id AS asset_id
             FROM media_assets
             WHERE media_assets.deleted_at IS NULL
               AND (
                 json_extract(media_assets.metadata_json, '$.studioId') = studios.studio_id
                 OR json_extract(media_assets.metadata_json, '$.studio_id') = studios.studio_id
                 OR json_extract(media_assets.metadata_json, '$.studio') = studios.name
                 OR json_extract(media_assets.metadata_json, '$.studioName') = studios.name
               )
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

export async function getMetadataEntity(
  kind: MetadataEntityKind,
  id: string,
): Promise<MetadataEntityDetails> {
  return withDatabase(async (db) => {
    if (kind === 'tag') {
      const row = await db.getFirstAsync<TagRow>('SELECT * FROM tags WHERE tag_id = ? AND deleted_at IS NULL', id);
      if (!row) throw new Error('Tag was not found.');
      return {
        id,
        kind,
        name: row.name || '',
        revision: Number(row.revision || 0),
        updatedAt: row.updated_at,
        active: row.is_active !== 0,
        aliases: parseStringArray(row.aliases_json),
        description: row.description || '',
        favorite: row.favorite !== 0,
        parentId: row.parent_tag_id,
        url: '',
        alias: '',
        bio: '',
        age: null,
        nationality: '',
        gender: '',
        race: '',
        rating: 0,
        tags: [],
        customFields: {},
        hidden: false,
        archived: false,
        avatarAssetId: row.avatar_asset_id,
        bannerAssetId: null,
        imageAssetId: null,
      };
    }
    if (kind === 'album') {
      const row = await db.getFirstAsync<AlbumRow>('SELECT * FROM albums WHERE album_id = ? AND deleted_at IS NULL', id);
      if (!row) throw new Error('Album was not found.');
      return {
        id,
        kind,
        name: row.name || '',
        revision: Number(row.revision || 0),
        updatedAt: row.updated_at,
        active: row.is_active !== 0,
        aliases: [],
        description: '',
        favorite: false,
        parentId: null,
        url: '',
        alias: '',
        bio: '',
        age: null,
        nationality: '',
        gender: '',
        race: '',
        rating: 0,
        tags: [],
        customFields: {},
        hidden: false,
        archived: false,
        avatarAssetId: null,
        bannerAssetId: null,
        imageAssetId: null,
      };
    }
    if (kind === 'studio') {
      const row = await db.getFirstAsync<StudioRow>('SELECT * FROM studios WHERE studio_id = ? AND deleted_at IS NULL', id);
      if (!row) throw new Error('Studio was not found.');
      return {
        id,
        kind,
        name: row.name || '',
        revision: Number(row.revision || 0),
        updatedAt: row.updated_at,
        active: row.is_active !== 0,
        aliases: parseStringArray(row.aliases_json),
        description: row.description || '',
        favorite: row.favorite !== 0,
        parentId: row.parent_studio_id,
        url: row.url || '',
        alias: '',
        bio: '',
        age: null,
        nationality: '',
        gender: '',
        race: '',
        rating: 0,
        tags: [],
        customFields: {},
        hidden: false,
        archived: false,
        avatarAssetId: null,
        bannerAssetId: null,
        imageAssetId: row.image_asset_id,
      };
    }
    const row = await db.getFirstAsync<CharacterRow>('SELECT * FROM characters WHERE character_id = ? AND deleted_at IS NULL', id);
    if (!row) throw new Error('Character was not found.');
    return {
      id,
      kind,
      name: row.name || '',
      revision: Number(row.revision || 0),
      updatedAt: row.updated_at,
      active: row.archived === 0,
      aliases: [],
      description: row.bio || '',
      favorite: row.favorite !== 0,
      parentId: null,
      url: '',
      alias: row.alias || '',
      bio: row.bio || '',
      age: row.age == null ? null : Number(row.age),
      nationality: row.nationality || '',
      gender: row.gender || '',
      race: row.race || '',
      rating: Number(row.rating || 0),
      tags: parseStringArray(row.tags_json),
      customFields: parseObject(row.custom_fields_json),
      hidden: row.hidden !== 0,
      archived: row.archived !== 0,
      avatarAssetId: row.avatar_asset_id,
      bannerAssetId: row.banner_asset_id,
      imageAssetId: null,
    };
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
    const relationRows = await db.getAllAsync<{ asset_id: string }>(
      'SELECT asset_id FROM media_studios WHERE studio_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
      id,
    );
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
    return Array.from(new Set([...relationRows, ...rows].map((row) => row.asset_id)));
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

async function validateParentRelationship(
  kind: 'tag' | 'studio',
  id: string,
  parentId: string | null,
) {
  if (!parentId) return;
  if (parentId === id) throw new Error(`A ${kind} cannot be its own parent.`);
  await withDatabase(async (db) => {
    const table = kind === 'tag' ? 'tags' : 'studios';
    const idColumn = kind === 'tag' ? 'tag_id' : 'studio_id';
    const parentColumn = kind === 'tag' ? 'parent_tag_id' : 'parent_studio_id';
    let current: string | null = parentId;
    const visited = new Set<string>();
    while (current) {
      if (current === id) throw new Error(`That parent would create a ${kind} cycle.`);
      if (visited.has(current)) break;
      visited.add(current);
      const row: { parent_id: string | null } | null = await db.getFirstAsync<{ parent_id: string | null }>(
        `SELECT ${parentColumn} AS parent_id FROM ${table} WHERE ${idColumn} = ? AND deleted_at IS NULL`,
        current,
      );
      if (!row) throw new Error(`The selected parent ${kind} no longer exists.`);
      current = row.parent_id;
    }
  });
}

export async function updateMetadataEntity(
  kind: MetadataEntityKind,
  id: string,
  values: MetadataEntityUpdate,
) {
  const name = normalizeName(kind, values.name);
  await ensureUniqueName(kind, name, id);
  if (kind === 'tag') await validateParentRelationship('tag', id, values.parentId);
  if (kind === 'studio') await validateParentRelationship('studio', id, values.parentId);
  const now = new Date().toISOString();

  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      if (kind === 'tag') {
        const row = await db.getFirstAsync<TagRow>('SELECT * FROM tags WHERE tag_id = ? AND deleted_at IS NULL', id);
        if (!row) throw new Error('Tag was not found.');
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync(
          `UPDATE tags SET name = ?, is_active = ?, aliases_json = ?, description = ?, favorite = ?,
             parent_tag_id = ?, avatar_asset_id = ?, revision = ?, updated_at = ?
           WHERE tag_id = ?`,
          name,
          values.active ? 1 : 0,
          JSON.stringify(normalizeStrings(values.aliases)),
          values.description.trim(),
          values.favorite ? 1 : 0,
          values.parentId,
          values.avatarAssetId,
          revision,
          now,
          id,
        );
        const updated = await db.getFirstAsync<TagRow>('SELECT * FROM tags WHERE tag_id = ?', id);
        if (!updated) throw new Error('Could not reload the updated tag.');
        await queueSyncChangeInDatabase(db, {
          entityType: 'tag',
          entityId: id,
          operation: 'upsert',
          payload: tagPayload(updated, name, revision, now),
          baseRevision,
        });
        return;
      }

      if (kind === 'album') {
        const row = await db.getFirstAsync<AlbumRow>('SELECT * FROM albums WHERE album_id = ? AND deleted_at IS NULL', id);
        if (!row) throw new Error('Album was not found.');
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync(
          'UPDATE albums SET name = ?, is_active = ?, revision = ?, updated_at = ? WHERE album_id = ?',
          name,
          values.active ? 1 : 0,
          revision,
          now,
          id,
        );
        const updated = await db.getFirstAsync<AlbumRow>('SELECT * FROM albums WHERE album_id = ?', id);
        if (!updated) throw new Error('Could not reload the updated album.');
        await queueSyncChangeInDatabase(db, {
          entityType: 'album',
          entityId: id,
          operation: 'upsert',
          payload: albumPayload(updated, name, revision, now),
          baseRevision,
        });
        return;
      }

      if (kind === 'studio') {
        const row = await db.getFirstAsync<StudioRow>('SELECT * FROM studios WHERE studio_id = ? AND deleted_at IS NULL', id);
        if (!row) throw new Error('Studio was not found.');
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync(
          `UPDATE studios SET name = ?, is_active = ?, aliases_json = ?, description = ?, url = ?, favorite = ?,
             parent_studio_id = ?, image_asset_id = ?, revision = ?, updated_at = ?
           WHERE studio_id = ?`,
          name,
          values.active ? 1 : 0,
          JSON.stringify(normalizeStrings(values.aliases)),
          values.description.trim(),
          values.url.trim(),
          values.favorite ? 1 : 0,
          values.parentId,
          values.imageAssetId,
          revision,
          now,
          id,
        );
        const updated = await db.getFirstAsync<StudioRow>('SELECT * FROM studios WHERE studio_id = ?', id);
        if (!updated) throw new Error('Could not reload the updated studio.');
        await queueSyncChangeInDatabase(db, {
          entityType: 'studio',
          entityId: id,
          operation: 'upsert',
          payload: studioPayload(updated, name, revision, now),
          baseRevision,
        });
        return;
      }

      const row = await db.getFirstAsync<CharacterRow>('SELECT * FROM characters WHERE character_id = ? AND deleted_at IS NULL', id);
      if (!row) throw new Error('Character was not found.');
      const age = values.age == null ? null : Number(values.age);
      if (age != null && (!Number.isInteger(age) || age < 0)) throw new Error('Age must be a non-negative whole number.');
      const rating = Number(values.rating || 0);
      if (!Number.isInteger(rating) || rating < 0 || rating > 5) throw new Error('Rating must be a whole number from 0 to 5.');
      const baseRevision = Number(row.revision || 0);
      const revision = baseRevision + 1;
      await db.runAsync(
        `UPDATE characters SET name = ?, alias = ?, bio = ?, age = ?, nationality = ?, gender = ?, race = ?,
           rating = ?, tags_json = ?, custom_fields_json = ?, favorite = ?, hidden = ?, archived = ?,
           avatar_asset_id = ?, banner_asset_id = ?, revision = ?, updated_at = ?
         WHERE character_id = ?`,
        name,
        nullableText(values.alias),
        nullableText(values.bio),
        age,
        nullableText(values.nationality),
        nullableText(values.gender),
        nullableText(values.race),
        rating,
        JSON.stringify(normalizeStrings(values.tags)),
        JSON.stringify(values.customFields || {}),
        values.favorite ? 1 : 0,
        values.hidden ? 1 : 0,
        values.archived ? 1 : 0,
        values.avatarAssetId,
        values.bannerAssetId,
        revision,
        now,
        id,
      );
      const updated = await db.getFirstAsync<CharacterRow>('SELECT * FROM characters WHERE character_id = ?', id);
      if (!updated) throw new Error('Could not reload the updated character.');
      await queueSyncChangeInDatabase(db, {
        entityType: 'character',
        entityId: id,
        operation: 'upsert',
        payload: characterPayload(updated, name, revision, now),
        baseRevision,
      });
    });
  });
}

export async function deleteMetadataEntity(kind: MetadataEntityKind, id: string) {
  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      if (kind === 'tag') {
        const row = await db.getFirstAsync<TagRow>('SELECT * FROM tags WHERE tag_id = ? AND deleted_at IS NULL', id);
        if (!row) return;
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync('UPDATE tags SET parent_tag_id = NULL WHERE parent_tag_id = ?', id);
        await db.runAsync('UPDATE media_tags SET deleted_at = ?, updated_at = ? WHERE tag_id = ? AND deleted_at IS NULL', now, now, id);
        await db.runAsync('UPDATE tags SET revision = ?, updated_at = ?, deleted_at = ? WHERE tag_id = ?', revision, now, now, id);
        await queueSyncChangeInDatabase(db, {
          entityType: 'tag', entityId: id, operation: 'delete',
          payload: { ...tagPayload(row, row.name || '', revision, now), deletedAt: now }, baseRevision,
        });
        return;
      }
      if (kind === 'album') {
        const row = await db.getFirstAsync<AlbumRow>('SELECT * FROM albums WHERE album_id = ? AND deleted_at IS NULL', id);
        if (!row) return;
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync('UPDATE media_albums SET deleted_at = ?, updated_at = ? WHERE album_id = ? AND deleted_at IS NULL', now, now, id);
        await db.runAsync('UPDATE albums SET revision = ?, updated_at = ?, deleted_at = ? WHERE album_id = ?', revision, now, now, id);
        await queueSyncChangeInDatabase(db, {
          entityType: 'album', entityId: id, operation: 'delete',
          payload: { ...albumPayload(row, row.name || '', revision, now), deletedAt: now }, baseRevision,
        });
        return;
      }
      if (kind === 'studio') {
        const row = await db.getFirstAsync<StudioRow>('SELECT * FROM studios WHERE studio_id = ? AND deleted_at IS NULL', id);
        if (!row) return;
        const baseRevision = Number(row.revision || 0);
        const revision = baseRevision + 1;
        await db.runAsync('UPDATE studios SET parent_studio_id = NULL WHERE parent_studio_id = ?', id);
        const studioMedia = await db.getAllAsync<{ asset_id: string }>(
          'SELECT asset_id FROM media_studios WHERE studio_id = ? AND deleted_at IS NULL',
          id,
        );
        await db.runAsync('UPDATE media_studios SET deleted_at = ?, updated_at = ? WHERE studio_id = ? AND deleted_at IS NULL', now, now, id);
        for (const relation of studioMedia) {
          const asset = await db.getFirstAsync<{ metadata_json: string }>(
            'SELECT metadata_json FROM media_assets WHERE asset_id = ?',
            relation.asset_id,
          );
          if (!asset) continue;
          const metadata = parseObject(asset.metadata_json);
          delete metadata.studioId;
          delete metadata.studio_id;
          delete metadata.studio;
          delete metadata.studioName;
          await db.runAsync(
            'UPDATE media_assets SET metadata_json = ?, updated_at = ? WHERE asset_id = ?',
            JSON.stringify(metadata),
            now,
            relation.asset_id,
          );
        }
        await db.runAsync('UPDATE studios SET revision = ?, updated_at = ?, deleted_at = ? WHERE studio_id = ?', revision, now, now, id);
        await queueSyncChangeInDatabase(db, {
          entityType: 'studio', entityId: id, operation: 'delete',
          payload: { ...studioPayload(row, row.name || '', revision, now), deletedAt: now }, baseRevision,
        });
        return;
      }
      const row = await db.getFirstAsync<CharacterRow>('SELECT * FROM characters WHERE character_id = ? AND deleted_at IS NULL', id);
      if (!row) return;
      const baseRevision = Number(row.revision || 0);
      const revision = baseRevision + 1;
      await db.runAsync('UPDATE character_media SET deleted_at = ?, updated_at = ? WHERE character_id = ? AND deleted_at IS NULL', now, now, id);
      await db.runAsync('UPDATE characters SET revision = ?, updated_at = ?, deleted_at = ? WHERE character_id = ?', revision, now, now, id);
      await queueSyncChangeInDatabase(db, {
        entityType: 'character', entityId: id, operation: 'delete',
        payload: { ...characterPayload(row, row.name || '', revision, now), deletedAt: now }, baseRevision,
      });
    });
  });
}

type RelationRow = {
  relation_id: string;
  asset_id: string;
  revision: number;
  deleted_at: string | null;
};

async function queueRelationChange(
  db: Parameters<typeof queueSyncChangeInDatabase>[0],
  entityType: 'media_tag' | 'media_album' | 'media_studio' | 'character_media',
  row: RelationRow,
  operation: 'link' | 'unlink' | 'upsert' | 'delete',
  payload: Record<string, unknown>,
  now: string,
) {
  const baseRevision = Number(row.revision || 0);
  const revision = baseRevision + 1;
  await queueSyncChangeInDatabase(db, {
    entityType,
    entityId: row.relation_id,
    operation,
    payload: { ...payload, revision, updatedAt: now, deletedAt: operation === 'unlink' || operation === 'delete' ? now : null },
    baseRevision,
  });
  return revision;
}

export async function setMetadataEntityMediaAssetIds(
  kind: MetadataEntityKind,
  id: string,
  desiredAssetIds: string[],
) {
  const desired = new Set(desiredAssetIds);
  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.withTransactionAsync(async () => {
      if (kind === 'tag') {
        const rows = await db.getAllAsync<RelationRow & { tag_id: string }>('SELECT * FROM media_tags WHERE tag_id = ?', id);
        const activeByAsset = new Map(rows.filter((row) => !row.deleted_at).map((row) => [row.asset_id, row]));
        for (const row of activeByAsset.values()) {
          if (desired.has(row.asset_id)) continue;
          const revision = await queueRelationChange(db, 'media_tag', row, 'unlink', { assetId: row.asset_id, tagId: id }, now);
          await db.runAsync('UPDATE media_tags SET revision = ?, updated_at = ?, deleted_at = ? WHERE relation_id = ?', revision, now, now, row.relation_id);
        }
        for (const assetId of desired) {
          if (activeByAsset.has(assetId)) continue;
          const tombstone = rows.find((row) => row.asset_id === assetId && row.deleted_at);
          const relation: RelationRow = tombstone || { relation_id: Crypto.randomUUID(), asset_id: assetId, revision: 0, deleted_at: null };
          const revision = await queueRelationChange(db, 'media_tag', relation, 'link', { assetId, tagId: id }, now);
          await db.runAsync(
            `INSERT INTO media_tags(relation_id, asset_id, tag_id, revision, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, NULL)
             ON CONFLICT(relation_id) DO UPDATE SET asset_id = excluded.asset_id, tag_id = excluded.tag_id,
               revision = excluded.revision, updated_at = excluded.updated_at, deleted_at = NULL`,
            relation.relation_id, assetId, id, revision, now,
          );
        }
        return;
      }

      if (kind === 'character') {
        const rows = await db.getAllAsync<RelationRow & { character_id: string }>('SELECT * FROM character_media WHERE character_id = ?', id);
        const activeByAsset = new Map(rows.filter((row) => !row.deleted_at).map((row) => [row.asset_id, row]));
        for (const row of activeByAsset.values()) {
          if (desired.has(row.asset_id)) continue;
          const revision = await queueRelationChange(db, 'character_media', row, 'unlink', { characterId: id, assetId: row.asset_id }, now);
          await db.runAsync('UPDATE character_media SET revision = ?, updated_at = ?, deleted_at = ? WHERE relation_id = ?', revision, now, now, row.relation_id);
        }
        for (const assetId of desired) {
          if (activeByAsset.has(assetId)) continue;
          const tombstone = rows.find((row) => row.asset_id === assetId && row.deleted_at);
          const relation: RelationRow = tombstone || { relation_id: Crypto.randomUUID(), asset_id: assetId, revision: 0, deleted_at: null };
          const revision = await queueRelationChange(db, 'character_media', relation, 'link', { characterId: id, assetId }, now);
          await db.runAsync(
            `INSERT INTO character_media(relation_id, character_id, asset_id, revision, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, NULL)
             ON CONFLICT(relation_id) DO UPDATE SET character_id = excluded.character_id, asset_id = excluded.asset_id,
               revision = excluded.revision, updated_at = excluded.updated_at, deleted_at = NULL`,
            relation.relation_id, id, assetId, revision, now,
          );
        }
        return;
      }

      if (kind === 'studio') {
        const studio = await db.getFirstAsync<{ name: string | null }>(
          'SELECT name FROM studios WHERE studio_id = ? AND deleted_at IS NULL',
          id,
        );
        if (!studio) throw new Error('Studio was not found.');
        const rows = await db.getAllAsync<RelationRow & { studio_id: string }>('SELECT * FROM media_studios');
        const activeForStudio = rows.filter((row) => row.studio_id === id && !row.deleted_at);
        for (const row of activeForStudio) {
          if (desired.has(row.asset_id)) continue;
          const revision = await queueRelationChange(db, 'media_studio', row, 'delete', { assetId: row.asset_id, studioId: id }, now);
          await db.runAsync('UPDATE media_studios SET revision = ?, updated_at = ?, deleted_at = ? WHERE relation_id = ?', revision, now, now, row.relation_id);
          const asset = await db.getFirstAsync<{ metadata_json: string }>('SELECT metadata_json FROM media_assets WHERE asset_id = ?', row.asset_id);
          if (asset) {
            const metadata = parseObject(asset.metadata_json);
            delete metadata.studioId;
            delete metadata.studio_id;
            delete metadata.studio;
            delete metadata.studioName;
            await db.runAsync('UPDATE media_assets SET metadata_json = ?, updated_at = ? WHERE asset_id = ?', JSON.stringify(metadata), now, row.asset_id);
          }
        }
        for (const assetId of desired) {
          const active = rows.find((row) => row.asset_id === assetId && !row.deleted_at);
          if (active?.studio_id === id) continue;
          const reusable = active || rows.find((row) => row.asset_id === assetId && row.deleted_at);
          const relation: RelationRow = reusable || { relation_id: Crypto.randomUUID(), asset_id: assetId, revision: 0, deleted_at: null };
          const revision = await queueRelationChange(db, 'media_studio', relation, 'upsert', { assetId, studioId: id, studioName: studio.name || '' }, now);
          await db.runAsync(
            `INSERT INTO media_studios(relation_id, asset_id, studio_id, revision, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, NULL)
             ON CONFLICT(relation_id) DO UPDATE SET asset_id = excluded.asset_id, studio_id = excluded.studio_id,
               revision = excluded.revision, updated_at = excluded.updated_at, deleted_at = NULL`,
            relation.relation_id, assetId, id, revision, now,
          );
          const asset = await db.getFirstAsync<{ metadata_json: string }>('SELECT metadata_json FROM media_assets WHERE asset_id = ?', assetId);
          if (asset) {
            const metadata = parseObject(asset.metadata_json);
            metadata.studioId = id;
            metadata.studioName = studio.name || '';
            delete metadata.studio_id;
            delete metadata.studio;
            await db.runAsync('UPDATE media_assets SET metadata_json = ?, updated_at = ? WHERE asset_id = ?', JSON.stringify(metadata), now, assetId);
          }
        }
        return;
      }

      const allRows = await db.getAllAsync<RelationRow & { album_id: string }>('SELECT * FROM media_albums');
      const activeForAlbum = allRows.filter((row) => row.album_id === id && !row.deleted_at);
      for (const row of activeForAlbum) {
        if (desired.has(row.asset_id)) continue;
        const revision = await queueRelationChange(db, 'media_album', row, 'delete', { assetId: row.asset_id, albumId: id }, now);
        await db.runAsync('UPDATE media_albums SET revision = ?, updated_at = ?, deleted_at = ? WHERE relation_id = ?', revision, now, now, row.relation_id);
      }
      for (const assetId of desired) {
        const active = allRows.find((row) => row.asset_id === assetId && !row.deleted_at);
        if (active?.album_id === id) continue;
        const reusable = active || allRows.find((row) => row.asset_id === assetId && row.deleted_at);
        const relation: RelationRow = reusable || { relation_id: Crypto.randomUUID(), asset_id: assetId, revision: 0, deleted_at: null };
        const revision = await queueRelationChange(db, 'media_album', relation, 'upsert', { assetId, albumId: id }, now);
        await db.runAsync(
          `INSERT INTO media_albums(relation_id, asset_id, album_id, revision, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, NULL)
           ON CONFLICT(relation_id) DO UPDATE SET asset_id = excluded.asset_id, album_id = excluded.album_id,
             revision = excluded.revision, updated_at = excluded.updated_at, deleted_at = NULL`,
          relation.relation_id, assetId, id, revision, now,
        );
      }
    });
  });
}
