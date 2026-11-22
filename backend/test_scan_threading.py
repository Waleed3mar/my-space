import asyncio
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import database
import scanner


class ScanThreadingTests(unittest.TestCase):
    def test_scan_does_not_block_the_event_loop(self):
        with tempfile.TemporaryDirectory() as tempdir:
            root = Path(tempdir) / "library"
            root.mkdir()
            for name in ("a.jpg", "b.jpg"):
                (root / name).write_bytes(b"media")
            db_path = Path(tempdir) / "scan.db"

            def slow_metadata(file_path, file_type):
                time.sleep(0.5)
                return (5, 0, "1x1", 0)

            messages = []

            async def log_callback(message, progress=None, status="running"):
                messages.append((message, progress, status))

            async def scenario():
                # A heartbeat that must keep ticking while the scan runs: if the scan
                # blocked the loop, the largest gap between ticks would be >= 0.5 s.
                max_gap = 0.0
                stop = asyncio.Event()

                async def heartbeat():
                    nonlocal max_gap
                    last = time.perf_counter()
                    while not stop.is_set():
                        await asyncio.sleep(0.05)
                        now = time.perf_counter()
                        max_gap = max(max_gap, now - last)
                        last = now

                beat = asyncio.create_task(heartbeat())
                await asyncio.sleep(0.1)
                count = await scanner.run_global_scan(log_callback=log_callback)
                stop.set()
                await beat
                return max_gap, count

            with patch.object(database, "DB_NAME", str(db_path)):
                database.init_db()
                conn = database.get_db_connection()
                conn.execute("INSERT INTO scan_locations (path) VALUES (?)", (str(root),))
                conn.commit()
                conn.close()

                with patch.object(scanner, "_get_file_metadata", side_effect=slow_metadata), \
                     patch("rule_engine.apply_rules", side_effect=lambda item, scope="Global": item):
                    max_gap, count = asyncio.run(scenario())

                conn = database.get_db_connection()
                try:
                    stored = conn.execute("SELECT COUNT(*) AS n FROM media_assets").fetchone()["n"]
                finally:
                    conn.close()

        self.assertLess(max_gap, 0.3)
        self.assertEqual(count, 2)
        self.assertEqual(stored, 2)
        self.assertTrue(any(m[0].startswith("Scan complete!") for m in messages))
        self.assertEqual(messages[-1][2], "idle")

    def _scan_existing_files(self, interval):
        """Scan 3 already-indexed files; return, per file, whether a second connection
        could take the write lock just before that file was processed."""
        with tempfile.TemporaryDirectory() as tempdir:
            root = Path(tempdir) / "library"
            root.mkdir()
            names = ("a.jpg", "b.jpg", "c.jpg")
            db_path = Path(tempdir) / "existing.db"
            writable = []
            real_mark = scanner.mark_media_source_managed

            def probing_mark(conn, media_id):
                other = sqlite3.connect(db_path, timeout=0)
                try:
                    other.execute("BEGIN IMMEDIATE")
                    other.rollback()
                    writable.append(True)
                except sqlite3.OperationalError:
                    writable.append(False)
                finally:
                    other.close()
                return real_mark(conn, media_id)

            with patch.object(database, "DB_NAME", str(db_path)):
                database.init_db()
                conn = database.get_db_connection()
                conn.execute("INSERT INTO scan_locations (path) VALUES (?)", (str(root),))
                for name in names:
                    (root / name).write_bytes(b"media")
                    conn.execute(
                        "INSERT INTO media_assets (file_path, file_type, file_name) VALUES (?, 'image', ?)",
                        (str(root / name), name),
                    )
                conn.commit()
                conn.close()

                with patch.object(scanner, "_SCAN_COMMIT_INTERVAL_S", interval), \
                     patch.object(scanner, "mark_media_source_managed", side_effect=probing_mark):
                    count = asyncio.run(scanner.run_global_scan())
            self.assertEqual(count, 0)
            return writable

    def test_existing_file_updates_do_not_hold_the_write_lock_past_the_interval(self):
        # Interval 0: each file commits, so the next file always finds the lock free.
        self.assertEqual(self._scan_existing_files(0), [True, True, True])
        # Huge interval: updates stay batched, so later files find the lock held.
        self.assertEqual(self._scan_existing_files(10_000), [True, False, False])


if __name__ == "__main__":
    unittest.main()
