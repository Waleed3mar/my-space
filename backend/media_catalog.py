import json
import os

import scanner
from scanner import cache_is_fresh, preview_cache_path, thumbnail_cache_path


def derivative_version(path: str) -> str:
    stat = os.stat(path)
    return f"{stat.st_mtime_ns:x}-{stat.st_size:x}"


def _scan_cache_dir(cache_dir: str, extension: str) -> dict:
    """name -> (st_mtime_ns, st_size) for every cache file, from ONE directory listing."""
    entries = {}
    try:
        with os.scandir(cache_dir) as it:
            for entry in it:
                if entry.name.endswith(extension):
                    try:
                        st = entry.stat()
                    except OSError:
                        continue
                    entries[entry.name] = (st.st_mtime_ns, st.st_size)
    except OSError:
        pass
    return entries


def build_derivative_index() -> dict:
    """Snapshot of the thumbnail/preview caches so a whole library listing needs two directory scans."""
    return {
        "thumbnails": _scan_cache_dir(scanner.THUMBNAILS_DIR, ".webp"),
        "previews": _scan_cache_dir(scanner.PREVIEWS_DIR, ".webm"),
    }


def _indexed_derivative_versions(media_id: int, file_path: str, file_type: str, derivative_index: dict):
    thumbnail_version = None
    preview_version = None
    source_available = False
    src_mtime_ns = src_size = 0

    if file_path:
        try:
            source_stat = os.stat(file_path)
            source_available = True
            src_mtime_ns = source_stat.st_mtime_ns
            src_size = source_stat.st_size
        except OSError:
            pass

    if source_available:
        if file_type == "image" and os.path.splitext(file_path)[1].lower() == '.svg':
            thumbnail_version = f"{src_mtime_ns:x}-{src_size:x}"
        else:
            hit = derivative_index["thumbnails"].get(f"{media_id}.webp")
            if hit is None:
                # Not cached under the stable name: use the legacy resolver (it also
                # migrates old hash-named caches) for this row only.
                thumb_path = thumbnail_cache_path(media_id, file_path)
                if cache_is_fresh(thumb_path, file_path):
                    thumbnail_version = derivative_version(thumb_path)
            elif hit[0] >= src_mtime_ns:
                thumbnail_version = f"{hit[0]:x}-{hit[1]:x}"

        if file_type == "video":
            hit = derivative_index["previews"].get(f"{media_id}.webm")
            if hit is None:
                preview_path = preview_cache_path(media_id, file_path)
                if cache_is_fresh(preview_path, file_path):
                    preview_version = derivative_version(preview_path)
            elif hit[0] >= src_mtime_ns:
                preview_version = f"{hit[0]:x}-{hit[1]:x}"

    return thumbnail_version, preview_version, source_available


def media_derivative_versions(media_id: int, file_path: str, file_type: str, derivative_index: dict = None):
    if derivative_index is not None:
        return _indexed_derivative_versions(media_id, file_path, file_type, derivative_index)

    thumbnail_version = None
    preview_version = None
    source_available = bool(file_path and os.path.exists(file_path))

    if source_available:
        if file_type == "image" and os.path.splitext(file_path)[1].lower() == '.svg':
            thumbnail_version = derivative_version(file_path)
        else:
            thumb_path = thumbnail_cache_path(media_id, file_path)
            if cache_is_fresh(thumb_path, file_path):
                thumbnail_version = derivative_version(thumb_path)

        if file_type == "video":
            preview_path = preview_cache_path(media_id, file_path)
            if cache_is_fresh(preview_path, file_path):
                preview_version = derivative_version(preview_path)

    return thumbnail_version, preview_version, source_available


_UNSET = object()
DERIVATIVE_STATE_COLUMNS = ("thumbnail_version", "preview_version", "source_available")


def has_derivative_state_columns(conn) -> bool:
    """Return True when media_assets contains persisted derivative state columns."""
    try:
        cols = {row[1] for row in conn.execute('PRAGMA table_info("media_assets")').fetchall()}
    except Exception:
        return False
    return set(DERIVATIVE_STATE_COLUMNS).issubset(cols)


def _row_has_key(row, key: str) -> bool:
    if isinstance(row, dict):
        return key in row
    if hasattr(row, "keys"):
        try:
            return key in row.keys()
        except Exception:
            return False
    return False


def row_has_persisted_derivative_state(row) -> bool:
    """Return True when a row carries a populated persisted source_available value."""
    return _row_has_key(row, "source_available") and row["source_available"] is not None


def extract_persisted_derivative_state(row):
    """Extract (thumbnail_version, preview_version, source_available) from a DB row."""
    available = bool(row["source_available"])
    if not available:
        return None, None, False
    thumb_v = row["thumbnail_version"] if _row_has_key(row, "thumbnail_version") else None
    prev_v = row["preview_version"] if _row_has_key(row, "preview_version") else None
    return thumb_v, prev_v, True


def hydrate_rows_derivative_state(conn, rows):
    """Resolve derivative state for query rows with zero FS calls when persisted.

    Rows whose `source_available` column is NULL are computed once using a single
    `build_derivative_index()` snapshot and persisted back when the table has the
    derivative state columns.
    """
    states = {}
    uninitialized = []
    for row in rows:
        media_id = row["id"]
        if row_has_persisted_derivative_state(row):
            states[media_id] = extract_persisted_derivative_state(row)
        else:
            uninitialized.append(row)

    if uninitialized:
        derivative_index = build_derivative_index()
        updates = []
        for row in uninitialized:
            media_id = row["id"]
            file_path = row["file_path"] if _row_has_key(row, "file_path") else None
            file_type = row["file_type"] if _row_has_key(row, "file_type") else None
            state = media_derivative_versions(media_id, file_path, file_type, derivative_index)
            states[media_id] = state
            if _row_has_key(row, "source_available"):
                updates.append((state[0], state[1], 1 if state[2] else 0, media_id))
        if updates and conn is not None:
            conn.executemany(
                "UPDATE media_assets SET thumbnail_version = ?, preview_version = ?, source_available = ? WHERE id = ?",
                updates,
            )
            conn.commit()

    return states


def backfill_missing_derivative_state(conn_factory=None, batch_size: int = 500) -> int:
    """Populate derivative state columns once for any rows where source_available IS NULL."""
    if conn_factory is None:
        import database
        conn_factory = database.get_db_connection

    conn = conn_factory()
    try:
        if not has_derivative_state_columns(conn):
            return 0
        rows = conn.execute(
            "SELECT id, file_path, file_type FROM media_assets WHERE source_available IS NULL"
        ).fetchall()
        if not rows:
            return 0

        derivative_index = build_derivative_index()
        updates = []
        for row in rows:
            thumb_v, prev_v, avail = media_derivative_versions(
                row["id"], row["file_path"], row["file_type"], derivative_index
            )
            updates.append((thumb_v, prev_v, 1 if avail else 0, row["id"]))

        step = max(1, int(batch_size))
        for start in range(0, len(updates), step):
            conn.executemany(
                "UPDATE media_assets SET thumbnail_version = ?, preview_version = ?, source_available = ? WHERE id = ?",
                updates[start:start + step],
            )
            conn.commit()
        return len(updates)
    finally:
        conn.close()


def update_media_derivative_state(
    conn,
    media_id: int,
    *,
    thumbnail_version=_UNSET,
    preview_version=_UNSET,
    source_available=_UNSET,
) -> bool:
    """Update persisted derivative state columns for one media row (caller commits)."""
    if not has_derivative_state_columns(conn):
        return False
    assignments = []
    params = []
    if thumbnail_version is not _UNSET:
        assignments.append("thumbnail_version = ?")
        params.append(thumbnail_version)
    if preview_version is not _UNSET:
        assignments.append("preview_version = ?")
        params.append(preview_version)
    if source_available is not _UNSET:
        assignments.append("source_available = ?")
        params.append(None if source_available is None else (1 if source_available else 0))
    if not assignments:
        return False
    params.append(media_id)
    conn.execute(
        f"UPDATE media_assets SET {', '.join(assignments)} WHERE id = ?",
        params,
    )
    return True


def clear_all_derivative_versions(conn) -> bool:
    """Clear cached derivative versions in DB while preserving SVG source versions."""
    if not has_derivative_state_columns(conn):
        return False
    conn.execute(
        """
        UPDATE media_assets
        SET thumbnail_version = CASE
                WHEN file_type = 'image' AND LOWER(file_path) LIKE '%.svg' THEN thumbnail_version
                ELSE NULL
            END,
            preview_version = NULL
        """
    )
    return True


def serialize_media_row(row, derivative_index: dict = None, derivative_state: tuple = None):
    """Return the canonical Gallery/Sync-adjacent payload for one media query row."""
    data = dict(row)
    data['album'] = data.get('album_name') or ""
    data['studio'] = data.get('studio_name') or ""
    data['is_favorite'] = bool(data.get('is_favorite'))
    data['is_hidden'] = bool(data.get('is_hidden'))

    tags_raw = data.get('tag_list', "[]")
    try:
        data['tags'] = json.loads(tags_raw) if tags_raw else []
    except (TypeError, json.JSONDecodeError):
        data['tags'] = []

    try:
        data['characters'] = json.loads(data.get('character_list', "[]"))
    except (TypeError, json.JSONDecodeError):
        data['characters'] = []

    data.pop('album_name', None)
    data.pop('studio_name', None)
    data.pop('tag_list', None)
    data.pop('character_list', None)
    if derivative_state is not None:
        thumbnail_version, preview_version, source_available = derivative_state
    elif derivative_index is None and row_has_persisted_derivative_state(row):
        thumbnail_version, preview_version, source_available = extract_persisted_derivative_state(row)
    else:
        thumbnail_version, preview_version, source_available = media_derivative_versions(
            data['id'], data.get('file_path'), data.get('file_type'), derivative_index
        )
    data['thumbnail_version'] = thumbnail_version
    data['preview_version'] = preview_version
    data['source_available'] = source_available
    return data


def media_select_sql(where_clause: str = ""):
    """Shared canonical media SELECT used by full and targeted Gallery refreshes."""
    return f'''
        SELECT m.*, a.name as album_name, s.name as studio_name,
               (SELECT json_group_array(t.name)
                FROM media_tags mt
                JOIN tags t ON mt.tag_id = t.id
                WHERE mt.media_id = m.id
                  AND t.is_active = 1
                  AND UPPER(t.name) NOT IN ('FAV', 'HIDDEN')) as tag_list,
               (SELECT json_group_array(c.name)
                FROM character_media cm
                JOIN characters c ON cm.character_id = c.id
                WHERE cm.media_asset_id = m.id) as character_list
        FROM media_assets m
        LEFT JOIN albums a ON m.album_id = a.id
        LEFT JOIN studios s ON m.studio_id = s.id
        WHERE (a.is_active = 1 OR m.album_id IS NULL)
        {where_clause}
    '''
