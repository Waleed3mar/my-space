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

        conn = sync_api.get_db_connection()
        try:
            shadow = conn.execute(
                "SELECT payload_json FROM sync_remote_entities WHERE entity_type = 'tag' AND entity_sync_id = 'tag-sync-1'"
            ).fetchone()
            self.assertIsNotNone(shadow)
        finally:
            conn.close()

    def test_desktop_library_manifest_and_file_download_are_authenticated(self):
        media_path = os.path.join(self.temp_dir.name, "sample.jpg")
        with open(media_path, "wb") as handle:
            handle.write(b"sample-media-bytes")

        conn = sync_api.get_db_connection()
        try:
            conn.execute(
                """
                CREATE TABLE media_assets (
                    id INTEGER PRIMARY KEY,
                    file_path TEXT UNIQUE NOT NULL,
                    file_type TEXT NOT NULL,
                    file_name TEXT NOT NULL,
                    size INTEGER,
                    created_at TEXT
                )
                """
            )
            conn.execute(
                "INSERT INTO media_assets(id, file_path, file_type, file_name, size, created_at) VALUES (1, ?, 'image', 'sample.jpg', ?, '2026-09-16T00:00:00Z')",
                (media_path, os.path.getsize(media_path)),
            )
            conn.commit()
        finally:
            conn.close()

        pairing = self.client.get("/api/sync/pairing-info")
        mobile_device = {
            "deviceId": "tablet-test-download",
            "name": "Download Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media", "file_transfer"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing.json()["pairingCode"], "device": mobile_device},
        )
        token = paired.json()["authToken"]
        headers = {
            "X-MySpace-Peer-Id": mobile_device["deviceId"],
            "X-MySpace-Peer-Token": token,
        }

        manifest = self.client.get("/api/sync/library", headers=headers)
        self.assertEqual(manifest.status_code, 200)
        items = manifest.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["displayName"], "sample.jpg")
        self.assertEqual(items[0]["replica"]["availability"], "local")

        asset_sync_id = items[0]["assetId"]
        downloaded = self.client.get(f"/api/sync/media/{asset_sync_id}/file", headers=headers)
        self.assertEqual(downloaded.status_code, 200)
        self.assertEqual(downloaded.content, b"sample-media-bytes")

        denied = self.client.get(f"/api/sync/media/{asset_sync_id}/file")
        self.assertEqual(denied.status_code, 401)

        conn = sync_api.get_db_connection()
        try:
            conn.executemany(
                "INSERT INTO media_assets(id, file_path, file_type, file_name) VALUES (?, ?, 'image', ?)",
                ((i, os.path.join(self.temp_dir.name, f'{i}.jpg'), f'{i}.jpg') for i in range(2, 10002)),
            )
            conn.commit()
        finally:
            conn.close()

        first_page = self.client.get('/api/sync/library?limit=10000', headers=headers).json()
        self.assertEqual(len(first_page['items']), 10000)
        self.assertEqual(first_page['nextAfterId'], 10000)
        last_page = self.client.get(
            '/api/sync/library?limit=10000&afterId=10000', headers=headers,
        ).json()
        self.assertEqual(len(last_page['items']), 1)
        self.assertEqual(last_page['items'][0]['metadata']['desktopLocalId'], '10001')
        self.assertIsNone(last_page['nextAfterId'])
        self.assertNotIn(last_page['items'][0]['assetId'], {item['assetId'] for item in first_page['items']})
        empty_page = self.client.get('/api/sync/library?afterId=10001', headers=headers).json()
        self.assertEqual(empty_page['items'], [])
        self.assertIsNone(empty_page['nextAfterId'])

    def test_desktop_controls_pairing_and_revokes_trusted_devices(self):
        status = self.client.get("/api/sync/desktop-status")
        self.assertEqual(status.status_code, 200)
        self.assertTrue(status.json()["pairingEnabled"])
        self.assertEqual(status.json()["apiPort"], 18472)

        disabled = self.client.patch(
            "/api/sync/desktop-settings",
            json={"pairingEnabled": False},
        )
        self.assertEqual(disabled.status_code, 200)
        self.assertFalse(disabled.json()["pairingEnabled"])

        device = {
            "deviceId": "tablet-desktop-controls",
            "name": "Controlled Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        pairing_code = self.client.get("/api/sync/pairing-info").json()["pairingCode"]
        denied = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing_code, "device": device},
        )
        self.assertEqual(denied.status_code, 403)

        self.client.patch("/api/sync/desktop-settings", json={"pairingEnabled": True})
        refreshed = self.client.post("/api/sync/pairing-code/refresh")
        self.assertEqual(refreshed.status_code, 200)
        self.assertEqual(len(refreshed.json()["pairingCode"]), 6)

        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": refreshed.json()["pairingCode"], "device": device},
        )
        self.assertEqual(paired.status_code, 200)
        peers = self.client.get("/api/sync/desktop-status").json()["peers"]
        self.assertEqual([peer["deviceId"] for peer in peers], [device["deviceId"]])

        revoked = self.client.delete(f"/api/sync/peers/{device['deviceId']}")
        self.assertEqual(revoked.status_code, 200)
        self.assertEqual(self.client.get("/api/sync/desktop-status").json()["peers"], [])


if __name__ == "__main__":
    unittest.main()
