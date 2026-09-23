import asyncio
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import app as backend_app
import database
import scanner


class SourcesManagerTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.db_path = self.root / "sources-manager.db"
        self.db_patch = patch.object(database, "DB_NAME", str(self.db_path))
        self.db_patch.start()
        database.init_db()

    def tearDown(self):
        self.db_patch.stop()
        self.tempdir.cleanup()

    def _insert_asset(self, file_path: Path, *, managed: bool = False, file_type: str = "image") -> int:
        conn = database.get_db_connection()
        try:
            cursor = conn.execute(
                "INSERT INTO media_assets (file_path, file_type, file_name) VALUES (?, ?, ?)",
                (str(file_path), file_type, file_path.name),
            )
            media_id = cursor.lastrowid
            if managed:
                database.mark_media_source_managed(conn, media_id)
            conn.commit()
            return media_id
        finally:
            conn.close()

    def _insert_source(
        self,
        source_path: Path,
        *,
        is_active: bool = True,
        include_subfolders: bool = True,
    ) -> int:
        conn = database.get_db_connection()
        try:
            cursor = conn.execute(
                """
                INSERT INTO scan_locations
                    (path, images_enabled, videos_enabled, is_active, include_subfolders)
                VALUES (?, 1, 1, ?, ?)
                """,
                (
                    str(source_path),
                    1 if is_active else 0,
                    1 if include_subfolders else 0,
                ),
            )
            conn.commit()
            return cursor.lastrowid
        finally:
            conn.close()

    def _asset_exists(self, media_id: int) -> bool:
        conn = database.get_db_connection()
        try:
            return conn.execute(
                "SELECT 1 FROM media_assets WHERE id = ?", (media_id,)
            ).fetchone() is not None
        finally:
            conn.close()

    def _is_source_managed(self, media_id: int) -> bool:
        conn = database.get_db_connection()
        try:
            return conn.execute(
                "SELECT 1 FROM media_source_membership WHERE media_id = ?", (media_id,)
            ).fetchone() is not None
        finally:
            conn.close()

    def test_clean_ghosts_only_removes_source_managed_media(self):
        source = self.root / "library"
        source.mkdir()
        scanned_file = source / "scanned.jpg"
        scanned_file.write_bytes(b"source")

        imported_dir = self.root / "data" / "avatars"
        imported_dir.mkdir(parents=True)
        imported_file = imported_dir / "avatar.png"
        imported_file.write_bytes(b"imported")

        source_id = self._insert_source(source)
        scanned_id = self._insert_asset(scanned_file, managed=True)
        imported_id = self._insert_asset(imported_file, managed=False)

        # Simulate "Remove Source" + "Keep indexed media". Clean Ghosts should
        # later sweep only the record that actually came from Sources Manager.
        conn = database.get_db_connection()
        conn.execute("DELETE FROM scan_locations WHERE id = ?", (source_id,))
        conn.commit()
        conn.close()

        with patch.object(scanner, "remove_media_cache"):
            result = asyncio.run(scanner.run_clean_ghosts())

        self.assertEqual(result, {"removed": 1, "unmanaged": 1, "missing": 0})
        self.assertFalse(self._asset_exists(scanned_id))
        self.assertTrue(self._asset_exists(imported_id))
        self.assertTrue(imported_file.exists())

    def test_clean_ghosts_preserves_managed_media_when_source_is_unreachable(self):
        source = self.root / "offline-drive"
        source.mkdir()
        media_path = source / "offline.jpg"
        media_path.write_bytes(b"media")
        self._insert_source(source)
        media_id = self._insert_asset(media_path, managed=True)

        media_path.unlink()
        source.rmdir()

        with patch.object(scanner, "remove_media_cache"):
            result = asyncio.run(scanner.run_clean_ghosts())

        self.assertEqual(result["removed"], 0)
        self.assertTrue(self._asset_exists(media_id))

    def test_clean_ghosts_removes_missing_file_from_reachable_source_only(self):
        source = self.root / "library"
        source.mkdir()
        missing_managed = source / "missing.jpg"
        missing_imported = self.root / "generated" / "missing-avatar.png"

        self._insert_source(source)
        managed_id = self._insert_asset(missing_managed, managed=True)
        imported_id = self._insert_asset(missing_imported, managed=False)

        with patch.object(scanner, "remove_media_cache"):
            result = asyncio.run(scanner.run_clean_ghosts())

        self.assertEqual(result, {"removed": 1, "unmanaged": 0, "missing": 1})
        self.assertFalse(self._asset_exists(managed_id))
        self.assertTrue(self._asset_exists(imported_id))

    def test_membership_migration_backfills_only_assets_under_configured_sources(self):
        source = self.root / "library"
        source.mkdir()
        inside = source / "legacy.jpg"
        outside = self.root / "data" / "avatars" / "legacy-avatar.png"
        outside.parent.mkdir(parents=True)
        inside.write_bytes(b"legacy")
        outside.write_bytes(b"avatar")

        source_id = self._insert_source(source)
        inside_id = self._insert_asset(inside)
        outside_id = self._insert_asset(outside)

        conn = database.get_db_connection()
        conn.execute("DROP TABLE media_source_membership")
        conn.commit()
        conn.close()

        database.init_db()

        self.assertTrue(self._is_source_managed(inside_id))
        self.assertFalse(self._is_source_managed(outside_id))

        conn = database.get_db_connection()
        source_row = conn.execute(
            "SELECT path FROM scan_locations WHERE id = ?", (source_id,)
        ).fetchone()
        conn.close()
        self.assertEqual(source_row["path"], str(source))

    def test_scan_marks_preexisting_asset_as_source_managed(self):
        source = self.root / "library"
        source.mkdir()
        media_file = source / "known.jpg"
        media_file.write_bytes(b"known")
        self._insert_source(source)
        media_id = self._insert_asset(media_file)
        self.assertFalse(self._is_source_managed(media_id))

        asyncio.run(scanner.run_global_scan())

        self.assertTrue(self._is_source_managed(media_id))

    def test_single_source_scan_only_indexes_requested_source(self):
        first = self.root / "first"
        second = self.root / "second"
        first.mkdir()
        second.mkdir()
        (first / "first.jpg").write_bytes(b"first")
        (second / "second.jpg").write_bytes(b"second")
        first_id = self._insert_source(first)
        self._insert_source(second)

        with patch.object(scanner, "_get_file_metadata", return_value=(5, 0, "1x1", 0)), \
             patch("rule_engine.apply_rules", side_effect=lambda item, scope="Global": item):
            count = asyncio.run(scanner.run_source_scan(first_id))

        self.assertEqual(count, 1)
        conn = database.get_db_connection()
        try:
            names = {
                row["file_name"]
                for row in conn.execute("SELECT file_name FROM media_assets").fetchall()
            }
        finally:
            conn.close()
        self.assertEqual(names, {"first.jpg"})

    def test_source_scan_respects_include_subfolders_toggle(self):
        source = self.root / "library"
        nested = source / "nested"
        nested.mkdir(parents=True)
        (source / "root.jpg").write_bytes(b"root")
        (nested / "nested.jpg").write_bytes(b"nested")
        source_id = self._insert_source(source, include_subfolders=False)

        with patch.object(scanner, "_get_file_metadata", return_value=(5, 0, "1x1", 0)), \
             patch("rule_engine.apply_rules", side_effect=lambda item, scope="Global": item):
            first_count = asyncio.run(scanner.run_source_scan(source_id))

            conn = database.get_db_connection()
            try:
                first_names = {
                    row["file_name"]
                    for row in conn.execute("SELECT file_name FROM media_assets").fetchall()
                }
                conn.execute(
                    "UPDATE scan_locations SET include_subfolders = 1 WHERE id = ?",
                    (source_id,),
                )
                conn.commit()
            finally:
                conn.close()

            second_count = asyncio.run(scanner.run_source_scan(source_id))

        self.assertEqual(first_count, 1)
        self.assertEqual(first_names, {"root.jpg"})
        self.assertEqual(second_count, 1)
        conn = database.get_db_connection()
        try:
            final_names = {
                row["file_name"]
                for row in conn.execute("SELECT file_name FROM media_assets").fetchall()
            }
        finally:
            conn.close()
        self.assertEqual(final_names, {"root.jpg", "nested.jpg"})

    def test_remove_source_with_media_cleanup_only_removes_source_managed_records(self):
        source = self.root / "library"
        source.mkdir()
        scanned_file = source / "scanned.jpg"
        imported_file = source / "tool-owned.png"
        scanned_file.write_bytes(b"source")
        imported_file.write_bytes(b"tool")

        source_id = self._insert_source(source)
        scanned_id = self._insert_asset(scanned_file, managed=True)
        imported_id = self._insert_asset(imported_file, managed=False)

        with patch.object(backend_app, "remove_media_cache"):
            result = backend_app.delete_scan_location(source_id, remove_media=True)

        self.assertEqual(result["removed_media_records"], 1)
        self.assertFalse(self._asset_exists(scanned_id))
        self.assertTrue(self._asset_exists(imported_id))
        self.assertTrue(scanned_file.exists())
        self.assertTrue(imported_file.exists())

    def test_source_update_validates_path_change_but_allows_disabling_offline_source(self):
        source = self.root / "library"
        source.mkdir()
        source_id = self._insert_source(source)
        source.rmdir()

        result = backend_app.update_scan_location(
            source_id,
            backend_app.ScanLocationUpdate(
                path=str(source),
                images_enabled=True,
                videos_enabled=True,
                is_active=False,
                include_subfolders=False,
            ),
        )
        self.assertEqual(result["path"], os.path.abspath(source))

        conn = database.get_db_connection()
        try:
            updated = conn.execute(
                "SELECT include_subfolders FROM scan_locations WHERE id = ?",
                (source_id,),
            ).fetchone()
        finally:
            conn.close()
        self.assertEqual(updated["include_subfolders"], 0)

        with self.assertRaises(HTTPException) as missing:
            backend_app.update_scan_location(
                source_id,
                backend_app.ScanLocationUpdate(path=str(self.root / "different-missing")),
            )
        self.assertEqual(missing.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
