import hashlib
import sqlite3
import tempfile
import unittest
from pathlib import Path

from PIL import Image

import image_delivery
import scanner


class ImageDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(prefix="myspace-image-delivery-")
        self.root = Path(self.temp_dir.name)
        self.db_path = self.root / "test.db"
        connection = sqlite3.connect(self.db_path)
        connection.execute(
            "CREATE TABLE media_assets (id INTEGER PRIMARY KEY, file_path TEXT, file_type TEXT)"
        )
        connection.commit()
        connection.close()

    def tearDown(self):
        self.temp_dir.cleanup()

    def connection_factory(self):
        connection = sqlite3.connect(self.db_path)
        connection.row_factory = sqlite3.Row
        return connection

    def add_image(self, media_id, path):
        connection = self.connection_factory()
        connection.execute(
            "INSERT INTO media_assets(id, file_path, file_type) VALUES (?, ?, 'image')",
            (media_id, str(path)),
        )
        connection.commit()
        connection.close()

    def test_native_gif_is_served_without_conversion(self):
        source = self.root / "animated.gif"
        Image.new("RGB", (12, 8), "red").save(source, format="GIF")
        self.add_image(1, source)

        response = image_delivery.deliver_image(
            1, connection_factory=self.connection_factory, cache_dir=self.root / "cache"
        )

        self.assertEqual(Path(response.path), source)
        self.assertEqual(response.media_type, "image/gif")
        self.assertFalse((self.root / "cache").exists())

    def test_tiff_derivative_is_full_size_and_cache_tracks_source_stat(self):
        source = self.root / "alpha.tiff"
        Image.new("RGBA", (120, 80), (10, 20, 30, 128)).save(source, format="TIFF")
        self.add_image(2, source)
        cache_dir = self.root / "cache"

        first = image_delivery.deliver_image(
            2,
            connection_factory=self.connection_factory,
            cache_dir=cache_dir,
            ffmpeg_bin=scanner.FFMPEG_BIN,
        )
        first_path = Path(first.path)
        with Image.open(first_path) as decoded:
            self.assertEqual(decoded.size, (120, 80))

        Image.new("RGBA", (90, 60), (30, 20, 10, 200)).save(source, format="TIFF")
        second = image_delivery.deliver_image(
            2,
            connection_factory=self.connection_factory,
            cache_dir=cache_dir,
            ffmpeg_bin=scanner.FFMPEG_BIN,
        )
        self.assertNotEqual(first_path, Path(second.path))

    def test_real_tiled_heic_uses_full_composed_image_and_thumbnail_ratio(self):
        project_root = Path(__file__).resolve().parents[1]
        if project_root.parent.name == ".worktrees":
            project_root = project_root.parent.parent
        source = project_root / "test_media" / "Media-Test-Dataset" / "iOS 26 HEIC — كاميرا.heic"
        if not source.is_file():
            self.skipTest("HEIC media test dataset is not available")

        before_hash = hashlib.sha256(source.read_bytes()).hexdigest()
        self.add_image(3, source)
        response = image_delivery.deliver_image(
            3,
            connection_factory=self.connection_factory,
            cache_dir=self.root / "cache",
            ffmpeg_bin=scanner.FFMPEG_BIN,
        )
        with Image.open(response.path) as decoded:
            self.assertEqual(decoded.size, (3024, 4032))

        self.assertEqual(scanner._get_image_resolution(str(source)), "3024x4032")
        thumbnail = self.root / "heic.webp"
        self.assertTrue(scanner.generate_image_thumbnail(str(source), str(thumbnail), max_size=400))
        with Image.open(thumbnail) as thumb:
            self.assertEqual(thumb.size, (300, 400))
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), before_hash)


if __name__ == "__main__":
    unittest.main()
