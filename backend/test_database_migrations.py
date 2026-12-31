import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import database


class DatabaseMigrationTests(unittest.TestCase):
    def test_ensure_column_is_idempotent_and_does_not_swallow_real_errors(self):
        conn = sqlite3.connect(":memory:")
        try:
            conn.execute("CREATE TABLE sample (id INTEGER PRIMARY KEY)")
            self.assertTrue(database._ensure_column(conn, "sample", "label", "TEXT"))
            self.assertFalse(database._ensure_column(conn, "sample", "label", "TEXT"))
            with self.assertRaises(sqlite3.OperationalError):
                database._ensure_column(conn, "missing_table", "value", "TEXT")
        finally:
            conn.close()

    def test_legacy_schema_upgrade_is_named_and_backfills_timestamp_columns(self):
        with tempfile.TemporaryDirectory() as tempdir:
            db_path = Path(tempdir) / "legacy.db"
            conn = sqlite3.connect(db_path)
            conn.executescript(
                """
                CREATE TABLE character_media (
                    character_id INTEGER,
                    media_asset_id INTEGER,
                    PRIMARY KEY (character_id, media_asset_id)
                );
                CREATE TABLE scan_locations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    path TEXT UNIQUE NOT NULL,
                    is_active BOOLEAN DEFAULT 1,
                    images_enabled BOOLEAN DEFAULT 1,
                    videos_enabled BOOLEAN DEFAULT 1
                );
                INSERT INTO scan_locations (path) VALUES ('legacy-source');
                """
            )
            conn.commit()
            conn.close()

            with patch.object(database, "DB_NAME", str(db_path)):
                database.init_db()
                upgraded = database.get_db_connection()
                try:
                    character_columns = database._table_columns(upgraded, "character_media")
                    source_columns = database._table_columns(upgraded, "scan_locations")
                    self.assertIn("linked_at", character_columns)
                    self.assertIn("created_at", source_columns)
                    self.assertIsNotNone(
                        upgraded.execute("SELECT created_at FROM scan_locations").fetchone()["created_at"]
                    )
                    migrations = {
                        row["migration_id"]
                        for row in upgraded.execute("SELECT migration_id FROM schema_migrations").fetchall()
                    }
                    self.assertIn("2026-10-16-legacy-columns-v1", migrations)
                    self.assertIn("2026-10-16-media-dimensions-v1", migrations)
                    self.assertIn("2026-12-30-derivative-state-v1", migrations)
                    media_columns = database._table_columns(upgraded, "media_assets")
                    for col in ("thumbnail_version", "preview_version", "source_available"):
                        self.assertIn(col, media_columns)
                finally:
                    upgraded.close()

    def test_performance_indexes_exist_and_init_is_repeatable(self):
        expected = {
            "character_media": "idx_character_media_media",
            "media_tags": "idx_media_tags_tag",
            "media_assets": (
                "idx_media_assets_created_at",
                "idx_media_assets_album",
                "idx_media_assets_source_available_null",
            ),
        }
        with tempfile.TemporaryDirectory() as tempdir:
            db_path = Path(tempdir) / "indexes.db"
            with patch.object(database, "DB_NAME", str(db_path)):
                database.init_db()
                database.init_db()  # must be idempotent
                conn = database.get_db_connection()
                try:
                    for table, names in expected.items():
                        names = (names,) if isinstance(names, str) else names
                        indexes = {row["name"] for row in conn.execute(f"PRAGMA index_list({table})")}
                        for name in names:
                            self.assertIn(name, indexes)
                    media_columns = database._table_columns(conn, "media_assets")
                    for col in ("thumbnail_version", "preview_version", "source_available"):
                        self.assertIn(col, media_columns)
                    plan = " ".join(
                        str(row["detail"])
                        for row in conn.execute(
                            "EXPLAIN QUERY PLAN SELECT 1 FROM character_media WHERE media_asset_id = 1"
                        )
                    )
                    self.assertIn("idx_character_media_media", plan)
                finally:
                    conn.close()


if __name__ == "__main__":
    unittest.main()
