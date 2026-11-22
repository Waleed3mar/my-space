import asyncio
import io
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, UploadFile

import app as backend_app
import mod_engine


class DesktopModsTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.original_tasks = dict(backend_app.global_tasks)
        backend_app.global_tasks.update({
            "queue": [],
            "active": 0,
            "max_concurrent": 1,
            "is_paused": False,
            "current_task": None,
            "kill_current": False,
        })
        self.rules_patch = patch.object(
            backend_app,
            "load_rules",
            return_value={"games": {"Test Game": {"root_path": self.tempdir.name, "rules": []}}},
        )
        self.rules_patch.start()

    def tearDown(self):
        self.rules_patch.stop()
        backend_app.global_tasks.clear()
        backend_app.global_tasks.update(self.original_tasks)
        self.tempdir.cleanup()

    def test_local_install_validates_before_queueing(self):
        archive = Path(self.tempdir.name) / "mod.zip"
        archive.write_bytes(b"archive")

        with self.assertRaises(HTTPException) as bad_game:
            backend_app.install_mod(
                backend_app.InstallModRequest(file_path=str(archive), game="Missing Game")
            )
        self.assertEqual(bad_game.exception.status_code, 400)
        self.assertEqual(backend_app.global_tasks["queue"], [])

        with self.assertRaises(HTTPException) as bad_path:
            backend_app.install_mod(
                backend_app.InstallModRequest(
                    file_path=str(Path(self.tempdir.name) / "missing.zip"),
                    game="Test Game",
                )
            )
        self.assertEqual(bad_path.exception.status_code, 400)
        self.assertEqual(backend_app.global_tasks["queue"], [])

    def test_local_install_uses_shared_task_queue(self):
        archive = Path(self.tempdir.name) / "mod.zip"
        archive.write_bytes(b"archive")

        result = backend_app.install_mod(
            backend_app.InstallModRequest(file_path=str(archive), game="Test Game")
        )

        self.assertEqual(result["status"], "enqueued")
        self.assertEqual(len(backend_app.global_tasks["queue"]), 1)
        queued = backend_app.global_tasks["queue"][0]
        self.assertIs(queued["func"], backend_app.run_mod_install_task)
        self.assertEqual(queued["args"], [os.path.abspath(str(archive)), "Test Game", None])

    def test_browser_upload_is_queued_and_cleaned_after_install(self):
        upload = UploadFile(filename="browser-mod.zip", file=io.BytesIO(b"uploaded archive"))
        result = asyncio.run(backend_app.install_mod_upload(game="Test Game", file=upload))

        self.assertEqual(result["status"], "enqueued")
        queued = backend_app.global_tasks["queue"][0]
        uploaded_path, game, cleanup_dir = queued["args"]
        self.assertEqual(game, "Test Game")
        self.assertTrue(os.path.isfile(uploaded_path))
        self.assertTrue(os.path.isdir(cleanup_dir))

        fake_result = {
            "installed": True,
            "message": "installed",
            "mod_id": 1,
            "mod_name": "browser-mod.zip",
            "mod_type": "Test",
            "install_path": str(Path(self.tempdir.name) / "installed"),
        }
        with patch.object(backend_app, "install_mod_wrapper", return_value=fake_result):
            completed = asyncio.run(queued["func"](*queued["args"]))

        self.assertEqual(completed, fake_result)
        self.assertFalse(os.path.exists(cleanup_dir))

    def test_queued_install_surfaces_failure_and_still_cleans_upload(self):
        cleanup_dir = tempfile.mkdtemp(prefix="my-space-mod-test-", dir=self.tempdir.name)
        archive = Path(cleanup_dir) / "bad.zip"
        archive.write_bytes(b"bad")

        with patch.object(backend_app, "install_mod_wrapper", side_effect=RuntimeError("install failed")):
            with self.assertRaisesRegex(RuntimeError, "install failed"):
                asyncio.run(
                    backend_app.run_mod_install_task(str(archive), "Test Game", cleanup_dir)
                )

        self.assertFalse(os.path.exists(cleanup_dir))

    def test_replacement_restores_previous_destination_when_recording_fails(self):
        game_root = Path(self.tempdir.name) / "game"
        previous = game_root / "Data" / "Meshes" / "Actors" / "body"
        previous.mkdir(parents=True)
        (previous / "old.txt").write_text("old", encoding="utf-8")
        archive = Path(self.tempdir.name) / "replacement.zip"
        archive.write_bytes(b"archive")

        rules = {
            "games": {
                "Test Game": {
                    "root_path": str(game_root),
                    "rules": [{
                        "contains_folder": "scripts/body",
                        "type": "Animation",
                        "target": "Data/Meshes/Actors",
                    }],
                }
            }
        }

        def fake_extract(_archive, outdir):
            incoming = Path(outdir) / "scripts" / "body"
            incoming.mkdir(parents=True)
            (incoming / "new.txt").write_text("new", encoding="utf-8")

        with patch.object(mod_engine, "load_rules", return_value=rules), \
             patch.object(mod_engine.patoolib, "extract_archive", side_effect=fake_extract), \
             patch.object(mod_engine, "get_db_connection", side_effect=RuntimeError("db unavailable")):
            with self.assertRaisesRegex(RuntimeError, "db unavailable"):
                mod_engine.process_mod_file(str(archive), "Test Game", return_details=True)

        self.assertTrue((previous / "old.txt").exists())
        self.assertFalse((previous / "new.txt").exists())

    def test_fresh_install_is_removed_when_recording_fails(self):
        game_root = Path(self.tempdir.name) / "fresh-game"
        archive = Path(self.tempdir.name) / "fresh.zip"
        archive.write_bytes(b"archive")
        destination = game_root / "Data" / "Meshes" / "Actors" / "body"

        rules = {
            "games": {
                "Test Game": {
                    "root_path": str(game_root),
                    "rules": [{
                        "contains_folder": "scripts/body",
                        "type": "Animation",
                        "target": "Data/Meshes/Actors",
                    }],
                }
            }
        }

        def fake_extract(_archive, outdir):
            incoming = Path(outdir) / "scripts" / "body"
            incoming.mkdir(parents=True)
            (incoming / "new.txt").write_text("new", encoding="utf-8")

        with patch.object(mod_engine, "load_rules", return_value=rules), \
             patch.object(mod_engine.patoolib, "extract_archive", side_effect=fake_extract), \
             patch.object(mod_engine, "get_db_connection", side_effect=RuntimeError("db unavailable")):
            with self.assertRaisesRegex(RuntimeError, "db unavailable"):
                mod_engine.process_mod_file(str(archive), "Test Game", return_details=True)

        self.assertFalse(destination.exists())

    def test_media_source_requires_a_real_folder_and_persists_normalized_path(self):
        source_db = Path(self.tempdir.name) / "sources.db"

        def source_connection():
            conn = sqlite3.connect(source_db)
            conn.row_factory = sqlite3.Row
            return conn

        conn = source_connection()
        conn.execute(
            """
            CREATE TABLE scan_locations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                images_enabled INTEGER DEFAULT 1,
                videos_enabled INTEGER DEFAULT 1,
                is_active INTEGER DEFAULT 1,
                include_subfolders INTEGER NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.commit()
        conn.close()

        media_folder = Path(self.tempdir.name) / "media"
        media_folder.mkdir()
        with patch.object(backend_app, "get_db_connection", side_effect=source_connection):
            result = backend_app.add_scan_location(
                backend_app.ScanLocationUpdate(path=str(media_folder))
            )
            self.assertEqual(result["path"], os.path.abspath(media_folder))

            with self.assertRaises(HTTPException) as missing:
                backend_app.add_scan_location(
                    backend_app.ScanLocationUpdate(path=str(media_folder / "missing"))
                )
            self.assertEqual(missing.exception.status_code, 400)

        conn = source_connection()
        row = conn.execute(
            "SELECT path, images_enabled, videos_enabled, is_active, include_subfolders FROM scan_locations"
        ).fetchone()
        conn.close()
        self.assertEqual(row["path"], os.path.abspath(media_folder))
        self.assertEqual((row["images_enabled"], row["videos_enabled"], row["is_active"]), (1, 1, 1))
        self.assertEqual(row["include_subfolders"], 1)


if __name__ == "__main__":
    unittest.main()
