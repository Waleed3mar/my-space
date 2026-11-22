import asyncio
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import app as backend_app
import database as backend_database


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
                studio_id INTEGER,
                is_favorite INTEGER DEFAULT 0,
                is_hidden INTEGER DEFAULT 0,
                rating INTEGER DEFAULT 0,
                custom_fields TEXT DEFAULT '{}',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE albums (
                id INTEGER PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1
            );

            CREATE TABLE studios (
                id INTEGER PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1,
                aliases TEXT,
                description TEXT DEFAULT '',
                url TEXT DEFAULT '',
                favorite INTEGER DEFAULT 0,
                image_id INTEGER,
                parent_id INTEGER
            );

            CREATE TABLE tags (
                id INTEGER PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1,
                avatar_id INTEGER,
                aliases TEXT,
                description TEXT DEFAULT '',
                favorite INTEGER DEFAULT 0,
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

            CREATE TABLE characters (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL
            );

            CREATE TABLE saved_filters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE,
                filter_data TEXT,
                kind TEXT NOT NULL DEFAULT 'filter',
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

    def test_media_pagination_is_optional_and_preserves_legacy_response(self):
        conn = self.connection_factory()
        for media_id in range(1, 6):
            conn.execute(
                "INSERT INTO media_assets (id, file_path, file_type, file_name, created_at) VALUES (?, ?, 'image', ?, ?)",
                (media_id, f"missing-{media_id}.jpg", f"media-{media_id}.jpg", f"2026-09-{media_id:02d}T00:00:00"),
            )
        conn.commit()
        conn.close()

        legacy = backend_app.get_media(sort_by="date_added", order="asc", group_by="none")
        self.assertIsInstance(legacy, list)
        self.assertEqual(len(legacy), 5)

        first = backend_app.get_media(sort_by="date_added", order="asc", group_by="none", limit=2, offset=0)
        self.assertEqual(first["total"], 5)
        self.assertEqual(first["offset"], 0)
        self.assertEqual(first["limit"], 2)
        self.assertTrue(first["has_more"])
        self.assertEqual([item["id"] for item in first["items"]], [1, 2])

        last = backend_app.get_media(sort_by="date_added", order="asc", group_by="none", limit=2, offset=4)
        self.assertFalse(last["has_more"])
        self.assertEqual([item["id"] for item in last["items"]], [5])

        with self.assertRaises(HTTPException) as grouped_page:
            backend_app.get_media(group_by="album", limit=2)
        self.assertEqual(grouped_page.exception.status_code, 400)

    def test_media_items_refresh_returns_only_requested_canonical_rows(self):
        conn = self.connection_factory()
        conn.execute("INSERT INTO albums (id, name, is_active) VALUES (7, 'Focused', 1)")
        conn.execute("INSERT INTO tags (id, name, is_active) VALUES (8, 'Precise', 1)")
        conn.execute("INSERT INTO characters (id, name) VALUES (9, 'Linked Character')")
        for media_id in (1, 2, 3):
            conn.execute(
                "INSERT INTO media_assets (id, file_path, file_type, file_name, album_id) VALUES (?, ?, 'image', ?, ?)",
                (media_id, f"missing-{media_id}.jpg", f"media-{media_id}.jpg", 7 if media_id == 2 else None),
            )
        conn.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (2, 8)")
        conn.execute("INSERT INTO character_media (character_id, media_asset_id) VALUES (9, 2)")
        conn.commit()
        conn.close()

        result = backend_app.get_media_items("2,3,999,2")
        self.assertEqual({item["id"] for item in result["items"]}, {2, 3})
        self.assertEqual(result["missing"], [999])
        focused = next(item for item in result["items"] if item["id"] == 2)
        self.assertEqual(focused["album"], "Focused")
        self.assertEqual(focused["tags"], ["Precise"])
        self.assertEqual(focused["characters"], ["Linked Character"])

        with self.assertRaises(HTTPException) as invalid_ids:
            backend_app.get_media_items("2,nope")
        self.assertEqual(invalid_ids.exception.status_code, 400)

    def test_partial_tag_update_preserves_advanced_metadata(self):
        conn = self.connection_factory()
        conn.execute("INSERT INTO tags (id, name) VALUES (10, 'Parent')")
        conn.execute(
            "INSERT INTO tags (id, name, is_active, avatar_id, aliases, description, favorite, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (20, "Child", 0, 77, json.dumps(["kid", "young"]), "Child description", 1, 10),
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
        self.assertEqual(row["description"], "Child description")
        self.assertEqual(row["favorite"], 1)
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

    def test_tag_and_studio_media_references_are_validated_without_relying_on_foreign_keys(self):
        with self.assertRaises(HTTPException) as tag_ctx:
            backend_app.manage_create_tag(
                backend_app.TagCreateRequest(name="Bad Avatar", avatar_id=999)
            )
        self.assertEqual(tag_ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as studio_ctx:
            backend_app.manage_create_studio(
                backend_app.StudioCreateRequest(name="Bad Image", image_id=999)
            )
        self.assertEqual(studio_ctx.exception.status_code, 400)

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

    def test_legacy_favorite_and_hidden_tags_migrate_to_media_flags(self):
        conn = self.connection_factory()
        conn.executemany(
            "INSERT INTO media_assets (id, file_path, file_type, file_name) VALUES (?, ?, 'image', ?)",
            [(1, "favorite.jpg", "favorite.jpg"), (2, "hidden.jpg", "hidden.jpg")],
        )
        conn.execute("INSERT INTO tags (id, name) VALUES (21, 'FAV')")
        conn.execute("INSERT INTO tags (id, name) VALUES (22, 'HIDDEN')")
        conn.executemany(
            "INSERT INTO media_tags (media_id, tag_id) VALUES (?, ?)",
            [(1, 21), (2, 22)],
        )

        backend_database.migrate_reserved_media_state_tags(conn)
        conn.commit()

        favorite = conn.execute("SELECT is_favorite FROM media_assets WHERE id = 1").fetchone()
        hidden = conn.execute("SELECT is_hidden FROM media_assets WHERE id = 2").fetchone()
        links = conn.execute("SELECT COUNT(*) FROM media_tags").fetchone()[0]
        reserved_rows = conn.execute(
            "SELECT COUNT(*) FROM tags WHERE UPPER(name) IN ('FAV', 'HIDDEN')"
        ).fetchone()[0]
        conn.close()

        self.assertEqual(favorite["is_favorite"], 1)
        self.assertEqual(hidden["is_hidden"], 1)
        self.assertEqual(links, 0)
        self.assertEqual(reserved_rows, 2)

    def test_favorite_hidden_single_and_bulk_state_endpoints(self):
        conn = self.connection_factory()
        conn.executemany(
            "INSERT INTO media_assets (id, file_path, file_type, file_name) VALUES (?, ?, 'image', ?)",
            [(1, "one.jpg", "one.jpg"), (2, "two.jpg", "two.jpg")],
        )
        conn.commit()
        conn.close()

        backend_app.update_media_favorite(
            1, backend_app.FavoriteStateRequest(is_favorite=True)
        )
        bulk_result = backend_app.update_bulk_media_hidden(
            backend_app.BulkHiddenStateRequest(ids=[1, 2, 999], is_hidden=True)
        )

        conn = self.connection_factory()
        rows = conn.execute(
            "SELECT id, is_favorite, is_hidden FROM media_assets ORDER BY id"
        ).fetchall()
        conn.close()

        self.assertEqual(dict(rows[0]), {"id": 1, "is_favorite": 1, "is_hidden": 1})
        self.assertEqual(dict(rows[1]), {"id": 2, "is_favorite": 0, "is_hidden": 1})
        self.assertEqual(bulk_result["updated"], [1, 2])
        self.assertEqual(bulk_result["missing"], [999])

    def test_assigning_inactive_album_and_tag_reactivates_them(self):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name) VALUES (1, 'one.jpg', 'image', 'one.jpg')"
        )
        conn.execute("INSERT INTO albums (id, name, is_active) VALUES (41, 'Archived Album', 0)")
        conn.execute("INSERT INTO tags (id, name, is_active) VALUES (42, 'Archived Tag', 0)")
        conn.commit()
        conn.close()

        backend_app.update_media_album(1, backend_app.AlbumRequest(album_name="Archived Album"))
        backend_app.update_media_tags(1, backend_app.TagsRequest(tags=["Archived Tag"]))

        conn = self.connection_factory()
        album = conn.execute("SELECT is_active FROM albums WHERE id = 41").fetchone()
        tag = conn.execute("SELECT is_active FROM tags WHERE id = 42").fetchone()
        media = conn.execute("SELECT album_id FROM media_assets WHERE id = 1").fetchone()
        tag_link = conn.execute(
            "SELECT COUNT(*) FROM media_tags WHERE media_id = 1 AND tag_id = 42"
        ).fetchone()[0]
        conn.close()

        self.assertEqual(album["is_active"], 1)
        self.assertEqual(tag["is_active"], 1)
        self.assertEqual(media["album_id"], 41)
        self.assertEqual(tag_link, 1)

    def test_assigning_and_clearing_studio_updates_media_and_reactivates_registry(self):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name) VALUES (1, 'one.jpg', 'image', 'one.jpg')"
        )
        conn.execute("INSERT INTO studios (id, name, is_active) VALUES (43, 'Archived Studio', 0)")
        conn.commit()
        conn.close()

        backend_app.update_media_studio(1, backend_app.StudioRequest(studio_name="Archived Studio"))

        conn = self.connection_factory()
        media = conn.execute("SELECT studio_id FROM media_assets WHERE id = 1").fetchone()
        studio = conn.execute("SELECT is_active FROM studios WHERE id = 43").fetchone()
        conn.close()
        self.assertEqual(media["studio_id"], 43)
        self.assertEqual(studio["is_active"], 1)

        backend_app.update_media_studio(1, backend_app.StudioRequest(studio_name=""))
        conn = self.connection_factory()
        media = conn.execute("SELECT studio_id FROM media_assets WHERE id = 1").fetchone()
        conn.close()
        self.assertIsNone(media["studio_id"])

    def test_album_management_reports_duplicate_and_missing_records(self):
        conn = self.connection_factory()
        conn.execute("INSERT INTO albums (id, name) VALUES (51, 'One')")
        conn.execute("INSERT INTO albums (id, name) VALUES (52, 'Two')")
        conn.commit()
        conn.close()

        with self.assertRaises(HTTPException) as ctx:
            backend_app.manage_update_album(52, backend_app.SourceUpdateSchema(name="One"))
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.manage_update_album(999, backend_app.SourceUpdateSchema(name="Missing"))
        self.assertEqual(ctx.exception.status_code, 404)

        conn = self.connection_factory()
        album = conn.execute("SELECT name FROM albums WHERE id = 52").fetchone()
        conn.close()
        self.assertEqual(album["name"], "Two")

    def test_album_registry_reports_media_count(self):
        created = backend_app.manage_create_album(
            backend_app.SourceUpdateSchema(name="Album One", is_active=True)
        )
        album_id = created["id"]

        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, album_id) VALUES (1, 'album-one.jpg', 'image', 'album-one.jpg', ?)",
            (album_id,),
        )
        conn.commit()
        conn.close()

        albums = backend_app.manage_get_albums()
        self.assertEqual(albums[0]["name"], "Album One")
        self.assertEqual(albums[0]["media_count"], 1)

    def test_studio_registry_crud_and_media_count(self):
        created = backend_app.manage_create_studio(
            backend_app.StudioCreateRequest(
                name="Studio One",
                aliases=["S1"],
                description="Primary studio",
                url="https://example.test/studio-one",
                favorite=True,
            )
        )
        studio_id = created["id"]

        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, studio_id) VALUES (1, 'one.jpg', 'image', 'one.jpg', ?)",
            (studio_id,),
        )
        conn.commit()
        conn.close()

        studios = backend_app.manage_get_studios()
        self.assertEqual(studios[0]["name"], "Studio One")
        self.assertEqual(studios[0]["aliases"], ["S1"])
        self.assertEqual(studios[0]["description"], "Primary studio")
        self.assertEqual(studios[0]["url"], "https://example.test/studio-one")
        self.assertEqual(studios[0]["favorite"], 1)
        self.assertEqual(studios[0]["media_count"], 1)

        backend_app.manage_update_studio(
            studio_id,
            backend_app.StudioUpdateRequest(name="Renamed Studio", is_active=False),
        )
        updated = backend_app.manage_get_studios()[0]
        self.assertEqual(updated["name"], "Renamed Studio")
        self.assertEqual(updated["is_active"], 0)

        backend_app.manage_delete_studio(studio_id)
        conn = self.connection_factory()
        self.assertIsNone(conn.execute("SELECT studio_id FROM media_assets WHERE id = 1").fetchone()["studio_id"])
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM studios").fetchone()[0], 0)
        conn.close()

    def test_home_background_file_and_url_are_cached_locally(self):
        background_dir = Path(self.tempdir.name) / "home-backgrounds"
        original_background_dir = backend_app.HOME_BACKGROUND_DIR
        backend_app.HOME_BACKGROUND_DIR = str(background_dir)
        try:
            upload = backend_app.UploadFile(filename="local.gif", file=io.BytesIO(b"GIF89a-local"))
            local_result = asyncio.run(backend_app.import_home_background_file(upload))
            self.assertEqual(local_result["background_type"], "gif")
            self.assertTrue(Path(local_result["file_path"]).exists())
            self.assertEqual(Path(local_result["file_path"]).read_bytes(), b"GIF89a-local")

            remote_stream = io.BytesIO(b"GIF89a-remote")
            remote_stream.headers = {"Content-Type": "image/gif", "Content-Length": "13"}
            with patch.object(backend_app.urllib.request, "urlopen", return_value=remote_stream):
                remote_result = backend_app.import_home_background_url(
                    backend_app.HomeBackgroundUrlRequest(url="https://example.com/background.gif")
                )
            self.assertEqual(remote_result["background_type"], "gif")
            self.assertEqual(remote_result["source_url"], "https://example.com/background.gif")
            self.assertTrue(Path(remote_result["file_path"]).exists())
            self.assertEqual(Path(remote_result["file_path"]).read_bytes(), b"GIF89a-remote")
        finally:
            backend_app.HOME_BACKGROUND_DIR = original_background_dir

    def test_reserved_state_names_are_not_available_as_taxonomy_tags(self):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name) VALUES (1, 'one.jpg', 'image', 'one.jpg')"
        )
        conn.execute("INSERT INTO tags (id, name) VALUES (31, 'FAV')")
        conn.execute("INSERT INTO tags (id, name) VALUES (32, 'Normal')")
        conn.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (1, 32)")
        conn.commit()
        conn.close()

        tags = backend_app.manage_get_tags()
        self.assertEqual([tag["name"] for tag in tags], ["Normal"])

        with self.assertRaises(HTTPException) as ctx:
            backend_app.manage_create_tag(backend_app.TagCreateRequest(name="hidden"))
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.update_media_tags(1, backend_app.TagsRequest(tags=["HIDDEN"]))
        self.assertEqual(ctx.exception.status_code, 400)

        conn = self.connection_factory()
        remaining_links = conn.execute(
            "SELECT COUNT(*) FROM media_tags WHERE media_id = 1 AND tag_id = 32"
        ).fetchone()[0]
        conn.close()
        self.assertEqual(remaining_links, 1)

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

    def test_smart_collection_crud_is_dynamic_definition_only(self):
        conn = self.connection_factory()
        conn.execute("INSERT INTO albums (id, name) VALUES (70, 'Static Album')")
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, album_id) VALUES (1, 'one.jpg', 'image', 'one.jpg', 70)"
        )
        conn.commit()
        conn.close()

        created = backend_app.save_smart_collection(
            backend_app.SmartCollectionRequest(
                name="Images from Example",
                filter_data={"type": "image", "domain": "example.com"},
            )
        )
        collection_id = created["id"]

        collections = backend_app.get_smart_collections()["collections"]
        self.assertEqual(len(collections), 1)
        self.assertEqual(collections[0]["name"], "Images from Example")
        self.assertEqual(collections[0]["filter_data"]["domain"], "example.com")

        updated = backend_app.update_smart_collection(
            collection_id,
            backend_app.SmartCollectionUpdateRequest(filter_data={"type": "image", "tags": ["Favorite"]}),
        )
        self.assertEqual(updated["filter_data"]["tags"], ["Favorite"])

        conn = self.connection_factory()
        media = conn.execute("SELECT album_id FROM media_assets WHERE id = 1").fetchone()
        album = conn.execute("SELECT name FROM albums WHERE id = 70").fetchone()
        conn.close()
        self.assertEqual(media["album_id"], 70)
        self.assertEqual(album["name"], "Static Album")

        backend_app.delete_smart_collection(collection_id)
        self.assertEqual(backend_app.get_smart_collections()["collections"], [])

    def test_saved_filters_and_smart_collections_have_separate_surfaces(self):
        backend_app.save_filter(
            backend_app.SaveFilterRequest(name="Profile", filter_data={"type": "video"})
        )
        backend_app.save_smart_collection(
            backend_app.SmartCollectionRequest(name="Collection", filter_data={"type": "image"})
        )

        self.assertEqual([item["name"] for item in backend_app.get_saved_filters()["filters"]], ["Profile"])
        self.assertEqual([item["name"] for item in backend_app.get_smart_collections()["collections"]], ["Collection"])

    def test_smart_collection_rejects_blank_name_and_cross_kind_name_collision(self):
        with self.assertRaises(HTTPException) as ctx:
            backend_app.save_smart_collection(
                backend_app.SmartCollectionRequest(name="   ", filter_data={"type": "image"})
            )
        self.assertEqual(ctx.exception.status_code, 400)

        backend_app.save_filter(
            backend_app.SaveFilterRequest(name="Shared Name", filter_data={"type": "video"})
        )
        with self.assertRaises(HTTPException) as ctx:
            backend_app.save_smart_collection(
                backend_app.SmartCollectionRequest(name="Shared Name", filter_data={"type": "image"})
            )
        self.assertEqual(ctx.exception.status_code, 409)

    def test_malformed_smart_collection_definition_is_safe_to_load(self):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO saved_filters (name, filter_data, kind) VALUES (?, ?, ?)",
            ("Broken Smart Collection", "not-json", backend_app.FILTER_KIND_SMART_COLLECTION),
        )
        conn.commit()
        conn.close()

        result = backend_app.get_smart_collections()
        self.assertEqual(result["collections"][0]["filter_data"], {})

    def test_bulk_metadata_editor_updates_requested_fields_and_typed_custom_fields(self):
        conn = self.connection_factory()
        conn.executemany(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, custom_fields) VALUES (?, ?, 'image', ?, ?)",
            [
                (1, "one.jpg", "one.jpg", json.dumps({"Old": "remove me", "Keep": "one"})),
                (2, "two.jpg", "two.jpg", json.dumps({"Old": "remove me", "Keep": "two"})),
            ],
        )
        conn.execute("INSERT INTO tags (id, name) VALUES (81, 'Remove Me')")
        conn.executemany(
            "INSERT INTO media_tags (media_id, tag_id) VALUES (?, 81)",
            [(1,), (2,)],
        )
        conn.commit()
        conn.close()

        result = backend_app.update_bulk_media_metadata(
            backend_app.BulkMetadataRequest(
                ids=[1, 2, 2, 999],
                album_name="Batch Album",
                studio_name="Batch Studio",
                rating=4,
                is_favorite=True,
                tags_add=["Added"],
                tags_remove=["Remove Me"],
                custom_fields={
                    "Score": {"type": "number", "value": "7.5"},
                    "Verified": {"type": "boolean", "value": "true"},
                },
                custom_fields_remove=["Old"],
            )
        )

        self.assertEqual(result["updated"], [1, 2])
        self.assertEqual(result["missing"], [999])

        conn = self.connection_factory()
        rows = conn.execute(
            """
            SELECT m.id, m.rating, m.is_favorite, a.name AS album_name, s.name AS studio_name, m.custom_fields
            FROM media_assets m
            LEFT JOIN albums a ON a.id = m.album_id
            LEFT JOIN studios s ON s.id = m.studio_id
            ORDER BY m.id
            """
        ).fetchall()
        added_count = conn.execute(
            """
            SELECT COUNT(*)
            FROM media_tags mt
            JOIN tags t ON t.id = mt.tag_id
            WHERE t.name = 'Added'
            """
        ).fetchone()[0]
        removed_count = conn.execute(
            """
            SELECT COUNT(*)
            FROM media_tags mt
            JOIN tags t ON t.id = mt.tag_id
            WHERE t.name = 'Remove Me'
            """
        ).fetchone()[0]
        conn.close()

        self.assertEqual([row["rating"] for row in rows], [4, 4])
        self.assertEqual([row["is_favorite"] for row in rows], [1, 1])
        self.assertEqual([row["album_name"] for row in rows], ["Batch Album", "Batch Album"])
        self.assertEqual([row["studio_name"] for row in rows], ["Batch Studio", "Batch Studio"])
        self.assertEqual(added_count, 2)
        self.assertEqual(removed_count, 0)

        first_fields = json.loads(rows[0]["custom_fields"])
        second_fields = json.loads(rows[1]["custom_fields"])
        self.assertNotIn("Old", first_fields)
        self.assertNotIn("Old", second_fields)
        self.assertEqual(first_fields["Keep"], "one")
        self.assertEqual(second_fields["Keep"], "two")
        self.assertEqual(first_fields["Score"], {"type": "number", "value": 7.5})
        self.assertEqual(first_fields["Verified"], {"type": "boolean", "value": True})

    def test_typed_custom_fields_reject_unknown_types_before_bulk_mutation(self):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, rating) VALUES (1, 'one.jpg', 'image', 'one.jpg', 1)"
        )
        conn.commit()
        conn.close()

        with self.assertRaises(HTTPException) as ctx:
            backend_app.update_bulk_media_metadata(
                backend_app.BulkMetadataRequest(
                    ids=[1],
                    rating=5,
                    custom_fields={"Broken": {"type": "choice", "value": "x"}},
                )
            )
        self.assertEqual(ctx.exception.status_code, 400)

        conn = self.connection_factory()
        rating = conn.execute("SELECT rating FROM media_assets WHERE id = 1").fetchone()["rating"]
        conn.close()
        self.assertEqual(rating, 1)

    def test_bulk_delete_rejects_empty_ids(self):
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(backend_app.enqueue_bulk_delete(backend_app.BulkDeleteRequest(ids=[])))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_bulk_delete_enqueues_one_deduplicated_task(self):
        original_queue = backend_app.global_tasks["queue"]
        original_interactive = backend_app.global_tasks["interactive_queue"]
        backend_app.global_tasks["queue"] = []
        backend_app.global_tasks["interactive_queue"] = []
        try:
            result = asyncio.run(
                backend_app.enqueue_bulk_delete(backend_app.BulkDeleteRequest(ids=[1, 1, 2]))
            )
            self.assertEqual(result["count"], 2)
            # Bulk delete uses the interactive lane, never the heavy serial queue.
            self.assertEqual(backend_app.global_tasks["queue"], [])
            self.assertEqual(len(backend_app.global_tasks["interactive_queue"]), 1)
            queued = backend_app.global_tasks["interactive_queue"][0]
            self.assertEqual(queued["name"], "Delete 2 media files")
            self.assertEqual(queued["args"], [[1, 2]])
            self.assertIs(queued["func"], backend_app.bulk_delete_media_task)
            self.assertEqual(queued["meta"]["lane"], "interactive")
        finally:
            backend_app.global_tasks["queue"] = original_queue
            backend_app.global_tasks["interactive_queue"] = original_interactive

    def test_bulk_delete_task_tracks_child_results_and_progress(self):
        events = []

        async def log_callback(message, progress=None, status="running"):
            events.append((message, progress, status))

        side_effects = [
            {"status": "deleted", "id": 1},
            {"status": "missing", "id": 2},
            OSError("locked"),
        ]
        with patch.object(backend_app, "_delete_media_asset_sync", side_effect=side_effects):
            result = asyncio.run(
                backend_app.bulk_delete_media_task([1, 2, 3], log_callback=log_callback)
            )

        self.assertEqual(result["deleted"], [1])
        self.assertEqual(result["failed"][0], {"id": 2, "error": "Asset not found"})
        self.assertEqual(result["failed"][1], {"id": 3, "error": "locked"})
        self.assertEqual(events[-1][1:], (100, "warning"))
        self.assertIn("1 of 3", events[-1][0])

    def test_interactive_lane_runs_delete_without_touching_the_heavy_queue(self):
        statuses = []

        async def fake_ws_log(msg, progress=None, status="running", task=None):
            statuses.append(status)

        heavy_current = {"id": "heavy", "name": "Heavy scan", "meta": {}}
        heavy_queue = [{"id": "q1", "name": "Warmup"}, {"id": "q2", "name": "Previews"}]
        delete_task = {
            "id": "del",
            "name": "Delete 2 media files",
            "func": backend_app.bulk_delete_media_task,
            "args": [[1, 2]],
            "meta": {"affects_media": True, "lane": "interactive"},
        }
        saved = {
            key: backend_app.global_tasks[key]
            for key in ("queue", "current_task", "active", "interactive_current")
        }
        backend_app.global_tasks.update({
            "queue": list(heavy_queue),
            "current_task": heavy_current,
            "active": 1,
            "interactive_current": delete_task,
        })
        try:
            with patch.object(backend_app, "ws_log", side_effect=fake_ws_log), \
                 patch.object(
                     backend_app,
                     "_delete_media_asset_sync",
                     side_effect=[{"status": "deleted", "id": 1}, {"status": "deleted", "id": 2}],
                 ) as delete_mock:
                asyncio.run(backend_app.run_interactive_task(delete_task))

            self.assertEqual(delete_mock.call_count, 2)
            self.assertEqual(backend_app.global_tasks["queue"], heavy_queue)
            self.assertIs(backend_app.global_tasks["current_task"], heavy_current)
            self.assertEqual(backend_app.global_tasks["active"], 1)
            self.assertIsNone(backend_app.global_tasks["interactive_current"])
            self.assertIn("task_complete", statuses)
            self.assertNotIn("idle", statuses)
            self.assertNotIn("running", statuses)
        finally:
            backend_app.global_tasks.update(saved)

    def test_bulk_delete_stops_before_first_delete_when_cancelled(self):
        with patch.object(backend_app, "_delete_media_asset_sync") as delete_mock:
            result = asyncio.run(
                backend_app.bulk_delete_media_task([1, 2], cancel_requested=lambda: True)
            )
        delete_mock.assert_not_called()
        self.assertEqual(result, {"deleted": [], "failed": []})


if __name__ == "__main__":
    unittest.main()
