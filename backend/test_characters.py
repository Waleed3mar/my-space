import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from PIL import Image
from pydantic import ValidationError

import app as backend_app
import scanner


class CharacterTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "characters.db"
        conn = sqlite3.connect(self.db_path)
        conn.executescript(
            """
            PRAGMA foreign_keys=ON;

            CREATE TABLE media_assets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_path TEXT UNIQUE NOT NULL,
                file_type TEXT NOT NULL,
                file_name TEXT NOT NULL,
                album_id INTEGER,
                width INTEGER,
                height INTEGER,
                is_hidden INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE albums (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                is_active INTEGER DEFAULT 1
            );

            CREATE TABLE characters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                alias TEXT,
                bio TEXT,
                age INTEGER,
                nationality TEXT,
                gender TEXT,
                race TEXT,
                avatar_id INTEGER,
                secondary_id INTEGER,
                banner_id INTEGER,
                rating INTEGER DEFAULT 0,
                tags TEXT DEFAULT '[]',
                custom_fields TEXT DEFAULT '{}',
                root_folder TEXT,
                favorite INTEGER NOT NULL DEFAULT 0,
                hidden INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT,
                FOREIGN KEY(avatar_id) REFERENCES media_assets(id),
                FOREIGN KEY(secondary_id) REFERENCES media_assets(id),
                FOREIGN KEY(banner_id) REFERENCES media_assets(id)
            );

            CREATE TABLE character_media (
                character_id INTEGER NOT NULL,
                media_asset_id INTEGER NOT NULL,
                linked_at TEXT,
                PRIMARY KEY (character_id, media_asset_id),
                FOREIGN KEY(character_id) REFERENCES characters(id),
                FOREIGN KEY(media_asset_id) REFERENCES media_assets(id)
            );

            CREATE TABLE character_visual_detail_groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                is_system INTEGER NOT NULL DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO character_visual_detail_groups (id, name, is_system) VALUES (1, 'General', 1);

            CREATE TABLE character_visual_details (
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
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE,
                FOREIGN KEY(media_asset_id) REFERENCES media_assets(id) ON DELETE CASCADE,
                FOREIGN KEY(group_id) REFERENCES character_visual_detail_groups(id)
            );

            CREATE TABLE character_featured_media (
                character_id INTEGER NOT NULL,
                media_asset_id INTEGER NOT NULL,
                position INTEGER NOT NULL DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (character_id, media_asset_id)
            );

            CREATE TABLE character_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                character_id INTEGER NOT NULL,
                body TEXT NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE character_relations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                character_id INTEGER NOT NULL,
                related_character_id INTEGER NOT NULL,
                relation_type TEXT NOT NULL DEFAULT 'Related',
                note TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(character_id, related_character_id, relation_type)
            );

            CREATE TABLE character_collections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                color TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE character_collection_members (
                collection_id INTEGER NOT NULL,
                character_id INTEGER NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (collection_id, character_id)
            );

            CREATE TABLE character_external_identities (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                character_id INTEGER NOT NULL,
                provider_id TEXT NOT NULL,
                external_id TEXT,
                source_url TEXT,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                last_synced_at TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(character_id, provider_id),
                UNIQUE(provider_id, external_id)
            );

            CREATE TABLE tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1
            );

            CREATE TABLE media_tags (
                media_id INTEGER NOT NULL,
                tag_id INTEGER NOT NULL,
                PRIMARY KEY (media_id, tag_id),
                FOREIGN KEY(media_id) REFERENCES media_assets(id),
                FOREIGN KEY(tag_id) REFERENCES tags(id)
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

    def add_media(self, media_id, file_type="image", width=800, height=600):
        suffix = ".jpg" if file_type == "image" else ".mp4"
        media_path = Path(self.tempdir.name) / f"{media_id}{suffix}"
        if file_type == "image":
            Image.new("RGB", (width, height), (80, 120, 160)).save(media_path, format="JPEG")
        else:
            media_path.write_bytes(b"test-media")
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, width, height) VALUES (?, ?, ?, ?, ?, ?)",
            (media_id, str(media_path), file_type, media_path.name, width, height),
        )
        conn.commit()
        conn.close()

    def create_character(self, name="Alice", **kwargs):
        result = backend_app.create_character(backend_app.CharacterCreate(name=name, **kwargs))
        return result["id"]

    def test_create_normalizes_name_and_rejects_case_insensitive_duplicate(self):
        char_id = self.create_character("  Alice  ")
        conn = self.connection_factory()
        row = conn.execute("SELECT name FROM characters WHERE id = ?", (char_id,)).fetchone()
        conn.close()
        self.assertEqual(row["name"], "Alice")

        with self.assertRaises(HTTPException) as ctx:
            self.create_character("alice")
        self.assertEqual(ctx.exception.status_code, 409)

    def test_create_validates_media_references_json_and_numeric_bounds(self):
        self.add_media(1, file_type="video")

        with self.assertRaises(HTTPException) as ctx:
            self.create_character("Missing Avatar", avatar_id=999)
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            self.create_character("Video Avatar", avatar_id=1)
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            self.create_character("Bad JSON", tags="{")
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(ValidationError):
            backend_app.CharacterCreate(name="Bad Rating", rating=6)
        with self.assertRaises(ValidationError):
            backend_app.CharacterCreate(name="Bad Age", age=-1)

    def test_update_rejects_unknown_fields_missing_character_and_duplicate_name(self):
        first_id = self.create_character("First")
        second_id = self.create_character("Second")

        with self.assertRaises(HTTPException) as ctx:
            backend_app.update_character(first_id, {"not_a_column": "x"})
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.update_character(999, {"alias": "Ghost"})
        self.assertEqual(ctx.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.update_character(second_id, {"name": " first "})
        self.assertEqual(ctx.exception.status_code, 409)

    def test_add_media_validates_ids_deduplicates_request_and_counts_new_links(self):
        char_id = self.create_character("Linked")
        self.add_media(10)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.add_character_media(999, backend_app.AddMediaRequest(media_ids=[10]))
        self.assertEqual(ctx.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[999]))
        self.assertEqual(ctx.exception.status_code, 404)

        result = backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[10, 10]))
        self.assertEqual(result["added"], 1)
        result = backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[10]))
        self.assertEqual(result["added"], 0)

        conn = self.connection_factory()
        link_count = conn.execute("SELECT COUNT(*) FROM character_media WHERE character_id = ?", (char_id,)).fetchone()[0]
        legacy_tag_count = conn.execute("SELECT COUNT(*) FROM tags WHERE name = ?", ("Linked",)).fetchone()[0]
        conn.close()
        self.assertEqual(link_count, 1)
        self.assertEqual(legacy_tag_count, 0)

    def test_character_media_writers_set_linked_at_on_legacy_schema_without_default(self):
        char_id = self.create_character("Legacy Link Timestamp")
        self.add_media(11)

        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[11]))

        conn = self.connection_factory()
        linked_at = conn.execute(
            "SELECT linked_at FROM character_media WHERE character_id = ? AND media_asset_id = ?",
            (char_id, 11),
        ).fetchone()["linked_at"]
        conn.close()
        self.assertIsNotNone(linked_at)

    def test_metadata_import_rolls_back_character_update_when_identity_conflicts(self):
        first_id = self.create_character("Identity Owner")
        second_id = self.create_character("Original Name")
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO character_external_identities "
            "(character_id, provider_id, external_id) VALUES (?, 'provider.test', 'shared-id')",
            (first_id,),
        )
        conn.commit()
        conn.close()

        request = backend_app.PerformerMetadataImportRequest(
            provider_id="provider.test",
            character_id=second_id,
            candidate={"name": "Should Roll Back", "external_id": "shared-id"},
            fields=["name"],
        )
        with patch.object(backend_app, "_metadata_scraper", return_value=object()):
            with self.assertRaises(HTTPException) as ctx:
                backend_app.import_performer_metadata(request)
        self.assertEqual(ctx.exception.status_code, 409)

        conn = self.connection_factory()
        persisted = conn.execute("SELECT name FROM characters WHERE id = ?", (second_id,)).fetchone()
        conn.close()
        self.assertEqual(persisted["name"], "Original Name")

    def test_remove_media_and_delete_character_report_missing_links_and_cleanup(self):
        char_id = self.create_character("Cleanup")
        self.add_media(20)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.remove_character_media(char_id, 20)
        self.assertEqual(ctx.exception.status_code, 404)

        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[20]))
        backend_app.remove_character_media(char_id, 20)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.remove_character_media(char_id, 20)
        self.assertEqual(ctx.exception.status_code, 404)

        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[20]))
        backend_app.delete_character(char_id)
        conn = self.connection_factory()
        link_count = conn.execute("SELECT COUNT(*) FROM character_media WHERE character_id = ?", (char_id,)).fetchone()[0]
        char_count = conn.execute("SELECT COUNT(*) FROM characters WHERE id = ?", (char_id,)).fetchone()[0]
        conn.close()
        self.assertEqual(link_count, 0)
        self.assertEqual(char_count, 0)

    def test_get_character_media_uses_relationship_as_source_of_truth(self):
        char_id = self.create_character("Source")
        self.add_media(30)
        self.add_media(31)
        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[30]))

        linked = backend_app.get_character_media(char_id)
        self.assertEqual([item["id"] for item in linked], [30])

        with self.assertRaises(HTTPException) as ctx:
            backend_app.get_character_media(999)
        self.assertEqual(ctx.exception.status_code, 404)

    def test_get_character_media_includes_derivative_versions(self):
        root = Path(self.tempdir.name)
        thumbs = root / "thumbs"
        previews = root / "previews"
        thumbs.mkdir()
        previews.mkdir()
        char_id = self.create_character("Versions")
        self.add_media(40)
        self.add_media(41)
        conn = self.connection_factory()
        conn.execute("UPDATE media_assets SET file_path = ? WHERE id = 41", (str(root / "missing-source.jpg"),))
        conn.commit()
        conn.close()
        thumb = thumbs / "40.webp"
        thumb.write_bytes(b"thumb")
        source_mtime = (root / "40.jpg").stat().st_mtime_ns
        os.utime(thumb, ns=(source_mtime + 1_000_000_000, source_mtime + 1_000_000_000))
        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[40, 41]))

        with patch.object(scanner, "THUMBNAILS_DIR", str(thumbs)), patch.object(scanner, "PREVIEWS_DIR", str(previews)):
            linked = backend_app.get_character_media(char_id)

        by_id = {item["id"]: item for item in linked}
        self.assertEqual(set(by_id), {40, 41})
        for item in linked:
            for key in ("tag_list", "character_list", "album_name", "linked_at", "file_name", "file_path"):
                self.assertIn(key, item)
        self.assertIsNotNone(by_id[40]["thumbnail_version"])
        self.assertTrue(by_id[40]["source_available"])
        self.assertIsNone(by_id[41]["thumbnail_version"])
        self.assertFalse(by_id[41]["source_available"])

    def test_related_media_scores_relationships_and_returns_viewer_context(self):
        char_id = self.create_character("Related")
        self.add_media(32)
        self.add_media(33)
        self.add_media(34)
        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[32, 33]))

        conn = self.connection_factory()
        conn.execute("INSERT INTO tags (id, name, is_active) VALUES (1, 'Blue', 1)")
        conn.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (32, 1)")
        conn.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (34, 1)")
        conn.commit()
        conn.close()

        related = backend_app.get_related_media(32)
        self.assertEqual([item["id"] for item in related[:2]], [33, 34])
        self.assertEqual(related[0]["match_score"], 5)
        self.assertEqual(related[1]["match_score"], 2)
        self.assertIn("Related", related[0]["character_list"])
        self.assertIn("Blue", related[1]["tag_list"])

        conn = self.connection_factory()
        conn.execute("UPDATE media_assets SET is_hidden = 1 WHERE id = 33")
        conn.commit()
        conn.close()

        visible_only = backend_app.get_related_media(32)
        self.assertNotIn(33, [item["id"] for item in visible_only])

        with_hidden = backend_app.get_related_media(32, include_hidden=True)
        self.assertIn(33, [item["id"] for item in with_hidden])

        reciprocal = backend_app.get_related_media(33, include_hidden=True)
        self.assertIn(32, [item["id"] for item in reciprocal])

    def test_character_flags_and_timestamps_are_persisted(self):
        char_id = self.create_character("Flags", favorite=True)
        row = backend_app.get_character(char_id)
        self.assertEqual(row["favorite"], 1)
        self.assertEqual(row["hidden"], 0)
        self.assertIsNotNone(row["updated_at"])

        backend_app.update_character(char_id, {"hidden": True, "archived": True})
        row = backend_app.get_character(char_id)
        self.assertEqual(row["hidden"], 1)
        self.assertEqual(row["archived"], 1)

    def test_visual_details_round_trip_auto_links_media_and_validates_crop(self):
        char_id = self.create_character("Reference")
        self.add_media(35, file_type="image", width=1600, height=1200)
        self.add_media(36, file_type="video", width=1280, height=720)

        group = backend_app.create_character_visual_detail_group(
            backend_app.CharacterVisualDetailGroupCreate(name="Face")
        )

        created = backend_app.create_character_visual_detail(
            char_id,
            backend_app.CharacterVisualDetailCreate(
                media_id=35,
                label=" Left Hand ",
                group_id=group["id"],
                shape="circle",
                crop_x=0.10,
                crop_y=0.20,
                crop_width=0.30,
                crop_height=0.40,
            ),
        )
        self.assertEqual(created["label"], "Left Hand")
        self.assertEqual(created["media_asset_id"], 35)
        self.assertEqual(created["group_name"], "Face")
        self.assertEqual(created["shape"], "circle")
        self.assertTrue(Path(backend_app._visual_detail_png_path(created["id"])).is_file())

        conn = self.connection_factory()
        link_count = conn.execute(
            "SELECT COUNT(*) FROM character_media WHERE character_id = ? AND media_asset_id = ?",
            (char_id, 35),
        ).fetchone()[0]
        conn.close()
        self.assertEqual(link_count, 1)

        details = backend_app.get_character_visual_details(char_id)
        self.assertEqual([item["id"] for item in details], [created["id"]])
        self.assertEqual(details[0]["media_width"], 1600)
        self.assertTrue(details[0]["source_available"])

        updated = backend_app.update_character_visual_detail(
            char_id,
            created["id"],
            backend_app.CharacterVisualDetailCreate(
                media_id=35,
                label="Hand",
                group_id=group["id"],
                shape="square",
                crop_x=0.25,
                crop_y=0.25,
                crop_width=0.25,
                crop_height=0.25,
                note="front view",
            ),
        )
        self.assertEqual(updated["label"], "Hand")
        self.assertEqual(updated["note"], "front view")
        self.assertEqual(updated["shape"], "square")
        image_response = backend_app.serve_character_visual_detail_png(char_id, created["id"])
        self.assertTrue(Path(image_response.path).is_file())

        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_character_visual_detail(
                char_id,
                backend_app.CharacterVisualDetailCreate(
                    media_id=35,
                    label="Bad crop",
                    crop_x=0.8,
                    crop_y=0.1,
                    crop_width=0.4,
                    crop_height=0.2,
                ),
            )
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_character_visual_detail(
                char_id,
                backend_app.CharacterVisualDetailCreate(
                    media_id=36,
                    label="Video",
                    crop_x=0,
                    crop_y=0,
                    crop_width=1,
                    crop_height=1,
                ),
            )
        self.assertEqual(ctx.exception.status_code, 400)

        missing_path = Path(self.tempdir.name) / "35.jpg"
        missing_path.unlink()
        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_character_visual_detail(
                char_id,
                backend_app.CharacterVisualDetailCreate(
                    media_id=35,
                    label="Missing source",
                    crop_x=0,
                    crop_y=0,
                    crop_width=1,
                    crop_height=1,
                ),
            )
        self.assertEqual(ctx.exception.status_code, 409)

        backend_app.delete_character_visual_detail(char_id, created["id"])
        self.assertEqual(backend_app.get_character_visual_details(char_id), [])

    def test_visual_detail_groups_keep_general_as_default_and_rehome_references(self):
        char_id = self.create_character("Grouped Reference")
        self.add_media(37, file_type="image", width=1000, height=1000)

        groups = backend_app.get_character_visual_detail_groups()
        self.assertEqual(groups[0]["name"], "General")
        self.assertEqual(groups[0]["is_system"], 1)

        group = backend_app.create_character_visual_detail_group(
            backend_app.CharacterVisualDetailGroupCreate(name="Hands")
        )
        detail = backend_app.create_character_visual_detail(
            char_id,
            backend_app.CharacterVisualDetailCreate(
                media_id=37,
                label="Left hand",
                group_id=group["id"],
                shape="square",
                crop_x=0.1,
                crop_y=0.1,
                crop_width=0.5,
                crop_height=0.5,
            ),
        )
        self.assertEqual(detail["group_name"], "Hands")

        backend_app.delete_character_visual_detail_group(group["id"])
        moved = backend_app.get_character_visual_details(char_id)
        self.assertEqual(moved[0]["group_id"], 1)
        self.assertEqual(moved[0]["group_name"], "General")

        with self.assertRaises(HTTPException) as ctx:
            backend_app.delete_character_visual_detail_group(1)
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_character_visual_detail(
                char_id,
                backend_app.CharacterVisualDetailCreate(
                    media_id=37,
                    label="Bad shape",
                    shape="triangle",
                    crop_x=0,
                    crop_y=0,
                    crop_width=0.5,
                    crop_height=0.5,
                ),
            )
        self.assertEqual(ctx.exception.status_code, 400)

    def test_featured_media_requires_linked_media_and_preserves_order(self):
        char_id = self.create_character("Featured")
        for media_id in range(40, 47):
            self.add_media(media_id)
        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[40, 41, 42]))

        with self.assertRaises(HTTPException) as ctx:
            backend_app.set_character_featured_media(char_id, backend_app.FeaturedMediaRequest(media_ids=[40, 46]))
        self.assertEqual(ctx.exception.status_code, 400)

        result = backend_app.set_character_featured_media(char_id, backend_app.FeaturedMediaRequest(media_ids=[42, 40, 41]))
        self.assertEqual(result["media_ids"], [42, 40, 41])
        featured = backend_app.get_character_featured_media(char_id)
        self.assertEqual([item["id"] for item in featured], [42, 40, 41])

        with self.assertRaises(HTTPException) as ctx:
            backend_app.set_character_featured_media(char_id, backend_app.FeaturedMediaRequest(media_ids=list(range(40, 47))))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_notes_relations_and_collections_round_trip(self):
        first_id = self.create_character("First Profile")
        second_id = self.create_character("Second Profile")

        note = backend_app.create_character_note(first_id, backend_app.CharacterNoteCreate(body="First note"))
        backend_app.update_character_note(first_id, note["id"], backend_app.CharacterNoteCreate(body="Updated note"))
        notes = backend_app.get_character_notes(first_id)
        self.assertEqual(notes[0]["body"], "Updated note")

        relation = backend_app.create_character_relation(
            first_id,
            backend_app.CharacterRelationCreate(related_character_id=second_id, relation_type="Friend"),
        )
        self.assertEqual(backend_app.get_character_relations(second_id)[0]["other_character_id"], first_id)

        collection = backend_app.create_character_collection(backend_app.CharacterCollectionCreate(name="Favorites"))
        backend_app.add_character_to_collection(collection["id"], first_id)
        collections = backend_app.get_character_collections()
        self.assertEqual(collections[0]["character_ids"], [first_id])

        backend_app.delete_character_relation(first_id, relation["id"])
        backend_app.delete_character_note(first_id, note["id"])
        backend_app.remove_character_from_collection(collection["id"], first_id)
        self.assertEqual(backend_app.get_character_relations(first_id), [])
        self.assertEqual(backend_app.get_character_notes(first_id), [])

    def test_activity_uses_real_persisted_events(self):
        char_id = self.create_character("Timeline")
        self.add_media(50)
        backend_app.add_character_media(char_id, backend_app.AddMediaRequest(media_ids=[50]))
        backend_app.create_character_note(char_id, backend_app.CharacterNoteCreate(body="Timeline note"))
        activity = backend_app.get_character_activity(char_id)
        event_types = {item["type"] for item in activity}
        self.assertIn("created", event_types)
        self.assertIn("media_linked", event_types)
        self.assertIn("note", event_types)


if __name__ == "__main__":
    unittest.main()
