import asyncio
import io
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import tools_engine
import video_eater


class _Upload:
    def __init__(self, filename, payload):
        self.filename = filename
        self.file = io.BytesIO(payload)


class CreativeToolsImportTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.db_path = self.root / "creative.db"
        self.perchance_dir = self.root / "perchance"
        self.eater_dir = self.root / "eater"
        self.eater_dir.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def tearDown(self):
        self.temp_dir.cleanup()

    def _connect(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    def _init_db(self):
        conn = self._connect()
        conn.executescript(
            """
            CREATE TABLE ai_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT,
                prompt TEXT,
                negative_prompt TEXT,
                seed TEXT,
                generator_url TEXT,
                notes TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE ai_session_images (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER,
                file_path TEXT,
                metadata TEXT,
                file_hash TEXT UNIQUE
            );
            CREATE TABLE media_assets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_path TEXT UNIQUE NOT NULL,
                file_name TEXT NOT NULL,
                file_type TEXT NOT NULL,
                source_domain TEXT,
                tags TEXT,
                size INTEGER DEFAULT 0,
                date_modified TEXT,
                resolution TEXT,
                width INTEGER,
                height INTEGER,
                duration REAL,
                is_favorite INTEGER DEFAULT 0,
                is_hidden INTEGER DEFAULT 0
            );
            CREATE TABLE tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1
            );
            CREATE TABLE media_tags (
                media_id INTEGER NOT NULL,
                tag_id INTEGER NOT NULL,
                PRIMARY KEY (media_id, tag_id)
            );
            CREATE TABLE download_history (
                hash_id TEXT PRIMARY KEY,
                url TEXT,
                start_time TEXT,
                end_time TEXT,
                tag TEXT,
                status TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE movies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT UNIQUE,
                domain TEXT,
                title TEXT
            );
            CREATE TABLE media_movies (
                media_id INTEGER,
                movie_id INTEGER,
                PRIMARY KEY (media_id, movie_id)
            );
            """
        )
        conn.commit()
        conn.close()

    def test_perchance_import_registers_normalized_gallery_tag(self):
        metadata = json.dumps(
            {
                "title": "Portrait Session",
                "prompt": "portrait test",
                "generator_url": "https://perchance.org/example",
            }
        )
        image_bytes = io.BytesIO()
        Image.new("RGB", (4, 6)).save(image_bytes, format="PNG")
        upload = _Upload("image.png", image_bytes.getvalue())

        with patch.object(tools_engine, "TOOLS_DATA_DIR", str(self.perchance_dir)), patch.object(
            tools_engine, "get_db_connection", self._connect
        ):
            result = tools_engine.save_perchance_session(metadata, [upload])

        self.assertEqual(len(result["images"]), 1)
        conn = self._connect()
        row = conn.execute(
            """
            SELECT m.file_name, m.source_domain, m.size, m.width, m.height, t.name AS tag_name
            FROM media_assets m
            JOIN media_tags mt ON mt.media_id = m.id
            JOIN tags t ON t.id = mt.tag_id
            """
        ).fetchone()
        conn.close()
        self.assertIsNotNone(row)
        self.assertEqual(row["source_domain"], "perchance.org")
        self.assertEqual(row["tag_name"], "Portrait Session")
        self.assertGreater(row["size"], 0)
        self.assertEqual((row["width"], row["height"]), (4, 6))

    def test_video_eater_import_registers_normalized_tags(self):
        class _FakeYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def download(self, _urls):
                output = self.options["outtmpl"].replace("%(ext)s", "mp4")
                Path(output).write_bytes(b"fake-video")

        logs = []

        async def log_callback(message, progress, status):
            logs.append((message, progress, status))

        async def run_download():
            with patch.object(video_eater, "EATER_OUTPUT_DIR", str(self.eater_dir)), patch.object(
                video_eater, "get_db_connection", self._connect
            ), patch.object(video_eater.yt_dlp, "YoutubeDL", _FakeYoutubeDL), patch.object(
                video_eater, "_get_video_duration", return_value=3.5
            ), patch.object(video_eater, "_get_video_resolution", return_value="1280x720"), patch.object(
                video_eater, "_get_kill_flag", return_value=False
            ), patch.object(video_eater.time, "sleep", return_value=None):
                await video_eater.download_segment_task(
                    "https://example.com/video",
                    "0",
                    "3",
                    ["Clip", "Favorite Scene"],
                    log_callback,
                )

        asyncio.run(run_download())

        conn = self._connect()
        tags = {
            row["name"]
            for row in conn.execute(
                """
                SELECT t.name
                FROM tags t
                JOIN media_tags mt ON mt.tag_id = t.id
                JOIN media_assets m ON m.id = mt.media_id
                """
            ).fetchall()
        }
        status = conn.execute("SELECT status FROM download_history").fetchone()["status"]
        media = conn.execute("SELECT size, width, height, duration FROM media_assets").fetchone()
        conn.close()
        self.assertEqual(tags, {"Clip", "Favorite Scene"})
        self.assertEqual(status, "completed")
        self.assertGreater(media["size"], 0)
        self.assertEqual((media["width"], media["height"]), (1280, 720))
        self.assertEqual(media["duration"], 3.5)
        self.assertTrue(any(progress == 100 for _, progress, _ in logs))

    def test_video_eater_redownload_reuses_existing_media_asset(self):
        class _FakeYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def download(self, _urls):
                output = self.options["outtmpl"].replace("%(ext)s", "mp4")
                Path(output).write_bytes(b"fake-video")

        async def log_callback(_message, _progress, _status):
            return None

        async def run_once(tags):
            with patch.object(video_eater, "EATER_OUTPUT_DIR", str(self.eater_dir)), patch.object(
                video_eater, "get_db_connection", self._connect
            ), patch.object(video_eater.yt_dlp, "YoutubeDL", _FakeYoutubeDL), patch.object(
                video_eater, "_get_video_duration", return_value=3.5
            ), patch.object(video_eater, "_get_video_resolution", return_value="1280x720"), patch.object(
                video_eater, "_get_kill_flag", return_value=False
            ), patch.object(video_eater.time, "sleep", return_value=None):
                await video_eater.download_segment_task(
                    "https://example.com/video",
                    "0",
                    "3",
                    tags,
                    log_callback,
                )

        asyncio.run(run_once(["Repeated Tag"]))
        conn = self._connect()
        conn.execute("DELETE FROM download_history")
        conn.commit()
        conn.close()
        asyncio.run(run_once(["Repeated Tag"]))

        conn = self._connect()
        media_count = conn.execute("SELECT COUNT(*) FROM media_assets").fetchone()[0]
        tags = {
            row["name"]
            for row in conn.execute(
                """
                SELECT t.name
                FROM tags t
                JOIN media_tags mt ON mt.tag_id = t.id
                JOIN media_assets m ON m.id = mt.media_id
                """
            ).fetchall()
        }
        status = conn.execute("SELECT status FROM download_history").fetchone()["status"]
        conn.close()
        self.assertEqual(media_count, 1)
        self.assertEqual(tags, {"Repeated Tag"})
        self.assertEqual(status, "completed")

    def test_video_eater_missing_output_is_recorded_as_error(self):
        class _NoOutputYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def download(self, _urls):
                return None

        logs = []

        async def log_callback(message, progress, status):
            logs.append((message, progress, status))

        async def run_download():
            with patch.object(video_eater, "EATER_OUTPUT_DIR", str(self.eater_dir)), patch.object(
                video_eater, "get_db_connection", self._connect
            ), patch.object(video_eater.yt_dlp, "YoutubeDL", _NoOutputYoutubeDL), patch.object(
                video_eater, "_get_kill_flag", return_value=False
            ), patch.object(video_eater.time, "sleep", return_value=None):
                await video_eater.download_segment_task(
                    "https://example.com/missing",
                    "0",
                    "3",
                    ["Missing"],
                    log_callback,
                )

        with self.assertRaisesRegex(RuntimeError, "without producing an output file"):
            asyncio.run(run_download())

        conn = self._connect()
        status = conn.execute("SELECT status FROM download_history").fetchone()["status"]
        media_count = conn.execute("SELECT COUNT(*) FROM media_assets").fetchone()[0]
        conn.close()
        self.assertEqual(status, "error")
        self.assertEqual(media_count, 0)
        self.assertTrue(any(entry_status == "error" for _, _, entry_status in logs))


if __name__ == "__main__":
    unittest.main()
