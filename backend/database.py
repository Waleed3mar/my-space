import sqlite3
import os

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_NAME = os.path.abspath(
    os.environ.get("MY_SPACE_DB_PATH", os.path.join(_BASE_DIR, "media.db"))
)

RESERVED_MEDIA_STATE_TAGS = ("FAV", "HIDDEN")


def _table_columns(conn, table_name: str):
    if not table_name.replace('_', '').isalnum():
        raise ValueError(f"Invalid SQLite table name: {table_name}")
    return {row[1] for row in conn.execute(f'PRAGMA table_info("{table_name}")').fetchall()}


def _ensure_column(conn, table_name: str, column_name: str, definition: str):
    """Add one known schema column only when it is genuinely missing.

    Previous startup migrations caught every OperationalError, which could hide
    locks, malformed schema, or unsupported SQL as if a column already existed.
    Schema introspection makes duplicate-column handling explicit while allowing
    real migration failures to stop startup.
    """
    if not column_name.replace('_', '').isalnum():
        raise ValueError(f"Invalid SQLite column name: {column_name}")
    if column_name in _table_columns(conn, table_name):
        return False
    conn.execute(f'ALTER TABLE "{table_name}" ADD COLUMN "{column_name}" {definition}')
    return True


def _run_schema_migration(conn, migration_id: str, migration):
    conn.execute('''
        CREATE TABLE IF NOT EXISTS schema_migrations (
            migration_id TEXT PRIMARY KEY,
            applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    if conn.execute(
        "SELECT 1 FROM schema_migrations WHERE migration_id = ?",
        (migration_id,),
    ).fetchone():
        return False
    migration(conn)
    conn.execute(
        "INSERT INTO schema_migrations (migration_id) VALUES (?)",
        (migration_id,),
    )
    return True


def _migration_20261016_legacy_columns(conn):
    migrations = [
        ("ai_session_images", "file_hash", "TEXT"),
        ("media_assets", "source_domain", "TEXT"),
        ("media_assets", "tags", "TEXT"),
        ("media_assets", "album", "TEXT"),
        ("media_assets", "is_favorite", "BOOLEAN DEFAULT 0"),
        ("media_assets", "is_hidden", "BOOLEAN DEFAULT 0"),
        ("saved_filters", "kind", "TEXT NOT NULL DEFAULT 'filter'"),
        ("media_assets", "album_id", "INTEGER REFERENCES albums(id)"),
        ("media_assets", "studio_id", "INTEGER REFERENCES studios(id)"),
        ("scan_locations", "include_subfolders", "BOOLEAN NOT NULL DEFAULT 1"),
        # SQLite cannot ADD COLUMN with CURRENT_TIMESTAMP as a non-constant
        # default. Writers therefore set this timestamp explicitly as well.
        ("scan_locations", "created_at", "TIMESTAMP"),
        ("characters", "alias", "TEXT"),
        ("media_assets", "size", "INTEGER DEFAULT 0"),
        ("media_assets", "resolution", "TEXT"),
        ("media_assets", "width", "INTEGER"),
        ("media_assets", "height", "INTEGER"),
        ("media_assets", "duration", "REAL DEFAULT 0"),
        ("media_assets", "date_modified", "TIMESTAMP"),
        ("media_assets", "rating", "INTEGER DEFAULT 0"),
        ("media_assets", "custom_fields", "TEXT DEFAULT '{}'"),
        ("video_markers", "thumbnail_path", "TEXT"),
        ("video_markers", "marker_type", "TEXT NOT NULL DEFAULT 'point'"),
        ("characters", "bio", "TEXT"),
        ("characters", "tags", "TEXT"),
        ("characters", "root_folder", "TEXT"),
        ("characters", "favorite", "BOOLEAN NOT NULL DEFAULT 0"),
        ("characters", "hidden", "BOOLEAN NOT NULL DEFAULT 0"),
        ("characters", "archived", "BOOLEAN NOT NULL DEFAULT 0"),
        ("characters", "updated_at", "TIMESTAMP"),
        # See scan_locations.created_at above. Character-link writers explicitly
        # set linked_at so upgraded and fresh databases have identical behavior.
        ("character_media", "linked_at", "TIMESTAMP"),
        ("character_visual_details", "group_id", "INTEGER NOT NULL DEFAULT 1"),
        ("character_visual_details", "shape", "TEXT NOT NULL DEFAULT 'rect'"),
        ("tags", "avatar_id", "INTEGER"),
        ("tags", "aliases", "TEXT"),
        ("tags", "parent_id", "INTEGER"),
        ("tags", "description", "TEXT DEFAULT ''"),
        ("tags", "favorite", "BOOLEAN NOT NULL DEFAULT 0"),
        ("studios", "description", "TEXT DEFAULT ''"),
        ("studios", "url", "TEXT DEFAULT ''"),
        ("studios", "favorite", "BOOLEAN NOT NULL DEFAULT 0"),
        ("studios", "image_id", "INTEGER"),
        ("studios", "parent_id", "INTEGER"),
    ]
    for table_name, column_name, definition in migrations:
        _ensure_column(conn, table_name, column_name, definition)

    conn.execute(
        "UPDATE scan_locations SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL"
    )
    conn.execute(
        "UPDATE characters SET updated_at = created_at WHERE updated_at IS NULL"
    )
    migrate_reserved_media_state_tags(conn)


def _migration_20261016_backfill_media_dimensions(conn):
    rows = conn.execute(
        "SELECT id, resolution FROM media_assets "
        "WHERE resolution IS NOT NULL AND resolution != '' "
        "AND (width IS NULL OR height IS NULL)"
    ).fetchall()
    for row in rows:
        resolution = str(row["resolution"] or "")
        if "x" not in resolution.lower():
            continue
        try:
            width_text, height_text = resolution.lower().split("x", 1)
            width, height = int(width_text), int(height_text)
        except ValueError:
            continue
        conn.execute(
            "UPDATE media_assets SET width = ?, height = ? WHERE id = ?",
            (width, height, row["id"]),
        )


def _migration_20261230_derivative_state_columns(conn):
    _ensure_column(conn, "media_assets", "thumbnail_version", "TEXT")
    _ensure_column(conn, "media_assets", "preview_version", "TEXT")
    _ensure_column(conn, "media_assets", "source_available", "INTEGER")


def get_db_connection():
    conn = sqlite3.connect(DB_NAME, timeout=15)
    conn.row_factory = sqlite3.Row
    # SQLite does not enforce declared foreign keys unless enabled per connection.
    # Keep this on for every API/scanner connection so link tables cannot silently
    # accumulate orphan rows.
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=15000;")
    return conn


def _path_is_within(path: str, root: str) -> bool:
    """Return True when path belongs to root, including Windows drive/case rules."""
    try:
        path_abs = os.path.normcase(os.path.abspath(path))
        root_abs = os.path.normcase(os.path.abspath(root))
        return os.path.commonpath([path_abs, root_abs]) == root_abs
    except (TypeError, ValueError):
        return False


def ensure_media_source_membership_table(conn):
    """Ensure provenance storage exists for assets indexed by Sources Manager."""
    conn.execute('''
        CREATE TABLE IF NOT EXISTS media_source_membership (
            media_id INTEGER PRIMARY KEY,
            first_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(media_id) REFERENCES media_assets(id) ON DELETE CASCADE
        )
    ''')


def mark_media_source_managed(conn, media_id: int):
    """Record that an asset has been observed by the folder-source scanner."""
    conn.execute(
        "INSERT OR IGNORE INTO media_source_membership (media_id) VALUES (?)",
        (media_id,),
    )


def sync_media_taxonomy_tags(conn, media_id: int, tag_names):
    """Persist media tags through the normalized taxonomy tables.

    Import/capture tools historically wrote only the legacy `media_assets.tags`
    JSON cache.  Current Gallery filtering reads `tags` + `media_tags`, so every
    importer must also create those relationships.  FAV/HIDDEN remain reserved
    media state names and are promoted to their dedicated flags.
    The caller owns commit/rollback.
    """
    normalized = []
    seen = set()
    for raw_name in tag_names or []:
        name = str(raw_name or "").strip()
        if not name:
            continue
        key = name.casefold()
        if key in seen:
            continue
        seen.add(key)
        normalized.append(name)

    for name in normalized:
        upper = name.upper()
        if upper == "FAV":
            conn.execute("UPDATE media_assets SET is_favorite = 1 WHERE id = ?", (media_id,))
            continue
        if upper == "HIDDEN":
            conn.execute("UPDATE media_assets SET is_hidden = 1 WHERE id = ?", (media_id,))
            continue

        row = conn.execute("SELECT id FROM tags WHERE name = ?", (name,)).fetchone()
        if row:
            tag_id = row["id"]
            conn.execute("UPDATE tags SET is_active = 1 WHERE id = ?", (tag_id,))
        else:
            cursor = conn.execute("INSERT INTO tags (name, is_active) VALUES (?, 1)", (name,))
            tag_id = cursor.lastrowid

        conn.execute(
            "INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)",
            (media_id, tag_id),
        )

    return normalized


def replace_media_taxonomy_tags(conn, media_id: int, tag_names):
    """Replace one asset's taxonomy links inside the caller-owned transaction."""
    normalized = []
    seen = set()
    for raw_name in tag_names or []:
        name = str(raw_name).strip()
        key = name.casefold()
        if not name or key in seen:
            continue
        seen.add(key)
        normalized.append(name)

    conn.execute("DELETE FROM media_tags WHERE media_id = ?", (media_id,))
    for name in normalized:
        row = conn.execute("SELECT id FROM tags WHERE name = ?", (name,)).fetchone()
        if row:
            tag_id = row["id"]
            conn.execute("UPDATE tags SET is_active = 1 WHERE id = ?", (tag_id,))
        else:
            cursor = conn.execute(
                "INSERT INTO tags (name, is_active) VALUES (?, 1)",
                (name,),
            )
            tag_id = cursor.lastrowid
        conn.execute(
            "INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)",
            (media_id, tag_id),
        )
    return normalized


def delete_media_asset_record(conn, asset_id: int):
    """Delete one media row and all relationships that point at it.

    Several legacy tables were created without ON DELETE CASCADE, so this helper
    keeps deletion behavior consistent now that foreign-key enforcement is on.
    The caller owns commit/rollback.
    """
    ensure_media_source_membership_table(conn)
    conn.execute("UPDATE characters SET avatar_id = NULL WHERE avatar_id = ?", (asset_id,))
    conn.execute("UPDATE characters SET secondary_id = NULL WHERE secondary_id = ?", (asset_id,))
    conn.execute("UPDATE characters SET banner_id = NULL WHERE banner_id = ?", (asset_id,))
    conn.execute("UPDATE tags SET avatar_id = NULL WHERE avatar_id = ?", (asset_id,))
    conn.execute("UPDATE studios SET image_id = NULL WHERE image_id = ?", (asset_id,))
    conn.execute("DELETE FROM media_tags WHERE media_id = ?", (asset_id,))
    visual_detail_rows = conn.execute(
        "SELECT id FROM character_visual_details WHERE media_asset_id = ?", (asset_id,)
    ).fetchall()
    conn.execute("DELETE FROM character_visual_details WHERE media_asset_id = ?", (asset_id,))
    conn.execute("DELETE FROM character_media WHERE media_asset_id = ?", (asset_id,))
    marker_rows = conn.execute(
        "SELECT thumbnail_path FROM video_markers WHERE media_id = ?", (asset_id,)
    ).fetchall()
    conn.execute("DELETE FROM video_markers WHERE media_id = ?", (asset_id,))
    conn.execute("DELETE FROM media_movies WHERE media_id = ?", (asset_id,))
    conn.execute("DELETE FROM media_source_membership WHERE media_id = ?", (asset_id,))
    conn.execute("DELETE FROM media_assets WHERE id = ?", (asset_id,))
    # Filesystem side effects must happen only after the caller commits.  Doing
    # them here used to make a later DB rollback restore marker rows that pointed
    # at thumbnails which had already been deleted.
    sidecars = [row["thumbnail_path"] for row in marker_rows if row["thumbnail_path"]]
    visual_detail_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "visual_details")
    sidecars.extend(
        os.path.join(visual_detail_dir, f"{row['id']}.png")
        for row in visual_detail_rows
    )
    return sidecars


def remove_media_asset_sidecars(paths):
    """Best-effort cleanup for derivative files after a successful DB commit."""
    for thumbnail_path in paths or []:
        try:
            os.remove(thumbnail_path)
        except OSError:
            pass


def migrate_reserved_media_state_tags(conn):
    """Promote legacy FAV/HIDDEN tag links into dedicated media flags.

    The tag registry rows are intentionally preserved for compatibility/history,
    while their media relationships are removed so taxonomy and intrinsic media
    state cannot drift apart again.
    """
    conn.execute('''
        UPDATE media_assets
        SET is_favorite = 1
        WHERE EXISTS (
            SELECT 1
            FROM media_tags mt
            JOIN tags t ON t.id = mt.tag_id
            WHERE mt.media_id = media_assets.id
              AND UPPER(t.name) = 'FAV'
        )
    ''')
    conn.execute('''
        UPDATE media_assets
        SET is_hidden = 1
        WHERE EXISTS (
            SELECT 1
            FROM media_tags mt
            JOIN tags t ON t.id = mt.tag_id
            WHERE mt.media_id = media_assets.id
              AND UPPER(t.name) = 'HIDDEN'
        )
    ''')
    conn.execute('''
        DELETE FROM media_tags
        WHERE tag_id IN (
            SELECT id FROM tags WHERE UPPER(name) IN ('FAV', 'HIDDEN')
        )
    ''')

def init_db():
    conn = get_db_connection()
    # journal_mode is persistent database state. Setting it on every connection
    # performs needless coordination work and can contend with active readers.
    conn.execute("PRAGMA journal_mode=WAL;")
    cursor = conn.cursor()
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS media_assets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT UNIQUE NOT NULL,
            file_type TEXT NOT NULL,
            file_name TEXT NOT NULL,
            source_domain TEXT,
            tags TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS installed_mods (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            mod_name TEXT NOT NULL,
            game_name TEXT NOT NULL,
            mod_type TEXT,
            install_path TEXT,
            installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS ai_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT,
            prompt TEXT,
            negative_prompt TEXT,
            seed TEXT,
            generator_url TEXT,
            notes TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS ai_session_images (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER,
            file_path TEXT NOT NULL,
            metadata TEXT,
            FOREIGN KEY(session_id) REFERENCES ai_sessions(id)
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS automation_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            scope TEXT DEFAULT 'Global',
            conditions TEXT,
            actions TEXT,
            active BOOLEAN DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS global_settings (
            key TEXT PRIMARY KEY,
            value TEXT
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS saved_filters (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE,
            filter_data TEXT,
            kind TEXT NOT NULL DEFAULT 'filter',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS characters (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            age TEXT,
            nationality TEXT,
            gender TEXT,
            race TEXT,
            avatar_id INTEGER,
            secondary_id INTEGER,
            banner_id INTEGER,
            rating INTEGER DEFAULT 0,
            custom_fields TEXT,
            favorite BOOLEAN NOT NULL DEFAULT 0,
            hidden BOOLEAN NOT NULL DEFAULT 0,
            archived BOOLEAN NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP,
            FOREIGN KEY(avatar_id) REFERENCES media_assets(id),
            FOREIGN KEY(secondary_id) REFERENCES media_assets(id),
            FOREIGN KEY(banner_id) REFERENCES media_assets(id)
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_media (
            character_id INTEGER,
            media_asset_id INTEGER,
            linked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (character_id, media_asset_id),
            FOREIGN KEY(character_id) REFERENCES characters(id),
            FOREIGN KEY(media_asset_id) REFERENCES media_assets(id)
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_visual_detail_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            is_system BOOLEAN NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        INSERT OR IGNORE INTO character_visual_detail_groups (id, name, is_system)
        VALUES (1, 'General', 1)
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_visual_details (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            character_id INTEGER NOT NULL,
            media_asset_id INTEGER NOT NULL,
            label TEXT NOT NULL,
            group_id INTEGER NOT NULL DEFAULT 1,
            shape TEXT NOT NULL DEFAULT 'rect',
            crop_x REAL NOT NULL,
            crop_y REAL NOT NULL,
            crop_width REAL NOT NULL,
            crop_height REAL NOT NULL,
            note TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE,
            FOREIGN KEY(media_asset_id) REFERENCES media_assets(id) ON DELETE CASCADE,
            FOREIGN KEY(group_id) REFERENCES character_visual_detail_groups(id)
        )
    ''')
    cursor.execute('''
        CREATE INDEX IF NOT EXISTS idx_character_visual_details_character
        ON character_visual_details(character_id, label)
    ''')
    cursor.execute('''
        CREATE INDEX IF NOT EXISTS idx_character_visual_details_media
        ON character_visual_details(media_asset_id)
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS plugin_installations (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            version TEXT,
            category TEXT NOT NULL,
            provider_type TEXT NOT NULL,
            source_url TEXT,
            install_path TEXT NOT NULL,
            manifest_json TEXT NOT NULL DEFAULT '{}',
            enabled BOOLEAN NOT NULL DEFAULT 1,
            installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_external_identities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            character_id INTEGER NOT NULL,
            provider_id TEXT NOT NULL,
            external_id TEXT,
            source_url TEXT,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            last_synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(character_id, provider_id),
            UNIQUE(provider_id, external_id),
            FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE,
            FOREIGN KEY(provider_id) REFERENCES plugin_installations(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_featured_media (
            character_id INTEGER NOT NULL,
            media_asset_id INTEGER NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (character_id, media_asset_id),
            FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE,
            FOREIGN KEY(media_asset_id) REFERENCES media_assets(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            character_id INTEGER NOT NULL,
            body TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_relations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            character_id INTEGER NOT NULL,
            related_character_id INTEGER NOT NULL,
            relation_type TEXT NOT NULL DEFAULT 'Related',
            note TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(character_id, related_character_id, relation_type),
            FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE,
            FOREIGN KEY(related_character_id) REFERENCES characters(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_collections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            color TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS character_collection_members (
            collection_id INTEGER NOT NULL,
            character_id INTEGER NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (collection_id, character_id),
            FOREIGN KEY(collection_id) REFERENCES character_collections(id) ON DELETE CASCADE,
            FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            is_active BOOLEAN DEFAULT 1,
            avatar_id INTEGER,
            aliases TEXT, -- JSON array of strings
            description TEXT DEFAULT '',
            favorite BOOLEAN NOT NULL DEFAULT 0,
            parent_id INTEGER,
            FOREIGN KEY(avatar_id) REFERENCES media_assets(id),
            FOREIGN KEY(parent_id) REFERENCES tags(id)
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS albums (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            is_active BOOLEAN DEFAULT 1
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS studios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            is_active BOOLEAN DEFAULT 1,
            aliases TEXT,
            description TEXT DEFAULT '',
            url TEXT DEFAULT '',
            favorite BOOLEAN NOT NULL DEFAULT 0,
            image_id INTEGER,
            parent_id INTEGER,
            FOREIGN KEY(image_id) REFERENCES media_assets(id),
            FOREIGN KEY(parent_id) REFERENCES studios(id)
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS scan_locations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT UNIQUE NOT NULL,
            is_active BOOLEAN DEFAULT 1,
            images_enabled BOOLEAN DEFAULT 1,
            videos_enabled BOOLEAN DEFAULT 1,
            include_subfolders BOOLEAN NOT NULL DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='media_source_membership'"
    )
    source_membership_already_existed = cursor.fetchone() is not None
    ensure_media_source_membership_table(conn)
    if not source_membership_already_existed:
        # One-time provenance backfill for databases created before explicit
        # source ownership existed. Only assets currently under a configured
        # source are claimed; app-owned/imported media elsewhere remains free.
        source_roots = [
            row["path"]
            for row in cursor.execute("SELECT path FROM scan_locations").fetchall()
            if row["path"]
        ]
        if source_roots:
            for asset in cursor.execute("SELECT id, file_path FROM media_assets").fetchall():
                if any(_path_is_within(asset["file_path"], root) for root in source_roots):
                    mark_media_source_managed(conn, asset["id"])
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS video_markers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            media_id INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT 'Marker',
            start_time REAL NOT NULL DEFAULT 0,
            end_time REAL,
            marker_type TEXT NOT NULL DEFAULT 'point',
            thumbnail_path TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(media_id) REFERENCES media_assets(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS movies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url TEXT UNIQUE NOT NULL,
            domain TEXT,
            title TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS media_movies (
            media_id INTEGER,
            movie_id INTEGER,
            PRIMARY KEY (media_id, movie_id),
            FOREIGN KEY(media_id) REFERENCES media_assets(id) ON DELETE CASCADE,
            FOREIGN KEY(movie_id) REFERENCES movies(id) ON DELETE CASCADE
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS download_history (
            hash_id TEXT PRIMARY KEY,
            url TEXT,
            start_time TEXT,
            end_time TEXT,
            tag TEXT,
            status TEXT DEFAULT 'pending',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS media_tags (
            media_id INTEGER,
            tag_id INTEGER,
            PRIMARY KEY (media_id, tag_id),
            FOREIGN KEY(media_id) REFERENCES media_assets(id),
            FOREIGN KEY(tag_id) REFERENCES tags(id)
        )
    ''')
    
    try:
        _run_schema_migration(
            conn,
            "2026-10-16-legacy-columns-v1",
            _migration_20261016_legacy_columns,
        )
        _run_schema_migration(
            conn,
            "2026-10-16-media-dimensions-v1",
            _migration_20261016_backfill_media_dimensions,
        )
        _run_schema_migration(
            conn,
            "2026-12-30-derivative-state-v1",
            _migration_20261230_derivative_state_columns,
        )
        cursor.execute('''
            CREATE INDEX IF NOT EXISTS idx_character_visual_details_group
            ON character_visual_details(group_id)
        ''')
        cursor.execute('CREATE INDEX IF NOT EXISTS idx_character_media_media ON character_media(media_asset_id)')
        cursor.execute('CREATE INDEX IF NOT EXISTS idx_media_tags_tag ON media_tags(tag_id)')
        cursor.execute('CREATE INDEX IF NOT EXISTS idx_media_assets_created_at ON media_assets(created_at)')
        cursor.execute('CREATE INDEX IF NOT EXISTS idx_media_assets_album ON media_assets(album_id)')
        cursor.execute(
            'CREATE INDEX IF NOT EXISTS idx_media_assets_source_available_null '
            'ON media_assets(id) WHERE source_available IS NULL'
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
