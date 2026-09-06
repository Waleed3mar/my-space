import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import scanner


class MediaCacheTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.old_previews_dir = scanner.PREVIEWS_DIR
        self.old_thumbnails_dir = scanner.THUMBNAILS_DIR
        scanner.PREVIEWS_DIR = str(self.root / "previews")
        scanner.THUMBNAILS_DIR = str(self.root / "thumbnails")
        os.makedirs(scanner.PREVIEWS_DIR, exist_ok=True)
        os.makedirs(scanner.THUMBNAILS_DIR, exist_ok=True)

    def tearDown(self):
        scanner.PREVIEWS_DIR = self.old_previews_dir
        scanner.THUMBNAILS_DIR = self.old_thumbnails_dir
        self.tempdir.cleanup()

    def test_cache_freshness_tracks_source_updates(self):
        source = self.root / "source.jpg"
        cache = self.root / "thumb.webp"
        source.write_bytes(b"source-v1")
        cache.write_bytes(b"thumb-v1")

        now = time.time()
        os.utime(source, (now - 10, now - 10))
        os.utime(cache, (now, now))
        self.assertTrue(scanner.cache_is_fresh(str(cache), str(source)))

        os.utime(source, (now + 10, now + 10))
        self.assertFalse(scanner.cache_is_fresh(str(cache), str(source)))

    def test_preview_settings_invalidate_existing_preview_but_rename_does_not(self):
        media_id = 42
        source = self.root / "video.mp4"
        source.write_bytes(b"video")
        preview = Path(scanner.preview_cache_path(media_id, str(source)))
        preview.write_bytes(b"preview")

        now = time.time()
        os.utime(source, (now - 10, now - 10))
        os.utime(preview, (now, now))
        scanner._write_preview_metadata(media_id, 5, 2.0)

        self.assertTrue(scanner.preview_cache_is_current(media_id, str(source), 5, 2.0))
        self.assertFalse(scanner.preview_cache_is_current(media_id, str(source), 8, 2.0))
        self.assertFalse(scanner.preview_cache_is_current(media_id, str(source), 5, 3.0))

        renamed = self.root / "renamed.mp4"
        source.rename(renamed)
        self.assertTrue(scanner.preview_cache_is_current(media_id, str(renamed), 5, 2.0))

    def test_remove_media_cache_removes_preview_metadata(self):
        media_id = 7
        source = self.root / "video.mp4"
        source.write_bytes(b"video")
        thumbnail = Path(scanner.thumbnail_cache_path(media_id, str(source)))
        preview = Path(scanner.preview_cache_path(media_id, str(source)))
        thumbnail.write_bytes(b"thumb")
        preview.write_bytes(b"preview")
        scanner._write_preview_metadata(media_id, 5, 2.0)

        with mock.patch("video_delivery.remove_browser_video_cache") as remove_video_cache:
            scanner.remove_media_cache(media_id, str(source))

        remove_video_cache.assert_called_once_with(media_id)
        self.assertFalse(thumbnail.exists())
        self.assertFalse(preview.exists())
        self.assertFalse(Path(scanner._preview_metadata_path(media_id)).exists())


if __name__ == "__main__":
    unittest.main()
