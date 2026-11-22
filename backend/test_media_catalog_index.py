import hashlib
import os
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app as backend_app
import database
import media_catalog
import scanner


NS = 1_000_000_000
BASE_TIME_NS = 1_700_000_000 * NS


class MediaCatalogIndexTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        root = Path(self.tempdir.name)
        self.thumbs = root / "thumbnails"
        self.previews = root / "previews"
        self.library = root / "library"
        for folder in (self.thumbs, self.previews, self.library):
            folder.mkdir()
        self.dir_patches = [
            patch.object(scanner, "THUMBNAILS_DIR", str(self.thumbs)),
            patch.object(scanner, "PREVIEWS_DIR", str(self.previews)),
        ]
        for dir_patch in self.dir_patches:
            dir_patch.start()

    def tearDown(self):
        for dir_patch in self.dir_patches:
            dir_patch.stop()
        self.tempdir.cleanup()

    def _file(self, folder, name, mtime_ns, content=b"data"):
        path = Path(folder) / name
        path.write_bytes(content)
        os.utime(path, ns=(mtime_ns, mtime_ns))
        return str(path)

    def _assert_equivalent(self, media_id, file_path, file_type):
        expected = media_catalog.media_derivative_versions(media_id, file_path, file_type)
        actual = media_catalog.media_derivative_versions(
            media_id, file_path, file_type, derivative_index=media_catalog.build_derivative_index()
        )
        self.assertEqual(actual, expected)
        return actual

    def test_fresh_thumbnail_matches_legacy_result(self):
        source = self._file(self.library, "a.jpg", BASE_TIME_NS)
        self._file(self.thumbs, "1.webp", BASE_TIME_NS + NS, b"thumb")
        thumb_version, preview_version, available = self._assert_equivalent(1, source, "image")
        self.assertIsNotNone(thumb_version)
        self.assertIsNone(preview_version)
        self.assertTrue(available)

    def test_stale_thumbnail_is_not_reported(self):
        source = self._file(self.library, "a.jpg", BASE_TIME_NS)
        self._file(self.thumbs, "1.webp", BASE_TIME_NS - NS)
        thumb_version, _, available = self._assert_equivalent(1, source, "image")
        self.assertIsNone(thumb_version)
        self.assertTrue(available)

    def test_missing_thumbnail(self):
        source = self._file(self.library, "a.jpg", BASE_TIME_NS)
        thumb_version, preview_version, available = self._assert_equivalent(1, source, "image")
        self.assertEqual((thumb_version, preview_version, available), (None, None, True))

    def test_missing_source_file(self):
        self._file(self.thumbs, "1.webp", BASE_TIME_NS)
        missing = str(self.library / "gone.jpg")
        self.assertEqual(self._assert_equivalent(1, missing, "image"), (None, None, False))
        self.assertEqual(self._assert_equivalent(1, None, "image"), (None, None, False))

    def test_svg_uses_the_source_version(self):
        source = self._file(self.library, "a.svg", BASE_TIME_NS, b"<svg/>")
        thumb_version, _, _ = self._assert_equivalent(1, source, "image")
        self.assertEqual(thumb_version, media_catalog.derivative_version(source))

    def test_video_with_fresh_and_stale_preview(self):
        fresh = self._file(self.library, "fresh.mp4", BASE_TIME_NS)
        self._file(self.thumbs, "2.webp", BASE_TIME_NS + NS)
        self._file(self.previews, "2.webm", BASE_TIME_NS + NS)
        thumb_version, preview_version, _ = self._assert_equivalent(2, fresh, "video")
        self.assertIsNotNone(thumb_version)
        self.assertIsNotNone(preview_version)

        stale = self._file(self.library, "stale.mp4", BASE_TIME_NS)
        self._file(self.thumbs, "3.webp", BASE_TIME_NS + NS)
        self._file(self.previews, "3.webm", BASE_TIME_NS - NS)
        thumb_version, preview_version, _ = self._assert_equivalent(3, stale, "video")
        self.assertIsNotNone(thumb_version)
        self.assertIsNone(preview_version)

    def test_legacy_hash_named_cache_is_still_migrated(self):
        source = self._file(self.library, "legacy.jpg", BASE_TIME_NS)
        legacy_name = hashlib.md5(source.encode("utf-8")).hexdigest()
        self._file(self.thumbs, f"{legacy_name}.webp", BASE_TIME_NS + NS)

        index = media_catalog.build_derivative_index()
        self.assertNotIn("7.webp", index["thumbnails"])
        thumb_version, _, _ = media_catalog.media_derivative_versions(7, source, "image", index)

        self.assertIsNotNone(thumb_version)
        self.assertTrue((self.thumbs / "7.webp").exists())
        self.assertFalse((self.thumbs / f"{legacy_name}.webp").exists())

    def test_indexed_fresh_row_costs_one_stat_and_no_exists_calls(self):
        source = self._file(self.library, "a.jpg", BASE_TIME_NS)
        self._file(self.thumbs, "1.webp", BASE_TIME_NS + NS)
        index = media_catalog.build_derivative_index()

        stat_calls = []
        exists_calls = []
        real_stat = os.stat
        real_exists = os.path.exists

        def counting_stat(*args, **kwargs):
            stat_calls.append(args[0] if args else None)
            return real_stat(*args, **kwargs)

        def counting_exists(*args, **kwargs):
            exists_calls.append(args[0] if args else None)
            return real_exists(*args, **kwargs)

        with patch.object(media_catalog.os, "stat", side_effect=counting_stat), \
             patch.object(media_catalog.os.path, "exists", side_effect=counting_exists):
            thumb_version, _, _ = media_catalog.media_derivative_versions(1, source, "image", index)

        self.assertIsNotNone(thumb_version)
        self.assertEqual(stat_calls, [source])
        self.assertEqual(exists_calls, [])


class MediaApiIndexTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        root = Path(self.tempdir.name)
        self.thumbs = root / "thumbnails"
        self.previews = root / "previews"
        self.library = root / "library"
        for folder in (self.thumbs, self.previews, self.library):
            folder.mkdir()
        self.patches = [
            patch.object(scanner, "THUMBNAILS_DIR", str(self.thumbs)),
            patch.object(scanner, "PREVIEWS_DIR", str(self.previews)),
            patch.object(database, "DB_NAME", str(root / "api.db")),
        ]
        for item in self.patches:
            item.start()
        database.init_db()

    def tearDown(self):
        for item in self.patches:
            item.stop()
        self.tempdir.cleanup()

    def _seed(self, count, with_thumbs=True):
        conn = sqlite3.connect(database.DB_NAME)
        rows = []
        for index in range(count):
            source = self.library / f"{index}.jpg"
            source.write_bytes(b"x")
            os.utime(source, ns=(BASE_TIME_NS, BASE_TIME_NS))
            rows.append((str(source), "image", f"{index}.jpg", 1))
        conn.executemany(
            "INSERT INTO media_assets (file_path, file_type, file_name, size) VALUES (?, ?, ?, ?)", rows
        )
        conn.commit()
        ids = [row[0] for row in conn.execute("SELECT id FROM media_assets ORDER BY id")]
        conn.close()
        if with_thumbs:
            for media_id in ids:
                thumb = self.thumbs / f"{media_id}.webp"
                thumb.write_bytes(b"t")
                os.utime(thumb, ns=(BASE_TIME_NS + NS, BASE_TIME_NS + NS))
        return ids

    def test_api_media_keeps_derivative_keys(self):
        self._seed(3)
        client = TestClient(
            backend_app.app,
            base_url="http://127.0.0.1:18472",
            client=("127.0.0.1", 52000),
        )
        response = client.get("/api/media", params={"limit": 10})
        self.assertEqual(response.status_code, 200, response.text)
        items = response.json()["items"]
        self.assertEqual(len(items), 3)
        for item in items:
            self.assertIn("thumbnail_version", item)
            self.assertIn("preview_version", item)
            self.assertTrue(item["source_available"])
            self.assertIsNotNone(item["thumbnail_version"])

    def test_benchmark_listing_with_and_without_index(self):
        count = 5000
        self._seed(count)

        def run():
            started = time.perf_counter()
            result = backend_app.get_media(limit=2000)
            return time.perf_counter() - started, result

        def count_fs_calls():
            counts = {"stat": 0, "exists": 0, "getmtime": 0}
            real = {"stat": os.stat, "exists": os.path.exists, "getmtime": os.path.getmtime}

            def wrap(name):
                def counted(*args, **kwargs):
                    counts[name] += 1
                    return real[name](*args, **kwargs)
                return counted

            with patch.object(os, "stat", side_effect=wrap("stat")), \
                 patch.object(os.path, "exists", side_effect=wrap("exists")), \
                 patch.object(os.path, "getmtime", side_effect=wrap("getmtime")):
                backend_app.get_media(limit=2000)
            return counts

        with patch.object(backend_app, "build_derivative_index", return_value=None):
            old_runs = [run() for _ in range(3)]
            old_calls = count_fs_calls()
        new_runs = [run() for _ in range(3)]
        new_calls = count_fs_calls()
        old_seconds = min(seconds for seconds, _ in old_runs)
        new_seconds = min(seconds for seconds, _ in new_runs)
        self.assertEqual(old_runs[0][1]["items"], new_runs[0][1]["items"])
        print(
            f"\n[benchmark] get_media(limit=2000) over {count} rows (best of 3): "
            f"old {old_seconds * 1000:.1f} ms, indexed {new_seconds * 1000:.1f} ms; "
            f"filesystem calls old {old_calls}, indexed {new_calls}"
        )


if __name__ == "__main__":
    unittest.main()
