import os
import sqlite3
import sys
import tempfile
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient


BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import sync_api


class SyncFoundationTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.temp_dir.name, "sync-test.db")
        self.original_get_db_connection = sync_api.get_db_connection

        def get_test_connection():
            conn = sqlite3.connect(self.db_path)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys=ON")
            return conn

        sync_api.get_db_connection = get_test_connection
        sync_api.ensure_sync_schema()
        app = FastAPI()
        app.include_router(sync_api.router)
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        sync_api.get_db_connection = self.original_get_db_connection
        self.temp_dir.cleanup()

    def test_pair_hello_and_change_log_are_authenticated_and_idempotent(self):
        pairing = self.client.get("/api/sync/pairing-info")
        self.assertEqual(pairing.status_code, 200)
        pairing_code = pairing.json()["pairingCode"]

        mobile_device = {
            "deviceId": "tablet-test-1",
            "name": "Test Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media", "file_transfer"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing_code, "device": mobile_device},
        )
        self.assertEqual(paired.status_code, 200)
        token = paired.json()["authToken"]
        headers = {
            "X-MySpace-Peer-Id": mobile_device["deviceId"],
            "X-MySpace-Peer-Token": token,
        }

        hello = self.client.post("/api/sync/hello", headers=headers, json={"device": mobile_device})
        self.assertEqual(hello.status_code, 200)
        self.assertEqual(hello.json()["localDevice"]["platform"], "windows")

        change = {
            "changeId": "change-1",
            "entityType": "tag",
            "entityId": "tag-sync-1",
            "operation": "upsert",
            "payload": {"name": "Example"},
            "baseRevision": 0,
        }
        first_push = self.client.post("/api/sync/changes", headers=headers, json={"changes": [change]})
        self.assertEqual(first_push.status_code, 200)
        self.assertEqual(first_push.json()["accepted"], 1)

        duplicate_push = self.client.post("/api/sync/changes", headers=headers, json={"changes": [change]})
        self.assertEqual(duplicate_push.status_code, 200)
        self.assertEqual(duplicate_push.json()["accepted"], 0)

        pulled = self.client.get("/api/sync/changes?sinceSequence=0", headers=headers)
        self.assertEqual(pulled.status_code, 200)
        self.assertEqual(len(pulled.json()["changes"]), 1)
        self.assertEqual(pulled.json()["changes"][0]["changeId"], "change-1")


if __name__ == "__main__":
    unittest.main()
