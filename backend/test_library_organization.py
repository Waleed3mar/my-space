import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from fastapi import HTTPException

import app as backend_app


class LibraryOrganizationTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "library-organization.db"
        conn = sqlite3.connect(self.db_path)
        conn.executescript(
            """
            PRAGMA foreign_keys=ON;

            CREATE TABLE media_assets (
                id INTEGER PRIMARY KEY,
                file_path TEXT UNIQUE NOT NULL,
                file_type TEXT NOT NULL,
                file_name TEXT NOT NULL,
                source_domain TEXT,
                album_id INTEGER,
                is_hidden INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE albums (
                id INTEGER PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1
            );

            CREATE TABLE tags (
                id INTEGER PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1,
                avatar_id INTEGER,
                aliases TEXT,
                parent_id INTEGER,
                FOREIGN KEY(parent_id) REFERENCES tags(id)
            );

            CREATE TABLE media_tags (
                media_id INTEGER NOT NULL,
                tag_id INTEGER NOT NULL,
                PRIMARY KEY (media_id, tag_id)
            );

            CREATE TABLE character_media (
                character_id INTEGER NOT NULL,
                media_asset_id INTEGER NOT NULL,
                PRIMARY KEY (character_id, media_asset_id)
            );

            CREATE TABLE saved_filters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE,
                filter_data TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            """
        )
        conn.commit()
        conn.close()

        self.original_factory = backend_app.get_db_connection
        backend_app.get_db_connection = self.connection_factory

    def tearDown(self):
        backend_app.get_db_connection = self.original_factory
        self.tempdir.cleanup()

    def connection_factory(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def test_partial_tag_update_preserves_advanced_metadata(self):
        conn = self.connection_factory()
        conn.execute("INSERT INTO tags (id, name) VALUES (10, 'Parent')")
        conn.execute(
            "INSERT INTO tags (id, name, is_active, avatar_id, aliases, parent_id) VALUES (?, ?, ?, ?, ?, ?)",
            (20, "Child", 0, 77, json.dumps(["kid", "young"]), 10),
        )
        conn.commit()
        conn.close()

        backend_app.manage_update_tag(20, backend_app.TagUpdateRequest(name="Renamed Child"))

        conn = self.connection_factory()
        row = conn.execute("SELECT * FROM tags WHERE id = 20").fetchone()
        conn.close()
        self.assertEqual(row["name"], "Renamed Child")
        self.assertEqual(row["is_active"], 0)
        self.assertEqual(row["avatar_id"], 77)
        self.assertEqual(json.loads(row["aliases"]), ["kid", "young"])
        self.assertEqual(row["parent_id"], 10)

        backend_app.manage_update_tag(20, backend_app.TagUpdateRequest(is_active=True))
        conn = self.connection_factory()
        row = conn.execute("SELECT * FROM tags WHERE id = 20").fetchone()
        conn.close()
        self.assertEqual(row["is_active"], 1)
        self.assertEqual(row["name"], "Renamed Child")
        self.assertEqual(row["parent_id"], 10)

    def test_tag_parent_cycle_is_rejected(self):
        conn = self.connection_factory()
        conn.execute("INSERT INTO tags (id, name) VALUES (1, 'Root')")
        conn.execute("INSERT INTO tags (id, name, parent_id) VALUES (2, 'Child', 1)")
        conn.commit()
        conn.close()

        with self.assertRaises(HTTPException) as ctx:
            backend_app.manage_update_tag(1, backend_app.TagUpdateRequest(parent_id=2))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_related_media_excludes_legacy_hidden_tag(self):
        conn = self.connection_factory()
        conn.executemany(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, created_at) VALUES (?, ?, 'image', ?, ?)",
            [
                (1, "target.jpg", "target.jpg", "2026-09-01"),
                (2, "visible.jpg", "visible.jpg", "2026-09-02"),
                (3, "hidden.jpg", "hidden.jpg", "2026-09-03"),
            ],
        )
        conn.execute("INSERT INTO tags (id, name) VALUES (10, 'Shared')")
        conn.execute("INSERT INTO tags (id, name) VALUES (11, 'HIDDEN')")
        conn.executemany(
            "INSERT INTO media_tags (media_id, tag_id) VALUES (?, ?)",
            [(1, 10), (2, 10), (3, 10), (3, 11)],
        )
        conn.commit()
        conn.close()

        related = backend_app.get_related_media(1)
        self.assertEqual([item["id"] for item in related], [2])

    def test_malformed_saved_filter_is_safe_to_load(self):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO saved_filters (name, filter_data) VALUES (?, ?)",
            ("Broken Legacy Filter", "not-json"),
        )
        conn.commit()
        conn.close()

        result = backend_app.get_saved_filters()
        self.assertEqual(result["filters"][0]["filter_data"], {})

    def test_blank_saved_filter_name_is_rejected(self):
        with self.assertRaises(HTTPException) as ctx:
            backend_app.save_filter(backend_app.SaveFilterRequest(name="   ", filter_data={"type": "image"}))
        self.assertEqual(ctx.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
