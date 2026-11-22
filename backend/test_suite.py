import os
import shutil
import unittest
import sqlite3
import json
import logging
import time
from rule_engine import _check_condition, apply_rules
from database import init_db, get_db_connection

# Configure Logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("TestSuite")

TEST_DIR = os.path.abspath("test_env")
DB_NAME = "media.db" # using the main DB name but we will mock or be careful, actually better to use a test DB.
# Since app code imports DB_NAME from database.py, it's hard to mock without patching.
# For this script, we will mock the DB connection function in rule_engine via monkeypatching if possible,
# OR we just use a separate test_db and pass it if the functions allowed dependency injection.
# "apply_rules" imports get_db_connection inside it. This is tricky.
# We will assume for this Integration Test that we can set a temporary env var or just use the main DB (RISKY).
# BETTER APPROACH: We will copy `rule_engine.py` logic or import it and mock `get_db_connection` manually.

# Let's try to Mock sqlite3.connect in database.py
import database
original_connect = database.get_db_connection

def mock_get_db_connection():
    conn = sqlite3.connect(":memory:") # In-memory DB for tests
    conn.row_factory = sqlite3.Row
    # Init Schema
    conn.execute('''
        CREATE TABLE IF NOT EXISTS automation_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            scope TEXT DEFAULT 'Global',
            conditions TEXT,
            actions TEXT,
            active BOOLEAN DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    return conn

# We can't easily mock the internal import in `rule_engine.py` without `unittest.mock.patch`.
from unittest.mock import patch, MagicMock

class TestRuleEngine(unittest.TestCase):
    
    def setUp(self):
        # Create Test Directory and Files
        if os.path.exists(TEST_DIR):
            shutil.rmtree(TEST_DIR)
        os.makedirs(TEST_DIR)
        
        self.file1 = os.path.join(TEST_DIR, "test_image.png")
        self.file2 = os.path.join(TEST_DIR, "document.txt")
        self.file3 = os.path.join(TEST_DIR, "video.mp4")
        
        with open(self.file1, 'w') as f: f.write("dummy image content")
        with open(self.file2, 'w') as f: f.write("dummy text content")
        with open(self.file3, 'w') as f: f.write("dummy video content")

    def tearDown(self):
        # Cleanup
        if os.path.exists(TEST_DIR):
            shutil.rmtree(TEST_DIR)

    def test_list_conditions_are_case_insensitive(self):
        item = {"tags": ["Favorite", "CyberPunk"]}
        self.assertTrue(_check_condition(item, {"field": "tags", "operator": "equals", "value": "favorite"}))
        self.assertTrue(_check_condition(item, {"field": "tags", "operator": "contains", "value": "punk"}))

    def test_invalid_numeric_condition_is_safe(self):
        self.assertFalse(_check_condition(
            {"size_mb": None},
            {"field": "size_mb", "operator": "gt", "value": None},
        ))

    @patch('database.get_db_connection')
    def test_condition_logic(self, mock_db_conn):
        # Setup Mock DB
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.execute("CREATE TABLE automation_rules (name TEXT, scope TEXT, conditions TEXT, actions TEXT, active BOOLEAN)")
        
        # Rule: If filename contains 'test', add a valid Global/media tag.
        conditions = [{"field": "filename", "operator": "contains", "value": "test"}]
        actions = [{"category": "ORGANIZE", "target": "tag", "operation": "Add", "parameter": "Matched"}]
        
        conn.execute("INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES (?, ?, ?, ?, ?)",
                     ("Test Rule 1", "Global", json.dumps(conditions), json.dumps(actions), 1))
        
        mock_db_conn.return_value = conn
        
        # Test Item
        item = {
            "filename": "test_image.png",
            "file_path": self.file1,
            "extension": ".png",
            "size_mb": 0.1,
            "domain": "Local",
            "tags": [],
        }
        
        # Execute
        result = apply_rules(item, scope="Global")
        
        # Verify
        self.assertEqual(result.get("tags"), ["Matched"])
        print("\n✅ Condition Logic Passed")

    @patch('database.get_db_connection')
    def test_file_move_action(self, mock_db_conn):
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.execute("CREATE TABLE automation_rules (name TEXT, scope TEXT, conditions TEXT, actions TEXT, active BOOLEAN)")
        
        # Rule: Move all .txt files to 'moved_files' folder
        conditions = [{"field": "extension", "operator": "equals", "value": ".txt"}]
        target_dir = os.path.join(TEST_DIR, "moved_files")
        actions = [{"category": "ORGANIZE", "target": "file", "operation": "Move", "parameter": target_dir}]
        
        conn.execute("INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES (?, ?, ?, ?, ?)",
                     ("Move Text Files", "Global", json.dumps(conditions), json.dumps(actions), 1))
        mock_db_conn.return_value = conn
        
        item = {
            "filename": "document.txt",
            "file_path": self.file2,
            "extension": ".txt",
            "domain": "Local"
        }
        
        # Execute
        result = apply_rules(item, scope="Global")
        
        # Verify
        expected_path = os.path.join(target_dir, "document.txt")
        self.assertTrue(os.path.exists(expected_path), "File should exist in new location")
        self.assertFalse(os.path.exists(self.file2), "File should NOT exist in old location")
        self.assertEqual(result['file_path'], expected_path)
        print("\n✅ File Move Action Passed")

    @patch('database.get_db_connection')
    def test_file_copy_action(self, mock_db_conn):
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.execute("CREATE TABLE automation_rules (name TEXT, scope TEXT, conditions TEXT, actions TEXT, active BOOLEAN)")
        
        # Rule: Copy all .mp4 files to 'backup' folder
        conditions = [{"field": "extension", "operator": "equals", "value": ".mp4"}]
        target_dir = os.path.join(TEST_DIR, "backup")
        actions = [{"category": "ORGANIZE", "target": "file", "operation": "Copy", "parameter": target_dir}]
        
        conn.execute("INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES (?, ?, ?, ?, ?)",
                     ("Backup Video", "Global", json.dumps(conditions), json.dumps(actions), 1))
        mock_db_conn.return_value = conn
        
        item = {
            "filename": "video.mp4",
            "file_path": self.file3,
            "extension": ".mp4",
            "domain": "Local"
        }
        
        # Execute
        apply_rules(item, scope="Global")
        
        # Verify
        expected_path = os.path.join(target_dir, "video.mp4")
        self.assertTrue(os.path.exists(expected_path), "Copied file should exist")
        self.assertTrue(os.path.exists(self.file3), "Original file should still exist")
        print("\n✅ File Copy Action Passed")

if __name__ == '__main__':
    unittest.main()
