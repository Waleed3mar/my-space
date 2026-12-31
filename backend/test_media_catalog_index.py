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

    def _count_fs_calls(self, fn):
        counts = {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0}
        real = {
            "stat": os.stat,
            "exists": os.path.exists,
            "getmtime": os.path.getmtime,
            "scandir": os.scandir,
        }

        def wrap(name):
            def counted(*args, **kwargs):
                counts[name] += 1
                return real[name](*args, **kwargs)
            return counted

        with patch.object(os, "stat", side_effect=wrap("stat")), \
             patch.object(os.path, "exists", side_effect=wrap("exists")), \
             patch.object(os.path, "getmtime", side_effect=wrap("getmtime")), \
             patch.object(os, "scandir", side_effect=wrap("scandir")):
            result = fn()
        return result, counts

    def _local_client(self):
        return TestClient(
            backend_app.app,
            base_url="http://127.0.0.1:18472",
            client=("127.0.0.1", 52000),
        )

    def test_api_media_keeps_derivative_keys(self):
        self._seed(3)
        client = self._local_client()
        response = client.get("/api/media", params={"limit": 10})
        self.assertEqual(response.status_code, 200, response.text)
        items = response.json()["items"]
        self.assertEqual(len(items), 3)
        for item in items:
            self.assertIn("thumbnail_version", item)
            self.assertIn("preview_version", item)
            self.assertTrue(item["source_available"])
            self.assertIsNotNone(item["thumbnail_version"])

    def test_api_media_persists_state_and_subsequent_read_is_zero_io(self):
        ids = self._seed(4)
        client = self._local_client()

        first = client.get("/api/media", params={"limit": 10})
        self.assertEqual(first.status_code, 200, first.text)
        first_items = first.json()["items"]
        self.assertEqual(len(first_items), 4)

        with patch.object(media_catalog, "build_derivative_index", side_effect=AssertionError("unexpected scan")):
            second, counts = self._count_fs_calls(lambda: client.get("/api/media", params={"limit": 10}))
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(second.json()["items"], first_items)
        self.assertEqual(counts, {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0})

        # FastAPI 0.163 runs linecache.checkcache(app.py) once per route on first hit.
        client.get("/api/media/items", params={"ids": ",".join(str(i) for i in ids)})
        with patch.object(media_catalog, "build_derivative_index", side_effect=AssertionError("unexpected scan")):
            items_resp, items_counts = self._count_fs_calls(
                lambda: client.get("/api/media/items", params={"ids": ",".join(str(i) for i in ids)})
            )
        self.assertEqual(items_resp.status_code, 200, items_resp.text)
        self.assertEqual(len(items_resp.json()["items"]), 4)
        self.assertEqual(items_counts, {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0})

    def test_character_media_read_is_zero_io_for_persisted_rows(self):
        ids = self._seed(2)
        conn = sqlite3.connect(database.DB_NAME)
        conn.execute("INSERT INTO characters (id, name) VALUES (1, 'Hero')")
        for media_id in ids:
            conn.execute(
                "INSERT INTO character_media (character_id, media_asset_id) VALUES (1, ?)",
                (media_id,),
            )
        conn.commit()
        conn.close()

        client = self._local_client()
        # First read populates derivative columns; second must perform zero FS calls.
        client.get("/api/characters/1/media")
        with patch.object(media_catalog, "build_derivative_index", side_effect=AssertionError("unexpected scan")):
            resp, counts = self._count_fs_calls(lambda: client.get("/api/characters/1/media"))
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(len(resp.json()), 2)
        self.assertEqual(counts, {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0})
        for row in resp.json():
            self.assertTrue(row["source_available"])
            self.assertIsNotNone(row["thumbnail_version"])

    def test_clear_derived_cache_resets_db_versions_and_preserves_svg(self):
        ids = self._seed(2)
        svg_path = self.library / "vector.svg"
        svg_path.write_text("<svg/>", encoding="utf-8")
        os.utime(svg_path, ns=(BASE_TIME_NS, BASE_TIME_NS))
        conn = sqlite3.connect(database.DB_NAME)
        cursor = conn.execute(
            "INSERT INTO media_assets (file_path, file_type, file_name, size) VALUES (?, 'image', 'vector.svg', 6)",
            (str(svg_path),),
        )
        svg_id = cursor.lastrowid
        conn.commit()
        conn.close()

        client = self._local_client()
        # Populate persisted state.
        initial = client.get("/api/media", params={"limit": 10}).json()["items"]
        initial_by_id = {item["id"]: item for item in initial}
        self.assertIsNotNone(initial_by_id[ids[0]]["thumbnail_version"])
        self.assertIsNotNone(initial_by_id[svg_id]["thumbnail_version"])

        root = Path(self.tempdir.name)
        b_img = root / "browser_images"
        b_vid = root / "browser_videos"
        b_img.mkdir()
        b_vid.mkdir()
        with patch.object(backend_app, "THUMBNAILS_DIR", str(self.thumbs)), \
             patch.object(backend_app, "PREVIEWS_DIR", str(self.previews)), \
             patch.object(backend_app, "DEFAULT_CACHE_DIR", str(b_img)), \
             patch.object(backend_app, "DEFAULT_VIDEO_CACHE_DIR", str(b_vid)):
            cleared = client.post("/api/maintenance/clear-derived-cache")
        self.assertEqual(cleared.status_code, 200, cleared.text)

        after, counts = self._count_fs_calls(lambda: client.get("/api/media", params={"limit": 10}))
        self.assertEqual(after.status_code, 200, after.text)
        self.assertEqual(counts, {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0})
        by_id = {item["id"]: item for item in after.json()["items"]}
        self.assertIsNone(by_id[ids[0]]["thumbnail_version"])
        self.assertIsNone(by_id[ids[0]]["preview_version"])
        self.assertTrue(by_id[ids[0]]["source_available"])
        self.assertEqual(by_id[svg_id]["thumbnail_version"], initial_by_id[svg_id]["thumbnail_version"])

    def test_serve_endpoints_lazily_self_heal_missing_files_and_derivatives(self):
        img_id = self._seed(1)[0]
        video_path = self.library / "clip.mp4"
        video_path.write_bytes(b"v")
        os.utime(video_path, ns=(BASE_TIME_NS, BASE_TIME_NS))
        conn = sqlite3.connect(database.DB_NAME)
        vid_id = conn.execute(
            "INSERT INTO media_assets (file_path, file_type, file_name, size) VALUES (?, 'video', 'clip.mp4', 1)",
            (str(video_path),),
        ).lastrowid
        conn.commit()
        conn.close()

        preview_file = self.previews / f"{vid_id}.webm"
        preview_file.write_bytes(b"p")
        os.utime(preview_file, ns=(BASE_TIME_NS + NS, BASE_TIME_NS + NS))

        client = self._local_client()
        client.get("/api/media", params={"limit": 10})

        # Delete thumbnail externally -> serve_thumbnail clears thumbnail_version.
        (self.thumbs / f"{img_id}.webp").unlink()
        self.assertEqual(client.get(f"/api/thumbnail/{img_id}").status_code, 404)

        # Delete preview externally -> serve_video_preview clears preview_version.
        preview_file.unlink()
        self.assertEqual(client.get(f"/api/preview/{vid_id}").status_code, 404)

        # Delete source file externally -> serve_by_id marks source_available False.
        (self.library / "0.jpg").unlink()
        self.assertEqual(client.get(f"/api/serve_by_id/{img_id}").status_code, 404)

        by_id = {
            item["id"]: item
            for item in client.get("/api/media", params={"limit": 10}).json()["items"]
        }
        self.assertFalse(by_id[img_id]["source_available"])
        self.assertIsNone(by_id[img_id]["thumbnail_version"])
        self.assertTrue(by_id[vid_id]["source_available"])
        self.assertIsNone(by_id[vid_id]["preview_version"])

    def test_backfill_missing_derivative_state_runs_once_and_is_noop_on_repeat(self):
        self._seed(3)
        self.assertEqual(media_catalog.backfill_missing_derivative_state(), 3)
        with patch.object(media_catalog, "build_derivative_index", side_effect=AssertionError("should not scan")):
            count, fs_counts = self._count_fs_calls(media_catalog.backfill_missing_derivative_state)
        self.assertEqual(count, 0)
        self.assertEqual(fs_counts, {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0})

    def test_generators_update_persisted_derivative_state(self):
        import asyncio

        img_id = self._seed(1, with_thumbs=False)[0]
        video_path = self.library / "clip.mp4"
        video_path.write_bytes(b"v")
        os.utime(video_path, ns=(BASE_TIME_NS, BASE_TIME_NS))
        conn = sqlite3.connect(database.DB_NAME)
        vid_id = conn.execute(
            "INSERT INTO media_assets (file_path, file_type, file_name, size) VALUES (?, 'video', 'clip.mp4', 1)",
            (str(video_path),),
        ).lastrowid
        conn.commit()
        conn.close()

        def fake_img_thumb(src, dst):
            Path(dst).write_bytes(b"thumb")
            os.utime(dst, ns=(BASE_TIME_NS + NS, BASE_TIME_NS + NS))
            return True

        def fake_vid_thumb(src, dst):
            Path(dst).write_bytes(b"vthumb")
            os.utime(dst, ns=(BASE_TIME_NS + NS, BASE_TIME_NS + NS))
            return True

        def fake_vid_preview(src, dst, num_clips=5, clip_duration=2.0):
            Path(dst).write_bytes(b"preview")
            os.utime(dst, ns=(BASE_TIME_NS + NS, BASE_TIME_NS + NS))
            return True

        with patch.object(scanner, "generate_image_thumbnail", side_effect=fake_img_thumb), \
             patch.object(scanner, "generate_video_thumbnail", side_effect=fake_vid_thumb), \
             patch.object(scanner, "generate_video_preview", side_effect=fake_vid_preview):
            asyncio.run(scanner.run_generate_image_thumbnails())
            asyncio.run(scanner.run_generate_video_previews())

        conn = sqlite3.connect(database.DB_NAME)
        conn.row_factory = sqlite3.Row
        img_row = conn.execute(
            "SELECT thumbnail_version, source_available FROM media_assets WHERE id = ?", (img_id,)
        ).fetchone()
        vid_row = conn.execute(
            "SELECT thumbnail_version, preview_version, source_available FROM media_assets WHERE id = ?", (vid_id,)
        ).fetchone()
        conn.close()

        self.assertEqual(img_row["source_available"], 1)
        self.assertIsNotNone(img_row["thumbnail_version"])
        self.assertEqual(vid_row["source_available"], 1)
        self.assertIsNotNone(vid_row["thumbnail_version"])
        self.assertIsNotNone(vid_row["preview_version"])

    def test_benchmark_listing_with_and_without_persisted_state(self):
        count = 5000
        self._seed(count)

        def run():
            started = time.perf_counter()
            result = backend_app.get_media(limit=2000)
            return time.perf_counter() - started, result

        # Legacy unindexed path: force legacy FS lookup per row.
        def run_legacy():
            conn = database.get_db_connection()
            try:
                rows = conn.execute(
                    media_catalog.media_select_sql() + " ORDER BY m.created_at DESC, m.id DESC LIMIT 2000"
                ).fetchall()
            finally:
                conn.close()
            return [media_catalog.serialize_media_row(row, derivative_index=None) for row in rows]

        old_items, old_calls = self._count_fs_calls(run_legacy)
        # Warm persisted DB columns once via backfill, then benchmark pure DB reads.
        media_catalog.backfill_missing_derivative_state()

        new_runs = [run() for _ in range(3)]
        new_result, new_calls = self._count_fs_calls(lambda: backend_app.get_media(limit=2000))
        new_seconds = min(seconds for seconds, _ in new_runs)

        self.assertEqual(old_items, new_result["items"])
        self.assertEqual(new_calls, {"stat": 0, "exists": 0, "getmtime": 0, "scandir": 0})
        print(
            f"\n[benchmark] get_media(limit=2000) over {count} rows (best of 3): "
            f"persisted {new_seconds * 1000:.1f} ms; "
            f"filesystem calls legacy {old_calls}, persisted {new_calls}"
        )


if __name__ == "__main__":
    unittest.main()
