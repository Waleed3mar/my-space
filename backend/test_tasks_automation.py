import asyncio
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import app as backend_app
import rule_engine
import scanner


class _JsonRequest:
    def __init__(self, payload):
        self.payload = payload

    async def json(self):
        return self.payload


class TasksAutomationTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "tasks-automation.db"
        self.media_path = Path(self.tempdir.name) / "one.jpg"
        self.media_path.write_bytes(b"media")

        conn = sqlite3.connect(self.db_path)
        conn.executescript(
            """
            CREATE TABLE media_assets (
                id INTEGER PRIMARY KEY,
                file_path TEXT UNIQUE NOT NULL,
                file_type TEXT NOT NULL,
                file_name TEXT NOT NULL,
                size INTEGER DEFAULT 0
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
            CREATE TABLE installed_mods (
                id INTEGER PRIMARY KEY,
                mod_name TEXT NOT NULL,
                install_path TEXT
            );
            """
        )
        conn.execute(
            "INSERT INTO media_assets (id, file_path, file_type, file_name, size) VALUES (1, ?, 'image', 'one.jpg', ?)",
            (str(self.media_path), self.media_path.stat().st_size),
        )
        conn.execute("INSERT INTO tags (id, name) VALUES (1, 'Old')")
        conn.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (1, 1)")
        conn.commit()
        conn.close()

        self.original_factory = backend_app.get_db_connection
        backend_app.get_db_connection = self.connection_factory
        self.original_tasks = dict(backend_app.global_tasks)
        backend_app.global_tasks.update({
            "queue": [],
            "active": 0,
            "max_concurrent": 1,
            "is_paused": False,
            "current_task": None,
            "kill_current": False,
        })

    def tearDown(self):
        backend_app.get_db_connection = self.original_factory
        backend_app.global_tasks.clear()
        backend_app.global_tasks.update(self.original_tasks)
        self.tempdir.cleanup()

    def connection_factory(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def test_rule_execution_is_enqueued_in_shared_task_engine(self):
        result = backend_app.execute_rules_retroactive(
            backend_app.ExecuteRulesRequest(scope="Global")
        )
        self.assertEqual(result["status"], "enqueued")
        self.assertEqual(len(backend_app.global_tasks["queue"]), 1)
        queued = backend_app.global_tasks["queue"][0]
        self.assertEqual(queued["name"], "Run Global automation rules")
        self.assertIs(queued["func"], backend_app.run_rules_retroactive_task)
        self.assertEqual(queued["args"], ["Global"])

    def test_video_eater_rejects_invalid_range_and_exposes_task_identity(self):
        invalid = backend_app.VideoEaterPayload(
            url="https://example.com/a",
            segments=[backend_app.SegmentData(start="10", end="5")],
        )
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(backend_app.video_eater_eat(invalid))
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(backend_app.global_tasks["queue"], [])

        first = backend_app.VideoEaterPayload(
            url="https://example.com/a",
            segments=[backend_app.SegmentData(start="1", end="3")],
        )
        second = backend_app.VideoEaterPayload(
            url="https://example.com/b",
            segments=[backend_app.SegmentData(start="1", end="3")],
        )
        asyncio.run(backend_app.video_eater_eat(first))
        asyncio.run(backend_app.video_eater_eat(second))

        public_queue = backend_app.get_task_queue()["queue"]
        self.assertEqual(len(public_queue), 2)
        self.assertEqual(public_queue[0]["meta"]["kind"], "video_eater")
        self.assertEqual(public_queue[0]["meta"]["url"], "https://example.com/a")
        self.assertEqual(public_queue[1]["meta"]["url"], "https://example.com/b")
        self.assertEqual(public_queue[0]["meta"]["start"], "00:00:01")
        self.assertEqual(public_queue[0]["meta"]["end"], "00:00:03")

    def test_retroactive_media_rules_persist_file_path_and_tags(self):
        moved_path = Path(self.tempdir.name) / "renamed.jpg"

        def fake_apply_rules(item, scope="Global"):
            os.rename(item["file_path"], moved_path)
            item["file_path"] = str(moved_path)
            item["filename"] = moved_path.name
            item["tags"] = ["New"]
            return item

        with patch.object(backend_app, "apply_rules", side_effect=fake_apply_rules):
            result = asyncio.run(backend_app.run_rules_retroactive_task("Global"))

        self.assertEqual(result, {"processed": 1, "failed": 0})
        conn = self.connection_factory()
        media = conn.execute("SELECT file_path, file_name FROM media_assets WHERE id = 1").fetchone()
        tags = [row[0] for row in conn.execute(
            "SELECT t.name FROM tags t JOIN media_tags mt ON mt.tag_id = t.id WHERE mt.media_id = 1"
        ).fetchall()]
        conn.close()
        self.assertEqual(media["file_path"], str(moved_path))
        self.assertEqual(media["file_name"], "renamed.jpg")
        self.assertEqual(tags, ["New"])

    def test_concurrency_above_one_is_rejected_until_task_state_is_per_runner(self):
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(backend_app.update_concurrency(_JsonRequest({"max_concurrent": 2})))
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(backend_app.global_tasks["max_concurrent"], 1)

    def test_kill_current_cancels_the_actual_runner(self):
        async def scenario():
            runner = asyncio.create_task(asyncio.sleep(60))
            backend_app.global_tasks["current_task"] = {
                "id": "task-1",
                "name": "Long Task",
                "_runner": runner,
            }
            result = await backend_app.kill_current_task()
            await asyncio.sleep(0)
            self.assertEqual(result["message"], "Kill signal sent to current task")
            self.assertTrue(runner.cancelled())

        asyncio.run(scenario())

    def test_rule_validation_rejects_scope_incompatible_action(self):
        rule = backend_app.RuleCreate(
            name="Invalid media edit",
            scope="Global",
            conditions=[],
            actions=[{
                "category": "EDIT",
                "target": "title",
                "operation": "Set",
                "parameter": "No persistent media title",
            }],
        )
        with self.assertRaises(HTTPException) as ctx:
            backend_app._validate_rule_definition(rule)
        self.assertEqual(ctx.exception.status_code, 400)

    def test_text_conditions_do_not_use_numeric_comparison_operators(self):
        self.assertFalse(rule_engine._check_condition(
            {"filename": "zebra.jpg"},
            {"field": "filename", "operator": "gt", "value": "alpha.jpg"},
        ))
        self.assertTrue(rule_engine._check_condition(
            {"size_mb": 12.5},
            {"field": "size_mb", "operator": "gt", "value": "10"},
        ))

    def test_mod_install_rules_use_installed_path_and_persist_moved_path(self):
        installed_path = Path(self.tempdir.name) / "installed_mod"
        moved_path = Path(self.tempdir.name) / "moved_mod"
        installed_path.mkdir()
        (installed_path / "payload.txt").write_text("mod", encoding="utf-8")
        observed_items = []

        def fake_process_mod_file(file_path, game, return_details=False):
            conn = self.connection_factory()
            cursor = conn.execute(
                "INSERT INTO installed_mods (mod_name, install_path) VALUES (?, ?)",
                ("archive.zip", str(installed_path)),
            )
            mod_id = cursor.lastrowid
            conn.commit()
            conn.close()
            details = {
                "installed": True,
                "message": "installed",
                "mod_id": mod_id,
                "mod_name": "archive.zip",
                "mod_type": "Test",
                "install_path": str(installed_path),
            }
            return details if return_details else details["message"]

        def fake_apply_rules(item, scope="Global"):
            observed_items.append((dict(item), scope))
            os.rename(item["file_path"], moved_path)
            item["file_path"] = str(moved_path)
            return item

        with patch.object(backend_app, "process_mod_file", side_effect=fake_process_mod_file), \
             patch.object(backend_app, "apply_rules", side_effect=fake_apply_rules):
            result = backend_app.install_mod_wrapper("source-archive.zip", "FakeGame")

        self.assertEqual(len(observed_items), 1)
        rule_item, rule_scope = observed_items[0]
        self.assertEqual(rule_scope, "Mods")
        self.assertEqual(rule_item["file_path"], str(installed_path))
        self.assertEqual(result["install_path"], str(moved_path))

        conn = self.connection_factory()
        stored_path = conn.execute(
            "SELECT install_path FROM installed_mods WHERE id = ?", (result["mod_id"],)
        ).fetchone()["install_path"]
        conn.close()
        self.assertEqual(stored_path, str(moved_path))

    def test_copy_action_supports_installed_mod_directories(self):
        source_dir = Path(self.tempdir.name) / "mod-folder"
        target_dir = Path(self.tempdir.name) / "copies"
        source_dir.mkdir()
        (source_dir / "file.txt").write_text("payload", encoding="utf-8")

        item = {"file_path": str(source_dir), "filename": source_dir.name, "extension": ""}
        result = rule_engine._execute_action(item, {
            "category": "ORGANIZE",
            "target": "file",
            "operation": "Copy",
            "parameter": str(target_dir),
        })

        self.assertEqual(result["file_path"], str(source_dir))
        self.assertTrue((target_dir / source_dir.name / "file.txt").exists())


class ScannerAutomationTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.scan_dir = self.root / "library"
        self.scan_dir.mkdir()
        self.media_path = self.scan_dir / "new.jpg"
        self.media_path.write_bytes(b"new-media")
        self.db_path = self.root / "scanner-automation.db"

        conn = sqlite3.connect(self.db_path)
        conn.executescript(
            """
            CREATE TABLE scan_locations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                is_active INTEGER DEFAULT 1,
                images_enabled INTEGER DEFAULT 1,
                videos_enabled INTEGER DEFAULT 1,
                include_subfolders INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE media_assets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_path TEXT UNIQUE NOT NULL,
                file_type TEXT NOT NULL,
                file_name TEXT NOT NULL,
                size INTEGER DEFAULT 0,
                date_modified REAL,
                resolution TEXT,
                width INTEGER,
                height INTEGER,
                duration REAL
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
            """
        )
        conn.execute(
            "INSERT INTO scan_locations (path, is_active, images_enabled, videos_enabled) VALUES (?, 1, 1, 1)",
            (str(self.scan_dir),),
        )
        conn.commit()
        conn.close()

    def tearDown(self):
        self.tempdir.cleanup()

    def connection_factory(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def test_new_media_scan_uses_global_rules_and_persists_rule_tags(self):
        observed_scopes = []

        def fake_apply_rules(item, scope="Global"):
            observed_scopes.append(scope)
            item["tags"] = ["AutoTag"]
            return item

        with patch.object(scanner, "get_db_connection", side_effect=self.connection_factory), \
             patch("rule_engine.apply_rules", side_effect=fake_apply_rules), \
             patch.object(
                 scanner,
                 "_get_file_metadata",
                 return_value=(self.media_path.stat().st_size, 0, "1x1", 0),
             ):
            count = asyncio.run(scanner.run_global_scan())

        self.assertEqual(count, 1)
        self.assertEqual(observed_scopes, ["Global"])

        conn = self.connection_factory()
        row = conn.execute(
            """
            SELECT m.file_name, t.name AS tag_name, t.is_active
            FROM media_assets m
            JOIN media_tags mt ON mt.media_id = m.id
            JOIN tags t ON t.id = mt.tag_id
            """
        ).fetchone()
        conn.close()
        self.assertIsNotNone(row)
        self.assertEqual(row["file_name"], "new.jpg")
        self.assertEqual(row["tag_name"], "AutoTag")
        self.assertEqual(row["is_active"], 1)


if __name__ == "__main__":
    unittest.main()
