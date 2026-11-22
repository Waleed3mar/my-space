import json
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
            "entityType": "media_asset",
            "entityId": "asset-sync-1",
            "operation": "upsert",
            "payload": {
                "kind": "image",
                "displayName": "Example.jpg",
                "metadata": {"source": "android-saf"},
                "revision": 0,
            },
            "baseRevision": 0,
        }
        first_push = self.client.post("/api/sync/changes", headers=headers, json={"changes": [change]})
        self.assertEqual(first_push.status_code, 200)
        self.assertEqual(first_push.json()["accepted"], 1)
        self.assertEqual(first_push.json()["results"][0]["status"], "applied")
        self.assertEqual(first_push.json()["results"][0]["revision"], 1)

        duplicate_push = self.client.post("/api/sync/changes", headers=headers, json={"changes": [change]})
        self.assertEqual(duplicate_push.status_code, 200)
        self.assertEqual(duplicate_push.json()["accepted"], 0)
        self.assertTrue(duplicate_push.json()["results"][0]["duplicate"])
        self.assertEqual(duplicate_push.json()["results"][0]["status"], "applied")

        pulled = self.client.get("/api/sync/changes?sinceSequence=0", headers=headers)
        self.assertEqual(pulled.status_code, 200)
        self.assertEqual(len(pulled.json()["changes"]), 1)
        self.assertEqual(pulled.json()["changes"][0]["changeId"], "change-1")
        self.assertEqual(pulled.json()["changes"][0]["revision"], 1)

        conn = sync_api.get_db_connection()
        try:
            shadow = conn.execute(
                "SELECT payload_json, revision FROM sync_remote_entities WHERE entity_type = 'media_asset' AND entity_sync_id = 'asset-sync-1'"
            ).fetchone()
            self.assertIsNotNone(shadow)
            self.assertEqual(shadow["revision"], 1)
            self.assertEqual(json.loads(shadow["payload_json"])["revision"], 1)
        finally:
            conn.close()

    def test_duplicate_change_id_must_match_original_envelope_and_peer(self):
        pairing = self.client.get("/api/sync/pairing-info").json()
        first_device = {
            "deviceId": "tablet-duplicate-owner",
            "name": "Duplicate Owner",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        first_pair = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": first_device},
        ).json()
        first_headers = {
            "X-MySpace-Peer-Id": first_device["deviceId"],
            "X-MySpace-Peer-Token": first_pair["authToken"],
        }
        original = {
            "changeId": "shared-change-id",
            "entityType": "media_asset",
            "entityId": "asset-original",
            "operation": "upsert",
            "payload": {"kind": "image", "displayName": "Original.jpg", "metadata": {}},
            "baseRevision": 0,
        }
        first = self.client.post(
            "/api/sync/changes", headers=first_headers, json={"changes": [original]}
        ).json()
        self.assertEqual(first["results"][0]["status"], "applied")

        mutated = {
            **original,
            "entityId": "asset-mutated",
            "payload": {"kind": "image", "displayName": "Mutated.jpg", "metadata": {}},
        }
        collision = self.client.post(
            "/api/sync/changes", headers=first_headers, json={"changes": [mutated]}
        ).json()
        self.assertEqual(collision["accepted"], 0)
        self.assertTrue(collision["results"][0]["duplicate"])
        self.assertEqual(collision["results"][0]["status"], "rejected")
        self.assertIn("changeId", collision["results"][0]["reason"])

        refreshed = self.client.post("/api/sync/pairing-code/refresh").json()
        second_device = {
            "deviceId": "tablet-duplicate-other",
            "name": "Duplicate Other",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        second_pair = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": refreshed["pairingCode"], "device": second_device},
        ).json()
        second_headers = {
            "X-MySpace-Peer-Id": second_device["deviceId"],
            "X-MySpace-Peer-Token": second_pair["authToken"],
        }
        cross_peer = self.client.post(
            "/api/sync/changes", headers=second_headers, json={"changes": [original]}
        ).json()
        self.assertEqual(cross_peer["accepted"], 0)
        self.assertEqual(cross_peer["results"][0]["status"], "rejected")

        conn = sync_api.get_db_connection()
        try:
            row = conn.execute(
                "SELECT origin_device_id, entity_sync_id, payload_json FROM sync_change_log WHERE change_id = ?",
                ("shared-change-id",),
            ).fetchone()
            self.assertEqual(row["origin_device_id"], first_device["deviceId"])
            self.assertEqual(row["entity_sync_id"], "asset-original")
            self.assertEqual(json.loads(row["payload_json"])["displayName"], "Original.jpg")
        finally:
            conn.close()

    def test_sync_id_cannot_be_reused_across_entity_types(self):
        conn = sync_api.get_db_connection()
        try:
            sync_api._bind_sync_id(conn, "tag", 1, "shared-sync-id")
            with self.assertRaises(sync_api.SyncApplyError):
                sync_api._bind_sync_id(conn, "album", 1, "shared-sync-id")
            conn.rollback()
        finally:
            conn.close()

    def test_change_apply_conflicts_rejections_and_replica_materialization(self):
        pairing = self.client.get("/api/sync/pairing-info").json()
        mobile_device = {
            "deviceId": "tablet-apply-1",
            "name": "Apply Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media", "file_transfer"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": mobile_device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": mobile_device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }

        asset = {
            "changeId": "asset-create",
            "entityType": "media_asset",
            "entityId": "android-asset-1",
            "operation": "upsert",
            "payload": {
                "kind": "image",
                "displayName": "Android One.jpg",
                "metadata": {"source": "android-saf"},
            },
            "baseRevision": 0,
        }
        created = self.client.post("/api/sync/changes", headers=headers, json={"changes": [asset]}).json()
        self.assertEqual(created["results"][0]["status"], "applied")
        self.assertEqual(created["results"][0]["revision"], 1)

        stale = {
            **asset,
            "changeId": "asset-stale",
            "payload": {**asset["payload"], "displayName": "Stale Rename.jpg"},
            "baseRevision": 0,
        }
        conflict = self.client.post("/api/sync/changes", headers=headers, json={"changes": [stale]}).json()
        self.assertEqual(conflict["results"][0]["status"], "conflict")
        self.assertEqual(conflict["results"][0]["revision"], 1)

        unsupported = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "tag-not-ready",
                "entityType": "tag",
                "entityId": "tag-1",
                "operation": "upsert",
                "payload": {"name": "Example"},
                "baseRevision": 0,
            }]},
        ).json()
        self.assertEqual(unsupported["results"][0]["status"], "rejected")

        replica = {
            "changeId": "replica-create",
            "entityType": "media_replica",
            "entityId": "replica-1",
            "operation": "upsert",
            "payload": {
                "replicaId": "replica-1",
                "assetId": "android-asset-1",
                "deviceId": mobile_device["deviceId"],
                "sizeBytes": 123,
                "fingerprint": "abc",
                "availability": "local",
            },
            "baseRevision": 0,
        }
        replica_result = self.client.post(
            "/api/sync/changes", headers=headers, json={"changes": [replica]}
        ).json()
        self.assertEqual(replica_result["results"][0]["status"], "applied")
        self.assertEqual(replica_result["results"][0]["revision"], 1)

        spoofed = {
            **replica,
            "changeId": "replica-spoofed",
            "entityId": "replica-spoofed",
            "payload": {
                **replica["payload"],
                "replicaId": "replica-spoofed",
                "deviceId": "another-device",
            },
        }
        spoof_result = self.client.post(
            "/api/sync/changes", headers=headers, json={"changes": [spoofed]}
        ).json()
        self.assertEqual(spoof_result["results"][0]["status"], "rejected")

        conn = sync_api.get_db_connection()
        try:
            shadow = conn.execute(
                "SELECT payload_json, revision FROM sync_remote_entities WHERE entity_type='media_asset' AND entity_sync_id='android-asset-1'"
            ).fetchone()
            self.assertEqual(json.loads(shadow["payload_json"])["displayName"], "Android One.jpg")
            self.assertEqual(shadow["revision"], 1)
            replica_row = conn.execute(
                "SELECT * FROM media_replicas WHERE replica_id='replica-1'"
            ).fetchone()
            self.assertEqual(replica_row["asset_sync_id"], "android-asset-1")
            self.assertEqual(replica_row["device_id"], mobile_device["deviceId"])
            self.assertIsNone(replica_row["local_path"])
            self.assertEqual(replica_row["availability"], "remote")
            self.assertIsNone(conn.execute(
                "SELECT * FROM media_replicas WHERE replica_id='replica-spoofed'"
            ).fetchone())
        finally:
            conn.close()

        pulled = self.client.get("/api/sync/changes?sinceSequence=0", headers=headers).json()
        self.assertEqual(
            [item["changeId"] for item in pulled["changes"]],
            ["asset-create", "replica-create"],
        )
        self.assertEqual(pulled["latestSequence"], 5)

        deleted = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "replica-delete",
                "entityType": "media_replica",
                "entityId": "replica-1",
                "operation": "delete",
                "payload": {"replicaId": "replica-1"},
                "baseRevision": 1,
            }]},
        ).json()
        self.assertEqual(deleted["results"][0]["status"], "applied")
        self.assertEqual(deleted["results"][0]["revision"], 2)
        conn = sync_api.get_db_connection()
        try:
            self.assertIsNone(conn.execute(
                "SELECT 1 FROM media_replicas WHERE replica_id='replica-1'"
            ).fetchone())
        finally:
            conn.close()

    def test_desktop_metadata_reconciliation_publishes_revisioned_deltas_and_tombstones(self):
        conn = sync_api.get_db_connection()
        try:
            conn.executescript(
                """
                CREATE TABLE tags (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1,
                    aliases TEXT,
                    description TEXT DEFAULT '',
                    favorite INTEGER DEFAULT 0,
                    parent_id INTEGER,
                    avatar_id INTEGER
                );
                CREATE TABLE albums (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1
                );
                CREATE TABLE characters (
                    id INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    alias TEXT,
                    bio TEXT,
                    age INTEGER,
                    nationality TEXT,
                    gender TEXT,
                    race TEXT,
                    rating INTEGER DEFAULT 0,
                    tags TEXT,
                    custom_fields TEXT,
                    root_folder TEXT,
                    favorite INTEGER DEFAULT 0,
                    hidden INTEGER DEFAULT 0,
                    archived INTEGER DEFAULT 0,
                    avatar_id INTEGER,
                    banner_id INTEGER
                );
                INSERT INTO tags(id, name, aliases, description) VALUES (1, 'Portrait', '["face"]', 'Portrait tag');
                INSERT INTO albums(id, name, is_active) VALUES (7, 'Main Album', 1);
                INSERT INTO characters(
                    id, name, alias, age, tags, custom_fields, root_folder, favorite
                ) VALUES (4, 'Ava', 'A', 25, '["lead"]', '{"eye":"blue"}', 'D:/Private/Characters/Ava', 1);
                """
            )
            conn.commit()
        finally:
            conn.close()

        pairing = self.client.get("/api/sync/pairing-info").json()
        mobile_device = {
            "deviceId": "tablet-metadata-pull",
            "name": "Metadata Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": mobile_device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": mobile_device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }

        first = self.client.get("/api/sync/changes?sinceSequence=0", headers=headers).json()
        by_type = {change["entityType"]: change for change in first["changes"]}
        self.assertEqual(set(by_type), {"tag", "album", "character"})
        self.assertEqual({change["revision"] for change in first["changes"]}, {1})
        self.assertEqual(by_type["tag"]["payload"]["aliases"], ["face"])
        self.assertEqual(by_type["character"]["payload"]["customFields"], {"eye": "blue"})
        self.assertNotIn("rootFolder", by_type["character"]["payload"])
        self.assertNotIn("root_folder", by_type["character"]["payload"])
        first_latest = first["latestSequence"]

        unchanged = self.client.get(
            f"/api/sync/changes?sinceSequence={first_latest}", headers=headers
        ).json()
        self.assertEqual(unchanged["changes"], [])
        self.assertEqual(unchanged["latestSequence"], first_latest)

        conn = sync_api.get_db_connection()
        try:
            conn.execute("UPDATE tags SET description = 'Updated portrait tag' WHERE id = 1")
            conn.execute("DELETE FROM albums WHERE id = 7")
            conn.commit()
        finally:
            conn.close()

        second = self.client.get(
            f"/api/sync/changes?sinceSequence={first_latest}", headers=headers
        ).json()
        self.assertEqual(len(second["changes"]), 2)
        second_by_type = {change["entityType"]: change for change in second["changes"]}
        self.assertEqual(second_by_type["tag"]["operation"], "upsert")
        self.assertEqual(second_by_type["tag"]["revision"], 2)
        self.assertEqual(second_by_type["tag"]["payload"]["description"], "Updated portrait tag")
        self.assertEqual(second_by_type["album"]["operation"], "delete")
        self.assertEqual(second_by_type["album"]["revision"], 2)
        self.assertIsNotNone(second_by_type["album"]["payload"]["deletedAt"])

    def test_desktop_relationship_reconciliation_emits_links_and_unlinks(self):
        conn = sync_api.get_db_connection()
        try:
            conn.executescript(
                """
                CREATE TABLE tags (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1
                );
                CREATE TABLE albums (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1
                );
                CREATE TABLE characters (
                    id INTEGER PRIMARY KEY,
                    name TEXT NOT NULL
                );
                CREATE TABLE studios (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1
                );
                CREATE TABLE media_assets (
                    id INTEGER PRIMARY KEY,
                    file_path TEXT UNIQUE NOT NULL,
                    file_type TEXT NOT NULL,
                    file_name TEXT NOT NULL,
                    album_id INTEGER,
                    studio_id INTEGER
                );
                CREATE TABLE media_tags (
                    media_id INTEGER NOT NULL,
                    tag_id INTEGER NOT NULL,
                    PRIMARY KEY(media_id, tag_id)
                );
                CREATE TABLE character_media (
                    character_id INTEGER NOT NULL,
                    media_asset_id INTEGER NOT NULL,
                    linked_at TEXT,
                    PRIMARY KEY(character_id, media_asset_id)
                );
                INSERT INTO tags(id, name) VALUES (1, 'Portrait');
                INSERT INTO albums(id, name) VALUES (2, 'Main');
                INSERT INTO characters(id, name) VALUES (3, 'Ava');
                INSERT INTO studios(id, name) VALUES (4, 'Studio A');
                INSERT INTO media_assets(id, file_path, file_type, file_name, album_id, studio_id)
                    VALUES (10, 'D:/media/a.jpg', 'image', 'a.jpg', 2, 4);
                INSERT INTO media_tags(media_id, tag_id) VALUES (10, 1);
                INSERT INTO character_media(character_id, media_asset_id) VALUES (3, 10);
                """
            )
            conn.commit()
        finally:
            conn.close()

        pairing = self.client.get("/api/sync/pairing-info").json()
        device = {
            "deviceId": "tablet-relations",
            "name": "Relations Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }

        first = self.client.get("/api/sync/changes?sinceSequence=0&limit=100", headers=headers).json()
        relation_changes = {
            change["entityType"]: change
            for change in first["changes"]
            if change["entityType"] in {"media_tag", "media_album", "media_studio", "character_media"}
        }
        self.assertEqual(set(relation_changes), {"media_tag", "media_album", "media_studio", "character_media"})
        self.assertEqual(relation_changes["media_tag"]["operation"], "link")
        self.assertEqual(relation_changes["character_media"]["operation"], "link")
        self.assertEqual(relation_changes["media_album"]["operation"], "upsert")
        self.assertEqual(relation_changes["media_studio"]["operation"], "upsert")
        first_latest = first["latestSequence"]

        conn = sync_api.get_db_connection()
        try:
            conn.execute("DELETE FROM media_tags WHERE media_id = 10 AND tag_id = 1")
            conn.execute("UPDATE media_assets SET album_id = NULL WHERE id = 10")
            conn.execute("UPDATE media_assets SET studio_id = NULL WHERE id = 10")
            conn.execute("DELETE FROM character_media WHERE character_id = 3 AND media_asset_id = 10")
            conn.commit()
        finally:
            conn.close()

        second = self.client.get(
            f"/api/sync/changes?sinceSequence={first_latest}&limit=100", headers=headers
        ).json()
        relation_changes = {
            change["entityType"]: change
            for change in second["changes"]
            if change["entityType"] in {"media_tag", "media_album", "media_studio", "character_media"}
        }
        self.assertEqual(relation_changes["media_tag"]["operation"], "unlink")
        self.assertEqual(relation_changes["media_tag"]["revision"], 2)
        self.assertEqual(relation_changes["character_media"]["operation"], "unlink")
        self.assertEqual(relation_changes["character_media"]["revision"], 2)
        self.assertEqual(relation_changes["media_album"]["operation"], "delete")
        self.assertEqual(relation_changes["media_album"]["revision"], 2)
        self.assertEqual(relation_changes["media_studio"]["operation"], "delete")
        self.assertEqual(relation_changes["media_studio"]["revision"], 2)

    def test_mixed_push_batch_isolates_applied_conflict_and_rejected_results(self):
        pairing = self.client.get("/api/sync/pairing-info").json()
        device = {
            "deviceId": "tablet-mixed-batch",
            "name": "Mixed Batch Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }
        seeded = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={
                "changes": [{
                    "changeId": "mixed-seed",
                    "entityType": "media_asset",
                    "entityId": "mixed-existing",
                    "operation": "upsert",
                    "payload": {"kind": "image", "displayName": "Seed.jpg", "metadata": {}},
                    "baseRevision": 0,
                }]
            },
        ).json()
        self.assertEqual(seeded["results"][0]["revision"], 1)

        batch = [
            {
                "changeId": "mixed-applied-before",
                "entityType": "media_asset",
                "entityId": "mixed-before",
                "operation": "upsert",
                "payload": {"kind": "image", "displayName": "Before.jpg", "metadata": {}},
                "baseRevision": 0,
            },
            {
                "changeId": "mixed-conflict",
                "entityType": "media_asset",
                "entityId": "mixed-existing",
                "operation": "upsert",
                "payload": {"kind": "image", "displayName": "Stale.jpg", "metadata": {}},
                "baseRevision": 0,
            },
            {
                "changeId": "mixed-rejected",
                "entityType": "not_supported",
                "entityId": "mixed-unsupported",
                "operation": "upsert",
                "payload": {"value": 1},
                "baseRevision": 0,
            },
            {
                "changeId": "mixed-applied-after",
                "entityType": "media_asset",
                "entityId": "mixed-after",
                "operation": "upsert",
                "payload": {"kind": "image", "displayName": "After.jpg", "metadata": {}},
                "baseRevision": 0,
            },
        ]
        result = self.client.post(
            "/api/sync/changes", headers=headers, json={"changes": batch}
        ).json()
        self.assertEqual(
            [item["status"] for item in result["results"]],
            ["applied", "conflict", "rejected", "applied"],
        )
        self.assertEqual(result["results"][1]["revision"], 1)
        self.assertEqual(result["results"][3]["revision"], 1)

        conn = sync_api.get_db_connection()
        try:
            rows = conn.execute(
                "SELECT entity_sync_id, revision FROM sync_remote_entities WHERE entity_type='media_asset'"
            ).fetchall()
            revisions = {row["entity_sync_id"]: row["revision"] for row in rows}
            self.assertEqual(revisions["mixed-existing"], 1)
            self.assertEqual(revisions["mixed-before"], 1)
            self.assertEqual(revisions["mixed-after"], 1)
            self.assertIsNone(conn.execute(
                "SELECT 1 FROM sync_remote_entities WHERE entity_sync_id='mixed-unsupported'"
            ).fetchone())
        finally:
            conn.close()

    def test_pull_pagination_advances_across_page_of_only_blocked_rows(self):
        pairing = self.client.get("/api/sync/pairing-info").json()
        device = {
            "deviceId": "tablet-blocked-page",
            "name": "Blocked Page Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }

        rejected_changes = [
            {
                "changeId": f"blocked-page-{index}",
                "entityType": "not_supported",
                "entityId": f"blocked-entity-{index}",
                "operation": "upsert",
                "payload": {"index": index},
                "baseRevision": 0,
            }
            for index in range(2)
        ]
        applied_change = {
            "changeId": "blocked-page-applied",
            "entityType": "media_asset",
            "entityId": "blocked-page-asset",
            "operation": "upsert",
            "payload": {"kind": "image", "displayName": "Later.jpg", "metadata": {}},
            "baseRevision": 0,
        }
        pushed = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [*rejected_changes, applied_change]},
        ).json()
        self.assertEqual(
            [item["status"] for item in pushed["results"]],
            ["rejected", "rejected", "applied"],
        )

        first = self.client.get(
            "/api/sync/changes?sinceSequence=0&limit=2", headers=headers
        ).json()
        self.assertEqual(first["changes"], [])
        self.assertTrue(first["hasMore"])
        self.assertEqual(first["latestSequence"], 2)

        second = self.client.get(
            "/api/sync/changes?sinceSequence=2&limit=2", headers=headers
        ).json()
        self.assertEqual([item["changeId"] for item in second["changes"]], ["blocked-page-applied"])
        self.assertFalse(second["hasMore"])
        self.assertEqual(second["latestSequence"], 3)

    def test_change_pull_reports_pagination_without_losing_cursor_progress(self):
        pairing = self.client.get("/api/sync/pairing-info").json()
        device = {
            "deviceId": "tablet-change-pages",
            "name": "Paging Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }
        changes = [
            {
                "changeId": f"page-asset-{index}",
                "entityType": "media_asset",
                "entityId": f"page-asset-{index}",
                "operation": "upsert",
                "payload": {"kind": "image", "displayName": f"{index}.jpg", "metadata": {}},
                "baseRevision": 0,
            }
            for index in range(3)
        ]
        pushed = self.client.post(
            "/api/sync/changes", headers=headers, json={"changes": changes}
        ).json()
        self.assertEqual(pushed["accepted"], 3)

        first = self.client.get("/api/sync/changes?sinceSequence=0&limit=2", headers=headers).json()
        self.assertEqual(len(first["changes"]), 2)
        self.assertTrue(first["hasMore"])
        self.assertEqual(first["latestSequence"], 2)

        second = self.client.get(
            f"/api/sync/changes?sinceSequence={first['latestSequence']}&limit=2",
            headers=headers,
        ).json()
        self.assertEqual(len(second["changes"]), 1)
        self.assertFalse(second["hasMore"])
        self.assertEqual(second["latestSequence"], 3)

    def test_remote_metadata_materializes_and_stale_remote_edit_conflicts_with_newer_desktop_edit(self):
        conn = sync_api.get_db_connection()
        try:
            conn.executescript(
                """
                CREATE TABLE tags (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1,
                    avatar_id INTEGER,
                    aliases TEXT,
                    description TEXT DEFAULT '',
                    favorite INTEGER DEFAULT 0,
                    parent_id INTEGER
                );
                CREATE TABLE albums (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1
                );
                CREATE TABLE characters (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    alias TEXT,
                    bio TEXT,
                    age INTEGER,
                    nationality TEXT,
                    gender TEXT,
                    race TEXT,
                    avatar_id INTEGER,
                    banner_id INTEGER,
                    rating INTEGER DEFAULT 0,
                    tags TEXT,
                    custom_fields TEXT,
                    favorite INTEGER DEFAULT 0,
                    hidden INTEGER DEFAULT 0,
                    archived INTEGER DEFAULT 0,
                    updated_at TEXT
                );
                CREATE TABLE media_assets (
                    id INTEGER PRIMARY KEY,
                    file_path TEXT UNIQUE NOT NULL,
                    file_type TEXT NOT NULL,
                    file_name TEXT NOT NULL,
                    album_id INTEGER
                );
                CREATE TABLE media_tags (
                    media_id INTEGER NOT NULL,
                    tag_id INTEGER NOT NULL,
                    PRIMARY KEY(media_id, tag_id)
                );
                CREATE TABLE character_media (
                    character_id INTEGER NOT NULL,
                    media_asset_id INTEGER NOT NULL,
                    linked_at TEXT,
                    PRIMARY KEY(character_id, media_asset_id)
                );
                INSERT INTO media_assets(id, file_path, file_type, file_name)
                    VALUES (10, 'D:/media/local.jpg', 'image', 'local.jpg');
                """
            )
            asset_sync_id = sync_api._get_or_create_sync_id_conn(conn, "media_asset", "10")
            conn.commit()
        finally:
            conn.close()

        pairing = self.client.get("/api/sync/pairing-info").json()
        device = {
            "deviceId": "tablet-domain-apply",
            "name": "Domain Apply Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }

        changes = [
            {
                "changeId": "remote-tag-create",
                "entityType": "tag",
                "entityId": "remote-tag-1",
                "operation": "upsert",
                "payload": {
                    "name": "Remote Tag",
                    "isActive": True,
                    "aliases": ["rt"],
                    "description": "From tablet",
                    "favorite": False,
                },
                "baseRevision": 0,
            },
            {
                "changeId": "remote-album-create",
                "entityType": "album",
                "entityId": "remote-album-1",
                "operation": "upsert",
                "payload": {"name": "Remote Album", "isActive": True},
                "baseRevision": 0,
            },
            {
                "changeId": "remote-character-create",
                "entityType": "character",
                "entityId": "remote-character-1",
                "operation": "upsert",
                "payload": {
                    "name": "Remote Character",
                    "alias": "RC",
                    "age": 23,
                    "rating": 4,
                    "tags": ["lead"],
                    "customFields": {"eye": "green"},
                    "favorite": True,
                    "avatarAssetId": asset_sync_id,
                },
                "baseRevision": 0,
            },
            {
                "changeId": "remote-media-tag-link",
                "entityType": "media_tag",
                "entityId": "remote-media-tag-1",
                "operation": "link",
                "payload": {"assetId": asset_sync_id, "tagId": "remote-tag-1"},
                "baseRevision": 0,
            },
            {
                "changeId": "remote-media-album-link",
                "entityType": "media_album",
                "entityId": "remote-media-album-1",
                "operation": "upsert",
                "payload": {"assetId": asset_sync_id, "albumId": "remote-album-1"},
                "baseRevision": 0,
            },
            {
                "changeId": "remote-character-media-link",
                "entityType": "character_media",
                "entityId": "remote-character-media-1",
                "operation": "link",
                "payload": {"characterId": "remote-character-1", "assetId": asset_sync_id},
                "baseRevision": 0,
            },
        ]
        result = self.client.post(
            "/api/sync/changes", headers=headers, json={"changes": changes}
        ).json()
        self.assertEqual(result["accepted"], 6)
        self.assertEqual({item["status"] for item in result["results"]}, {"applied"})

        conn = sync_api.get_db_connection()
        try:
            tag = conn.execute("SELECT * FROM tags WHERE name = 'Remote Tag'").fetchone()
            album = conn.execute("SELECT * FROM albums WHERE name = 'Remote Album'").fetchone()
            character = conn.execute("SELECT * FROM characters WHERE name = 'Remote Character'").fetchone()
            self.assertIsNotNone(tag)
            self.assertIsNotNone(album)
            self.assertIsNotNone(character)
            self.assertEqual(json.loads(tag["aliases"]), ["rt"])
            self.assertEqual(json.loads(character["custom_fields"]), {"eye": "green"})
            self.assertEqual(character["avatar_id"], 10)
            self.assertIsNotNone(conn.execute(
                "SELECT 1 FROM media_tags WHERE media_id = 10 AND tag_id = ?", (tag["id"],)
            ).fetchone())
            self.assertEqual(
                conn.execute("SELECT album_id FROM media_assets WHERE id = 10").fetchone()["album_id"],
                album["id"],
            )
            self.assertIsNotNone(conn.execute(
                "SELECT 1 FROM character_media WHERE character_id = ? AND media_asset_id = 10",
                (character["id"],),
            ).fetchone())
            self.assertIsNotNone(conn.execute(
                "SELECT linked_at FROM character_media WHERE character_id = ? AND media_asset_id = 10",
                (character["id"],),
            ).fetchone()["linked_at"])

            conn.execute("UPDATE tags SET description = 'Desktop wins this edit' WHERE id = ?", (tag["id"],))
            conn.commit()
        finally:
            conn.close()

        stale = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "remote-tag-stale-update",
                "entityType": "tag",
                "entityId": "remote-tag-1",
                "operation": "upsert",
                "payload": {
                    "name": "Remote Tag",
                    "isActive": True,
                    "aliases": ["rt"],
                    "description": "Stale tablet edit",
                    "favorite": False,
                },
                "baseRevision": 1,
            }]},
        ).json()
        self.assertEqual(stale["results"][0]["status"], "conflict")
        self.assertEqual(stale["results"][0]["revision"], 2)

        conn = sync_api.get_db_connection()
        try:
            self.assertEqual(
                conn.execute("SELECT description FROM tags WHERE name = 'Remote Tag'").fetchone()["description"],
                "Desktop wins this edit",
            )
        finally:
            conn.close()

        root_folder_attempt = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "remote-character-root-folder",
                "entityType": "character",
                "entityId": "remote-character-1",
                "operation": "upsert",
                "payload": {"name": "Remote Character", "rootFolder": "D:/must-not-sync"},
                "baseRevision": 1,
            }]},
        ).json()
        self.assertEqual(root_folder_attempt["results"][0]["status"], "rejected")

    def test_remote_metadata_create_then_rename_advances_revision_on_same_entity(self):
        conn = sync_api.get_db_connection()
        try:
            conn.execute(
                """
                CREATE TABLE albums (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT UNIQUE NOT NULL,
                    is_active INTEGER DEFAULT 1
                )
                """
            )
            conn.commit()
        finally:
            conn.close()

        pairing = self.client.get("/api/sync/pairing-info").json()
        device = {
            "deviceId": "tablet-metadata-edit-chain",
            "name": "Metadata Edit Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": pairing["pairingCode"], "device": device},
        ).json()
        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": paired["authToken"],
        }

        created = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "album-create-chain",
                "entityType": "album",
                "entityId": "tablet-album-chain",
                "operation": "upsert",
                "payload": {"name": "Tablet Album", "isActive": True},
                "baseRevision": 0,
            }]},
        ).json()
        self.assertEqual(created["results"][0]["status"], "applied")
        self.assertEqual(created["results"][0]["revision"], 1)

        conn = sync_api.get_db_connection()
        try:
            original = conn.execute(
                "SELECT id FROM albums WHERE name = 'Tablet Album'"
            ).fetchone()
            self.assertIsNotNone(original)
            original_id = original["id"]
        finally:
            conn.close()

        renamed = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "album-rename-chain",
                "entityType": "album",
                "entityId": "tablet-album-chain",
                "operation": "upsert",
                "payload": {"name": "Tablet Album Renamed", "isActive": True},
                "baseRevision": 1,
            }]},
        ).json()
        self.assertEqual(renamed["results"][0]["status"], "applied")
        self.assertEqual(renamed["results"][0]["revision"], 2)

        conn = sync_api.get_db_connection()
        try:
            row = conn.execute(
                "SELECT id, name FROM albums WHERE id = ?",
                (original_id,),
            ).fetchone()
            self.assertEqual(row["name"], "Tablet Album Renamed")
            remote = conn.execute(
                """
                SELECT revision
                FROM sync_remote_entities
                WHERE entity_type = 'album' AND entity_sync_id = 'tablet-album-chain'
                """
            ).fetchone()
            self.assertEqual(remote["revision"], 2)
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
                    source_domain TEXT,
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

        remote_asset_id = "tablet-upload-asset"
        created = self.client.post(
            "/api/sync/changes",
            headers=headers,
            json={"changes": [{
                "changeId": "tablet-upload-asset-create",
                "entityType": "media_asset",
                "entityId": remote_asset_id,
                "operation": "upsert",
                "payload": {"kind": "image", "displayName": "tablet.jpg", "metadata": {}},
                "baseRevision": 0,
            }]},
        )
        self.assertEqual(created.json()["results"][0]["status"], "applied")
        upload_body = b"tablet-upload-bytes"
        uploaded = self.client.put(
            f"/api/sync/media/{remote_asset_id}/file",
            headers={**headers, "X-MySpace-File-Size": str(len(upload_body)), "Content-Type": "image/jpeg"},
            content=upload_body,
        )
        self.assertEqual(uploaded.status_code, 200)
        self.assertEqual(uploaded.json()["bytes"], len(upload_body))
        round_trip = self.client.get(f"/api/sync/media/{remote_asset_id}/file", headers=headers)
        self.assertEqual(round_trip.content, upload_body)

        second_pairing = self.client.get("/api/sync/pairing-info").json()
        second_device = {
            "deviceId": "tablet-test-download-other",
            "name": "Other Download Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media", "file_transfer"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        second_paired = self.client.post(
            "/api/sync/pair",
            json={"pairingCode": second_pairing["pairingCode"], "device": second_device},
        )
        second_headers = {
            "X-MySpace-Peer-Id": second_device["deviceId"],
            "X-MySpace-Peer-Token": second_paired.json()["authToken"],
            "X-MySpace-File-Size": str(len(upload_body)),
            "Content-Type": "image/jpeg",
        }
        hijack = self.client.put(
            f"/api/sync/media/{remote_asset_id}/file",
            headers=second_headers,
            content=b"malicious-overwrite",
        )
        self.assertEqual(hijack.status_code, 403)
        unchanged = self.client.get(f"/api/sync/media/{remote_asset_id}/file", headers=headers)
        self.assertEqual(unchanged.content, upload_body)

        upload_denied = self.client.put(f"/api/sync/media/{remote_asset_id}/file", content=upload_body)
        self.assertEqual(upload_denied.status_code, 401)

        conn = sync_api.get_db_connection()
        try:
            conn.executemany(
                "INSERT INTO media_assets(id, file_path, file_type, file_name) VALUES (?, ?, 'image', ?)",
                ((i, os.path.join(self.temp_dir.name, f'{i}.jpg'), f'{i}.jpg') for i in range(3, 10003)),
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
        self.assertEqual(len(last_page['items']), 2)
        self.assertEqual(
            [item['metadata']['desktopLocalId'] for item in last_page['items']],
            ['10001', '10002'],
        )
        self.assertIsNone(last_page['nextAfterId'])
        first_page_ids = {item['assetId'] for item in first_page['items']}
        self.assertTrue(all(item['assetId'] not in first_page_ids for item in last_page['items']))
        empty_page = self.client.get('/api/sync/library?afterId=10002', headers=headers).json()
        self.assertEqual(empty_page['items'], [])
        self.assertIsNone(empty_page['nextAfterId'])

    def test_media_thumbnails_and_range_downloads(self):
        from PIL import Image

        os.environ['MY_SPACE_THUMB_CACHE'] = os.path.join(self.temp_dir.name, 'thumbs')
        image_path = os.path.join(self.temp_dir.name, 'thumb-sample.jpg')
        Image.new('RGB', (800, 600), (200, 30, 30)).save(image_path, 'JPEG')

        video_path = os.path.join(self.temp_dir.name, 'thumb-sample.mp4')
        video_available = False
        try:
            import cv2
            import numpy

            writer = cv2.VideoWriter(video_path, cv2.VideoWriter_fourcc(*'mp4v'), 5, (64, 64))
            for shade in range(5):
                writer.write(numpy.full((64, 64, 3), shade * 40, dtype=numpy.uint8))
            writer.release()
            video_available = os.path.isfile(video_path) and os.path.getsize(video_path) > 0
        except Exception:
            video_available = False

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
                "INSERT INTO media_assets(id, file_path, file_type, file_name) VALUES (1, ?, 'image', 'thumb-sample.jpg')",
                (image_path,),
            )
            if video_available:
                conn.execute(
                    "INSERT INTO media_assets(id, file_path, file_type, file_name) VALUES (2, ?, 'video', 'thumb-sample.mp4')",
                    (video_path,),
                )
            conn.commit()
        finally:
            conn.close()

        pairing = self.client.get('/api/sync/pairing-info')
        mobile_device = {
            'deviceId': 'tablet-test-thumb',
            'name': 'Thumb Tablet',
            'deviceType': 'tablet',
            'platform': 'android',
            'capabilities': ['local_media', 'file_transfer'],
            'protocolVersion': sync_api.SYNC_PROTOCOL_VERSION,
        }
        paired = self.client.post(
            '/api/sync/pair',
            json={'pairingCode': pairing.json()['pairingCode'], 'device': mobile_device},
        )
        headers = {
            'X-MySpace-Peer-Id': mobile_device['deviceId'],
            'X-MySpace-Peer-Token': paired.json()['authToken'],
        }
        items = self.client.get('/api/sync/library?limit=10', headers=headers).json()['items']
        by_name = {item['displayName']: item for item in items}
        image_id = by_name['thumb-sample.jpg']['assetId']

        thumb = self.client.get(f'/api/sync/media/{image_id}/thumbnail', headers=headers)
        self.assertEqual(thumb.status_code, 200)
        self.assertIn('image/jpeg', thumb.headers['content-type'])
        self.assertTrue(thumb.content.startswith(b'\xff\xd8'))
        cached = self.client.get(f'/api/sync/media/{image_id}/thumbnail?size=160', headers=headers)
        self.assertEqual(cached.status_code, 200)
        self.assertTrue(cached.content.startswith(b'\xff\xd8'))

        denied = self.client.get(f'/api/sync/media/{image_id}/thumbnail')
        self.assertEqual(denied.status_code, 401)
        unknown = self.client.get('/api/sync/media/does-not-exist/thumbnail', headers=headers)
        self.assertEqual(unknown.status_code, 404)

        ranged = self.client.get(
            f'/api/sync/media/{image_id}/file', headers={**headers, 'Range': 'bytes=0-99'},
        )
        self.assertEqual(ranged.status_code, 206)
        self.assertIn('bytes 0-99/', ranged.headers['content-range'])
        self.assertEqual(len(ranged.content), 100)

        if video_available:
            video_id = by_name['thumb-sample.mp4']['assetId']
            video_thumb = self.client.get(f'/api/sync/media/{video_id}/thumbnail', headers=headers)
            self.assertEqual(video_thumb.status_code, 200)
            self.assertTrue(video_thumb.content.startswith(b'\xff\xd8'))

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

    def test_auto_pair_request_is_approved_once_and_presence_is_visible(self):
        discovery = self.client.get("/api/sync/discovery")
        self.assertEqual(discovery.status_code, 200)
        self.assertEqual(discovery.json()["service"], "my-space")

        device = {
            "deviceId": "phone-auto-pair",
            "name": "Auto Phone",
            "deviceType": "phone",
            "platform": "android",
            "capabilities": ["local_media", "background_sync"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        secret = "auto-pair-secret-1234567890abcdef"
        requested = self.client.post(
            "/api/sync/pairing-requests",
            json={
                "requestSecret": secret,
                "transport": "wifi",
                "wifiEndpoint": "http://192.168.1.20:18472",
                "device": device,
            },
        )
        self.assertEqual(requested.status_code, 200)
        request_id = requested.json()["requestId"]

        pending = self.client.get("/api/sync/desktop-status").json()["pendingRequests"]
        self.assertEqual([item["deviceId"] for item in pending], [device["deviceId"]])

        approved = self.client.post(
            f"/api/sync/pairing-requests/{request_id}/decision",
            json={"decision": "approve"},
        )
        self.assertEqual(approved.status_code, 200)

        polled = self.client.get(
            f"/api/sync/pairing-requests/{request_id}",
            headers={"X-MySpace-Pair-Request-Secret": secret},
        )
        self.assertEqual(polled.status_code, 200)
        token = polled.json()["authToken"]
        self.assertTrue(token)

        headers = {
            "X-MySpace-Peer-Id": device["deviceId"],
            "X-MySpace-Peer-Token": token,
        }
        hello = self.client.post(
            "/api/sync/hello",
            headers=headers,
            json={
                "device": device,
                "transport": "wifi",
                "state": {
                    "appState": "active",
                    "desktopSynced": True,
                    "syncState": "idle",
                    "pairedDesktopCount": 1,
                    "pendingChanges": 2,
                    "blockedChanges": 0,
                    "lastSyncAt": None,
                    "media": {"local": 12, "remote": 8, "missing": 1, "transfers": 0},
                },
            },
        )
        self.assertEqual(hello.status_code, 200)

        status = self.client.get("/api/sync/desktop-status").json()
        self.assertEqual(status["pendingRequests"], [])
        self.assertEqual(status["peers"][0]["presence"]["state"]["media"]["local"], 12)
        self.assertTrue(status["peers"][0]["presence"]["state"]["desktopSynced"])

    def test_blacklisted_device_cannot_request_connection_until_unblocked(self):
        device = {
            "deviceId": "tablet-blacklist",
            "name": "Blocked Tablet",
            "deviceType": "tablet",
            "platform": "android",
            "capabilities": ["local_media"],
            "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
        }
        secret = "blacklist-request-secret-123456789"
        requested = self.client.post(
            "/api/sync/pairing-requests",
            json={"requestSecret": secret, "transport": "usb", "device": device},
        )
        self.assertEqual(requested.status_code, 200)
        request_id = requested.json()["requestId"]

        blocked = self.client.post(
            f"/api/sync/pairing-requests/{request_id}/decision",
            json={"decision": "blacklist"},
        )
        self.assertEqual(blocked.status_code, 200)
        self.assertEqual(blocked.json()["status"], "blacklisted")

        denied = self.client.post(
            "/api/sync/pairing-requests",
            json={"requestSecret": secret, "transport": "usb", "device": device},
        )
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(self.client.get("/api/sync/desktop-status").json()["blacklist"][0]["deviceId"], device["deviceId"])

        unblocked = self.client.delete(f"/api/sync/blacklist/{device['deviceId']}")
        self.assertEqual(unblocked.status_code, 200)
        retried = self.client.post(
            "/api/sync/pairing-requests",
            json={"requestSecret": secret, "transport": "usb", "device": device},
        )
        self.assertEqual(retried.status_code, 200)


if __name__ == "__main__":
    unittest.main()
