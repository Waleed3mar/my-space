import base64
import hashlib
import json
import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import app as backend_app
import database
import sync_api


class LanSecurityTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = f"{self.tempdir.name}/lan-security.db"
        self.db_patch = patch.object(database, "DB_NAME", self.db_path)
        self.sync_db_patch = patch.object(sync_api, "DB_NAME", self.db_path)
        self.db_patch.start()
        self.sync_db_patch.start()
        database.init_db()
        sync_api.ensure_sync_schema()
        sync_api._pair_failures_by_host.clear()

    def tearDown(self):
        self.sync_db_patch.stop()
        self.db_patch.stop()
        self.tempdir.cleanup()

    def _remote_client(self):
        return TestClient(
            backend_app.app,
            base_url="http://my-space-pc:18472",
            client=("192.168.1.50", 51000),
        )

    def _pair_remote_browser(self, client):
        pairing = sync_api.ensure_local_device()
        response = client.post(
            "/api/sync/pair",
            json={
                "pairingCode": pairing["pairing_code"],
                "device": {
                    "deviceId": "lan-browser-test",
                    "name": "LAN Browser Test",
                    "deviceType": "browser",
                    "platform": "test",
                    "capabilities": ["lan_browser"],
                    "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
                },
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response

    def test_remote_main_api_requires_pairing_but_status_is_public(self):
        with self._remote_client() as client:
            status = client.get("/api/status")
            self.assertEqual(status.status_code, 200)

            access = client.get("/api/lan-access/status")
            self.assertEqual(access.status_code, 200)
            self.assertEqual(access.json()["authenticated"], False)

            blocked = client.get("/api/media")
            self.assertEqual(blocked.status_code, 401)
            self.assertEqual(blocked.json()["code"], "LAN_AUTH_REQUIRED")

    def test_remote_sync_control_routes_stay_private_while_pairing_remains_available(self):
        with self._remote_client() as client:
            self.assertEqual(client.get("/api/sync/pairing-info").status_code, 403)
            self.assertEqual(client.get("/api/sync/desktop-status").status_code, 403)
            self.assertEqual(client.post("/api/sync/pairing-code/refresh").status_code, 403)
            self.assertEqual(
                client.patch(
                    "/api/sync/desktop-settings",
                    json={"pairingEnabled": False},
                ).status_code,
                403,
            )
            self.assertEqual(client.get("/api/sync/library").status_code, 401)

            local = sync_api.ensure_local_device()
            pair = client.post(
                "/api/sync/pair",
                json={
                    "pairingCode": local["pairing_code"],
                    "device": {
                        "deviceId": "lan-route-pairing",
                        "name": "LAN Pairing",
                        "deviceType": "tablet",
                        "platform": "android",
                        "capabilities": ["local_media"],
                        "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
                    },
                },
            )
            self.assertEqual(pair.status_code, 200, pair.text)

    def test_pairing_sets_strict_http_only_cookies_and_unlocks_main_api(self):
        with self._remote_client() as client:
            paired = self._pair_remote_browser(client)
            set_cookie = paired.headers.get("set-cookie", "")
            self.assertIn(sync_api.LAN_AUTH_COOKIE_ID, set_cookie)
            self.assertIn(sync_api.LAN_AUTH_COOKIE_TOKEN, set_cookie)
            self.assertIn("HttpOnly", set_cookie)
            self.assertIn("SameSite=strict", set_cookie)
            self.assertNotIn("authToken", paired.json())

            access = client.get("/api/lan-access/status")
            self.assertTrue(access.json()["authenticated"])
            self.assertEqual(access.json()["peer"]["deviceId"], "lan-browser-test")

            media = client.get("/api/media")
            self.assertEqual(media.status_code, 200, media.text)

    def test_existing_peer_headers_also_authorize_main_lan_api(self):
        with self._remote_client() as pairing_client:
            pairing = sync_api.ensure_local_device()
            device = {
                "deviceId": "lan-header-test",
                "name": "LAN Header Test",
                "deviceType": "tablet",
                "platform": "android",
                "capabilities": ["local_media"],
                "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
            }
            paired_response = pairing_client.post(
                "/api/sync/pair",
                json={"pairingCode": pairing["pairing_code"], "device": device},
            )
            self.assertEqual(paired_response.status_code, 200, paired_response.text)
            paired = paired_response.json()
            self.assertIn("authToken", paired)

        with self._remote_client() as client:
            response = client.get(
                "/api/media",
                headers={
                    "X-MySpace-Peer-Id": "lan-header-test",
                    "X-MySpace-Peer-Token": paired["authToken"],
                },
            )
            self.assertEqual(response.status_code, 200, response.text)

    def test_paired_lan_client_cannot_control_host_or_read_arbitrary_files(self):
        arbitrary_path = os.path.join(self.tempdir.name, "desktop-secret.txt")
        with open(arbitrary_path, "wb") as handle:
            handle.write(b"desktop-only")

        with self._remote_client() as client:
            self._pair_remote_browser(client)

            self.assertEqual(client.get("/api/browse_folder").status_code, 403)
            self.assertEqual(
                client.post("/api/tools/open_file", json={"file_path": arbitrary_path}).status_code,
                403,
            )
            self.assertEqual(
                client.post(
                    "/api/tools/open_location",
                    json={"path": arbitrary_path, "execute": True},
                ).status_code,
                403,
            )
            self.assertEqual(client.post("/api/media/1/open_native").status_code, 403)
            self.assertEqual(
                client.get("/api/serve", params={"filepath": arbitrary_path}).status_code,
                403,
            )
            self.assertEqual(
                client.post(
                    "/api/home/background/import-url",
                    json={"url": "http://127.0.0.1:9999/private"},
                ).status_code,
                403,
            )
            self.assertEqual(
                client.post(
                    "/api/import_asset_url",
                    json={"url": "http://127.0.0.1:9999/private.png"},
                ).status_code,
                403,
            )

            conn = database.get_db_connection()
            try:
                conn.execute(
                    "INSERT INTO media_assets (file_path, file_type, file_name) VALUES (?, 'image', ?)",
                    (arbitrary_path, os.path.basename(arbitrary_path)),
                )
                conn.commit()
            finally:
                conn.close()

            catalog_file = client.get("/api/serve", params={"filepath": arbitrary_path})
            self.assertEqual(catalog_file.status_code, 200, catalog_file.text)
            self.assertEqual(catalog_file.content, b"desktop-only")

    def test_loopback_keeps_desktop_and_extension_api_access_frictionless(self):
        with TestClient(
            backend_app.app,
            base_url="http://127.0.0.1:18472",
            client=("127.0.0.1", 52000),
        ) as client:
            response = client.get("/api/media")
            self.assertEqual(response.status_code, 200, response.text)
            access = client.get("/api/lan-access/status").json()
            self.assertEqual(access, {"authRequired": False, "authenticated": True, "peer": None})

    def test_remote_task_websocket_requires_trusted_cookie(self):
        with self._remote_client() as client:
            with self.assertRaises(WebSocketDisconnect) as blocked:
                with client.websocket_connect("ws://my-space-pc:18472/api/ws/tasks"):
                    pass
            self.assertEqual(blocked.exception.code, 4401)

            self._pair_remote_browser(client)
            with client.websocket_connect("ws://my-space-pc:18472/api/ws/tasks") as websocket:
                first = websocket.receive_json()
                self.assertIn("Connected", first["message"])

    def test_cors_allows_frontend_origin_but_rejects_unrelated_origin(self):
        with self._remote_client() as client:
            allowed_origin = sorted(backend_app._TRUSTED_FRONTEND_ORIGINS)[0]
            allowed = client.options(
                "/api/media",
                headers={
                    "Origin": allowed_origin,
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(allowed.status_code, 200)
            self.assertEqual(allowed.headers.get("access-control-allow-origin"), allowed_origin)

            rejected = client.options(
                "/api/media",
                headers={
                    "Origin": "https://evil.example",
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(rejected.status_code, 400)

    def test_only_configured_extension_origin_can_use_loopback(self):
        trusted_extension = sorted(backend_app._TRUSTED_EXTENSION_ORIGINS)[0]
        untrusted_extension = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        self.assertNotEqual(trusted_extension, untrusted_extension)

        with TestClient(
            backend_app.app,
            base_url="http://127.0.0.1:18472",
            client=("127.0.0.1", 52000),
        ) as client:
            allowed = client.get(
                "/api/media",
                headers={"Origin": trusted_extension, "Sec-Fetch-Site": "same-origin"},
            )
            self.assertEqual(allowed.status_code, 200, allowed.text)

            blocked = client.get(
                "/api/media",
                headers={"Origin": untrusted_extension, "Sec-Fetch-Site": "same-origin"},
            )
            self.assertEqual(blocked.status_code, 403)

            cors_allowed = client.options(
                "/api/media",
                headers={
                    "Origin": trusted_extension,
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(cors_allowed.status_code, 200)
            self.assertEqual(cors_allowed.headers.get("access-control-allow-origin"), trusted_extension)

            cors_blocked = client.options(
                "/api/media",
                headers={
                    "Origin": untrusted_extension,
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(cors_blocked.status_code, 400)

    def test_default_extension_allowlist_matches_manifest_key(self):
        manifest_path = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "extension",
            "manifest.json",
        )
        with open(manifest_path, "r", encoding="utf-8") as handle:
            manifest = json.load(handle)
        public_key = base64.b64decode(manifest["key"])
        digest = hashlib.sha256(public_key).digest()[:16]
        alphabet = "abcdefghijklmnop"
        extension_id = "".join(
            alphabet[byte >> 4] + alphabet[byte & 0x0F]
            for byte in digest
        )
        self.assertIn(extension_id, backend_app._DEFAULT_EXTENSION_IDS)

    def test_loopback_rejects_cross_site_browser_csrf_but_allows_trusted_frontend(self):
        with TestClient(
            backend_app.app,
            base_url="http://127.0.0.1:18472",
            client=("127.0.0.1", 52000),
        ) as client:
            blocked = client.post(
                "/api/tasks/scan_sources",
                headers={"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"},
            )
            self.assertEqual(blocked.status_code, 403)

            allowed = client.get(
                "/api/media",
                headers={
                    "Origin": "http://127.0.0.1:18473",
                    "Sec-Fetch-Site": "same-site",
                },
            )
            self.assertEqual(allowed.status_code, 200)

    def test_android_pairing_does_not_receive_browser_session_cookies(self):
        with self._remote_client() as client:
            pairing = sync_api.ensure_local_device()
            response = client.post(
                "/api/sync/pair",
                json={
                    "pairingCode": pairing["pairing_code"],
                    "device": {
                        "deviceId": "android-no-cookie",
                        "name": "Android",
                        "deviceType": "tablet",
                        "platform": "android",
                        "capabilities": ["local_media"],
                        "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
                    },
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertNotIn(sync_api.LAN_AUTH_COOKIE_ID, response.headers.get("set-cookie", ""))
            self.assertIn("authToken", response.json())

    def test_pairing_rate_limit_blocks_repeated_bad_codes(self):
        with self._remote_client() as client:
            device = {
                "deviceId": "rate-limit-browser",
                "name": "Rate Limit Browser",
                "deviceType": "browser",
                "platform": "test",
                "capabilities": ["lan_browser"],
                "protocolVersion": sync_api.SYNC_PROTOCOL_VERSION,
            }
            for index in range(sync_api.PAIR_ATTEMPT_MAX_FAILURES):
                response = client.post(
                    "/api/sync/pair",
                    json={"pairingCode": f"{index:06d}", "device": device},
                )
                self.assertEqual(response.status_code, 403)
            blocked = client.post(
                "/api/sync/pair",
                json={"pairingCode": "999999", "device": device},
            )
            self.assertEqual(blocked.status_code, 429)


if __name__ == "__main__":
    unittest.main()
