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


def serialize_media_row(row, derivative_index: dict = None):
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
