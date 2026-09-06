import os
import sqlite3
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.testclient import TestClient

import video_delivery


PROJECT_ROOT = Path(__file__).resolve().parent.parent
VIDEO_DATASET = PROJECT_ROOT / "test_media" / "Video-Test-Dataset"


def probe_duration(path: Path) -> float:
    result = subprocess.run(
        [
            str(video_delivery.FFPROBE_BIN),
            "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return float(result.stdout.strip())


class VideoDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.cache = self.root / "cache"

    def tearDown(self):
        self.tempdir.cleanup()

    def test_direct_compatibility_policy(self):
        self.assertEqual(
            video_delivery._direct_media_type(Path("clip.mp4"), "h264", "yuv420p", ["aac"]),
            "video/mp4",
        )
        self.assertEqual(
            video_delivery._direct_media_type(Path("clip.webm"), "vp9", "yuv420p", ["opus"]),
            "video/webm",
        )
        self.assertIsNone(
            video_delivery._direct_media_type(Path("clip.mp4"), "mpeg4", "yuv420p", ["aac"])
        )
        self.assertIsNone(
            video_delivery._direct_media_type(Path("clip.avi"), "h264", "yuv420p", ["aac"])
        )
        self.assertIsNone(
            video_delivery._direct_media_type(Path("clip.mp4"), "h264", "yuv420p10le", ["aac"])
        )

    def test_direct_cache_survives_rename_without_reprobe(self):
        source = self.root / "clip.mp4"
        source.write_bytes(b"same-video-bytes")

        with mock.patch.object(video_delivery, "_probe_streams", return_value=("h264", "yuv420p", ["aac"])) as probe:
            resolved, media_type, mode = video_delivery.resolve_browser_video(
                11, source, cache_dir=self.cache
            )
        self.assertEqual((resolved, media_type, mode), (source, "video/mp4", "direct"))
        self.assertEqual(probe.call_count, 1)

        renamed = self.root / "renamed.mp4"
        source.rename(renamed)
        with mock.patch.object(video_delivery, "_probe_streams", side_effect=AssertionError("unexpected reprobe")):
            resolved, media_type, mode = video_delivery.resolve_browser_video(
                11, renamed, cache_dir=self.cache
            )
        self.assertEqual((resolved, media_type, mode), (renamed, "video/mp4", "direct"))

    def test_proxy_cache_reuses_then_invalidates_when_source_changes(self):
        source = self.root / "legacy.avi"
        source.write_bytes(b"legacy-video")
        builds = []

        def fake_build(source_path, target_path, video_codec, video_pix_fmt, audio_codecs, ffmpeg_bin):
            builds.append((source_path, video_codec, tuple(audio_codecs)))
            target_path.parent.mkdir(parents=True, exist_ok=True)
            target_path.write_bytes(b"proxy-" + source_path.read_bytes())

        with mock.patch.object(video_delivery, "_probe_streams", return_value=("mpeg4", "yuv420p", [])), \
             mock.patch.object(video_delivery, "_build_proxy", side_effect=fake_build):
            first = video_delivery.resolve_browser_video(12, source, cache_dir=self.cache)
            second = video_delivery.resolve_browser_video(12, source, cache_dir=self.cache)
            self.assertEqual(len(builds), 1)
            self.assertEqual(first[0], second[0])
            self.assertEqual(second[2], "proxy")

            time.sleep(0.002)
            source.write_bytes(b"legacy-video-v2")
            os.utime(source, None)
            third = video_delivery.resolve_browser_video(12, source, cache_dir=self.cache)

        self.assertEqual(len(builds), 2)
        self.assertEqual(third[2], "proxy")
        self.assertEqual(third[0].read_bytes(), b"proxy-legacy-video-v2")

    def test_deliver_video_requires_video_record(self):
        db_path = self.root / "media.db"
        source = self.root / "clip.mp4"
        source.write_bytes(b"video")
        conn = sqlite3.connect(db_path)
        conn.executescript("""
            CREATE TABLE media_assets (id INTEGER PRIMARY KEY, file_path TEXT, file_type TEXT);
            INSERT INTO media_assets VALUES (1, 'placeholder', 'video');
            INSERT INTO media_assets VALUES (2, 'placeholder', 'image');
        """)
        conn.execute("UPDATE media_assets SET file_path = ? WHERE id = 1", (str(source),))
        conn.commit()
        conn.close()

        def connection_factory():
            connection = sqlite3.connect(db_path)
            connection.row_factory = sqlite3.Row
            return connection

        with mock.patch.object(
            video_delivery,
            "resolve_browser_video",
            return_value=(source, "video/mp4", "direct"),
        ):
            response = video_delivery.deliver_video(1, connection_factory=connection_factory)
        self.assertIsInstance(response, FileResponse)
        self.assertEqual(response.headers["x-my-space-video-mode"], "direct")

        with self.assertRaises(HTTPException) as ctx:
            video_delivery.deliver_video(2, connection_factory=connection_factory)
        self.assertEqual(ctx.exception.status_code, 404)

    def test_real_proxy_preserves_timeline_and_supports_byte_ranges(self):
        source = next(VIDEO_DATASET.glob("*.avi"))
        proxy, media_type, mode = video_delivery.resolve_browser_video(
            9001, source, cache_dir=self.cache
        )
        self.assertEqual(mode, "proxy")
        self.assertEqual(media_type, "video/mp4")
        self.assertTrue(proxy.is_file())
        self.assertLess(abs(probe_duration(proxy) - probe_duration(source)), 0.25)

        proxy_mtime = proxy.stat().st_mtime_ns
        proxy_again, _, mode_again = video_delivery.resolve_browser_video(
            9001, source, cache_dir=self.cache
        )
        self.assertEqual(mode_again, "proxy")
        self.assertEqual(proxy_again, proxy)
        self.assertEqual(proxy_again.stat().st_mtime_ns, proxy_mtime)

        app = FastAPI()

        @app.api_route("/video", methods=["GET", "HEAD"])
        def serve_video():
            return FileResponse(proxy, media_type="video/mp4")

        client = TestClient(app)
        response = client.get("/video", headers={"Range": "bytes=0-99"})
        self.assertEqual(response.status_code, 206)
        self.assertEqual(len(response.content), 100)
        self.assertTrue(response.headers["content-range"].startswith("bytes 0-99/"))
        self.assertEqual(response.headers["accept-ranges"], "bytes")

        head = client.head("/video")
        self.assertEqual(head.status_code, 200)
        self.assertEqual(head.headers["accept-ranges"], "bytes")


if __name__ == "__main__":
    unittest.main()
