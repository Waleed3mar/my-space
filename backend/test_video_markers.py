import base64
import io
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path

from fastapi import HTTPException
from PIL import Image

import app as backend_app


class VideoMarkerTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.db_path = self.root / "markers.db"
        self.marker_dir = self.root / "marker_thumbnails"
        self.marker_dir.mkdir()

        conn = sqlite3.connect(self.db_path)
        conn.executescript("""
            CREATE TABLE media_assets (
                id INTEGER PRIMARY KEY,
                file_type TEXT NOT NULL,
                duration REAL DEFAULT 0
            );
            CREATE TABLE video_markers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                media_id INTEGER NOT NULL,
                title TEXT NOT NULL DEFAULT 'Marker',
                start_time REAL NOT NULL DEFAULT 0,
                end_time REAL,
                marker_type TEXT NOT NULL DEFAULT 'point',
                thumbnail_path TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO media_assets (id, file_type, duration) VALUES (1, 'video', 60.0);
            INSERT INTO media_assets (id, file_type, duration) VALUES (2, 'image', 0.0);
        """)
        conn.commit()
        conn.close()

        self.original_factory = backend_app.get_db_connection
        self.original_marker_dir = backend_app._MARKER_THUMBNAILS_DIR
        backend_app.get_db_connection = self.connection_factory
        backend_app._MARKER_THUMBNAILS_DIR = str(self.marker_dir)

    def tearDown(self):
        backend_app.get_db_connection = self.original_factory
        backend_app._MARKER_THUMBNAILS_DIR = self.original_marker_dir
        self.tempdir.cleanup()

    def connection_factory(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def fetch_marker(self, marker_id):
        conn = self.connection_factory()
        try:
            return conn.execute("SELECT * FROM video_markers WHERE id = ?", (marker_id,)).fetchone()
        finally:
            conn.close()

    @staticmethod
    def webp_data_url():
        buffer = io.BytesIO()
        Image.new("RGB", (16, 9), (10, 20, 30)).save(buffer, "WEBP")
        payload = base64.b64encode(buffer.getvalue()).decode("ascii")
        return f"data:image/webp;base64,{payload}"

    def test_point_marker_is_a_real_point_at_current_time(self):
        result = backend_app.create_video_marker(
            1,
            backend_app.CreateMarker(
                title="Point A", start_time=12.5, end_time=30.0, marker_type="point"
            ),
        )
        row = self.fetch_marker(result["id"])
        self.assertEqual(row["marker_type"], "point")
        self.assertEqual(row["start_time"], 12.5)
        self.assertIsNone(row["end_time"])

    def test_range_marker_validates_order_and_duration(self):
        result = backend_app.create_video_marker(
            1,
            backend_app.CreateMarker(
                title="Range", start_time=10.0, end_time=20.0, marker_type="range"
            ),
        )
        row = self.fetch_marker(result["id"])
        self.assertEqual((row["start_time"], row["end_time"]), (10.0, 20.0))

        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_video_marker(
                1,
                backend_app.CreateMarker(
                    title="Bad", start_time=20.0, end_time=10.0, marker_type="range"
                ),
            )
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_video_marker(
                1,
                backend_app.CreateMarker(title="Too late", start_time=61.0, marker_type="point"),
            )
        self.assertEqual(ctx.exception.status_code, 400)

    def test_markers_reject_non_video_media(self):
        with self.assertRaises(HTTPException) as ctx:
            backend_app.create_video_marker(
                2,
                backend_app.CreateMarker(title="Nope", start_time=0.0, marker_type="point"),
            )
        self.assertEqual(ctx.exception.status_code, 400)

    def test_thumbnail_has_stable_endpoint_and_is_deleted_with_marker(self):
        result = backend_app.create_video_marker(
            1,
            backend_app.CreateMarker(
                title="Thumb",
                start_time=5.0,
                marker_type="point",
                thumbnail_base64=self.webp_data_url(),
            ),
        )
        row = self.fetch_marker(result["id"])
        self.assertTrue(os.path.isfile(row["thumbnail_path"]))

        response = backend_app.serve_marker_thumbnail(result["id"])
        self.assertEqual(os.path.abspath(response.path), os.path.abspath(row["thumbnail_path"]))

        backend_app.delete_video_marker(result["id"])
        self.assertFalse(os.path.exists(row["thumbnail_path"]))
        self.assertIsNone(self.fetch_marker(result["id"]))

    def test_update_can_convert_range_back_to_point_and_clear_end(self):
        result = backend_app.create_video_marker(
            1,
            backend_app.CreateMarker(
                title="Range", start_time=10.0, end_time=20.0, marker_type="range"
            ),
        )
        backend_app.update_video_marker(
            result["id"], backend_app.UpdateMarker(marker_type="point", start_time=15.0)
        )
        row = self.fetch_marker(result["id"])
        self.assertEqual(row["marker_type"], "point")
        self.assertEqual(row["start_time"], 15.0)
        self.assertIsNone(row["end_time"])


if __name__ == "__main__":
    unittest.main()
