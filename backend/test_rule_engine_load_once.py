import asyncio
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as backend_app
import rule_engine


RENAME_RULE = '[{"category":"ORGANIZE","target":"file","operation":"Rename","parameter":"ruled.jpg"}]'


class RuleEngineLoadOnceTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tempdir.name)
        self.db_path = self.root / "rules.db"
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
            CREATE TABLE media_tags (media_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (media_id, tag_id));
            CREATE TABLE installed_mods (id INTEGER PRIMARY KEY, mod_name TEXT NOT NULL, install_path TEXT);
            CREATE TABLE automation_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                scope TEXT NOT NULL,
                conditions TEXT,
                actions TEXT,
                active INTEGER DEFAULT 1
            );
            """
        )
        conn.commit()
        conn.close()
        self.original_factory = backend_app.get_db_connection
        backend_app.get_db_connection = self.connection_factory
        self.db_patch = patch("database.get_db_connection", side_effect=self.connection_factory)
        self.db_patch.start()
        self.original_tasks = dict(backend_app.global_tasks)
        backend_app.global_tasks.update({"queue": [], "active": 0, "is_paused": False, "current_task": None, "kill_current": False})

    def tearDown(self):
        self.db_patch.stop()
        backend_app.get_db_connection = self.original_factory
        backend_app.global_tasks.clear()
        backend_app.global_tasks.update(self.original_tasks)
        self.tempdir.cleanup()

    def connection_factory(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def add_rule(self, scope="Global", actions=RENAME_RULE):
        conn = self.connection_factory()
        conn.execute(
            "INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES ('r', ?, '[]', ?, 1)",
            (scope, actions),
        )
        conn.commit()
        conn.close()

    def add_media(self, count):
        conn = self.connection_factory()
        for index in range(1, count + 1):
            path = self.root / f"file{index}.jpg"
            path.write_bytes(b"x")
            conn.execute(
                "INSERT INTO media_assets (id, file_path, file_type, file_name, size) VALUES (?, ?, 'image', ?, 1)",
                (index, str(path), path.name),
            )
        conn.commit()
        conn.close()

    def test_apply_rules_without_rules_still_reads_from_database(self):
        self.add_rule()
        source = self.root / "orig.jpg"
        source.write_bytes(b"x")
        result = rule_engine.apply_rules(
            {"filename": source.name, "file_path": str(source), "extension": ".jpg"}, "Global"
        )
        self.assertEqual(Path(result["file_path"]).name, "ruled.jpg")

    def test_apply_rules_with_given_rules_does_not_open_a_connection(self):
        source = self.root / "orig.jpg"
        source.write_bytes(b"x")
        rules = [{"id": 1, "name": "given", "scope": "Global", "conditions": "[]", "actions": RENAME_RULE, "active": 1}]
        with patch("database.get_db_connection", side_effect=AssertionError("DB must not be opened")):
            result = rule_engine.apply_rules(
                {"filename": source.name, "file_path": str(source), "extension": ".jpg"}, "Global", rules=rules
            )
        self.assertEqual(Path(result["file_path"]).name, "ruled.jpg")

    def test_retroactive_task_loads_rules_once_and_progress_is_never_warning(self):
        self.add_rule(actions='[{"category":"ORGANIZE","target":"tag","operation":"Add","parameter":"Seen"}]')
        self.add_media(5)
        calls = []
        real_load = rule_engine.load_active_rules

        def counting_load(scope="Global"):
            calls.append(scope)
            return real_load(scope)

        logs = []

        async def fake_log(message, progress=None, status="running"):
            logs.append((message, progress, status))

        with patch.object(backend_app, "load_active_rules", side_effect=counting_load):
            result = asyncio.run(backend_app.run_rules_retroactive_task("Global", log_callback=fake_log))

        self.assertEqual(calls, ["Global"])
        self.assertEqual(result["failed"], 0)
        self.assertFalse([entry for entry in logs if entry[0].startswith("Rules: ") and entry[2] == "warning"])
        self.assertTrue([entry for entry in logs if entry[0].startswith("Rules: ")])

    def test_progress_messages_only_when_percent_changes(self):
        self.add_media(400)
        logs = []

        async def fake_log(message, progress=None, status="running"):
            logs.append((message, progress, status))

        with patch.object(backend_app, "load_active_rules", return_value=[]), \
             patch.object(backend_app, "apply_rules", side_effect=lambda item, scope="Global", rules=None: item):
            asyncio.run(backend_app.run_rules_retroactive_task("Global", log_callback=fake_log))

        progress_entries = [entry for entry in logs if entry[0].startswith("Rules: ")]
        percents = [entry[1] for entry in progress_entries]
        self.assertEqual(percents, list(range(0, 101)))
        self.assertTrue(all(entry[2] == "running" for entry in progress_entries))

    def test_failure_warnings_are_capped_with_a_summary(self):
        self.add_media(25)
        logs = []

        async def fake_log(message, progress=None, status="running"):
            logs.append((message, progress, status))

        def always_fail(item, scope="Global", rules=None):
            raise RuntimeError("boom")

        with patch.object(backend_app, "load_active_rules", return_value=[]), \
             patch.object(backend_app, "apply_rules", side_effect=always_fail):
            result = asyncio.run(backend_app.run_rules_retroactive_task("Global", log_callback=fake_log))

        self.assertEqual(result, {"processed": 0, "failed": 25})
        per_item = [entry for entry in logs if entry[0].startswith("Rule execution failed for")]
        self.assertEqual(len(per_item), 20)
        summary = [entry for entry in logs if entry[0] == "5 more rule failures were not listed individually."]
        self.assertEqual(len(summary), 1)
        self.assertEqual(summary[0][2], "warning")
        self.assertFalse([entry for entry in logs if entry[0].startswith("Rules: ") and entry[2] == "warning"])
        self.assertTrue(logs[-1][0].startswith("Rule execution completed"))
        self.assertLess(logs.index(summary[0]), len(logs) - 1)


if __name__ == "__main__":
    unittest.main()
