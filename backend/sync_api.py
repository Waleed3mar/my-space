import hashlib
import json
import os
import secrets
import socket
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from database import get_db_connection


SYNC_PROTOCOL_VERSION = 1
PAIRING_CODE_TTL_SECONDS = 10 * 60
router = APIRouter(prefix="/api/sync", tags=["sync"])


class DevicePayload(BaseModel):
    deviceId: str
    name: str
    deviceType: str
    platform: str
    capabilities: List[str] = Field(default_factory=list)
    protocolVersion: int = SYNC_PROTOCOL_VERSION


class PairRequest(BaseModel):
    pairingCode: str
    device: DevicePayload


class HelloRequest(BaseModel):
    device: DevicePayload


class IncomingChange(BaseModel):
    changeId: str
    entityType: str
    entityId: str
    operation: str
    payload: Dict[str, Any] = Field(default_factory=dict)
    baseRevision: Optional[int] = None
    createdAt: Optional[str] = None


class PushChangesRequest(BaseModel):
    changes: List[IncomingChange] = Field(default_factory=list)


class DesktopSyncSettings(BaseModel):
    pairingEnabled: bool


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_pairing_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def ensure_sync_schema() -> None:
    conn = get_db_connection()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sync_local_device (
                singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
                device_id TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                device_type TEXT NOT NULL,
                platform TEXT NOT NULL,
                capabilities_json TEXT NOT NULL,
                protocol_version INTEGER NOT NULL,
                pairing_code TEXT NOT NULL,
                pairing_code_expires_at INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sync_peers (
                device_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                device_type TEXT NOT NULL,
                platform TEXT NOT NULL,
                capabilities_json TEXT NOT NULL,
                protocol_version INTEGER NOT NULL,
                auth_token_hash TEXT NOT NULL,
                paired_at TEXT NOT NULL,
                last_seen_at TEXT
            );

            CREATE TABLE IF NOT EXISTS sync_entity_ids (
                entity_type TEXT NOT NULL,
                local_id TEXT NOT NULL,
                sync_id TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL,
                PRIMARY KEY(entity_type, local_id)
            );

            CREATE TABLE IF NOT EXISTS sync_change_log (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                change_id TEXT NOT NULL UNIQUE,
                origin_device_id TEXT NOT NULL,
                entity_type TEXT NOT NULL,
                entity_sync_id TEXT NOT NULL,
                operation TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                base_revision INTEGER,
                created_at TEXT NOT NULL,
                apply_status TEXT NOT NULL DEFAULT 'pending'
            );

            CREATE TABLE IF NOT EXISTS media_replicas (
                replica_id TEXT PRIMARY KEY,
                asset_sync_id TEXT NOT NULL,
                device_id TEXT NOT NULL,
                local_path TEXT,
                size_bytes INTEGER,
                fingerprint TEXT,
                availability TEXT NOT NULL DEFAULT 'local',
                updated_at TEXT NOT NULL,
                UNIQUE(asset_sync_id, device_id, local_path)
            );

            CREATE TABLE IF NOT EXISTS sync_remote_entities (
                entity_type TEXT NOT NULL,
                entity_sync_id TEXT NOT NULL,
                origin_device_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                revision INTEGER,
                deleted_at TEXT,
                updated_at TEXT NOT NULL,
                PRIMARY KEY(entity_type, entity_sync_id)
            );

            CREATE INDEX IF NOT EXISTS idx_sync_change_sequence
                ON sync_change_log(sequence);
            CREATE INDEX IF NOT EXISTS idx_media_replicas_asset
                ON media_replicas(asset_sync_id, availability);
            """
        )
        local_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(sync_local_device)").fetchall()
        }
        if "pairing_enabled" not in local_columns:
            conn.execute(
                "ALTER TABLE sync_local_device ADD COLUMN pairing_enabled INTEGER NOT NULL DEFAULT 1"
            )
        conn.commit()
    finally:
        conn.close()
    ensure_local_device()


def ensure_local_device() -> Dict[str, Any]:
    conn = get_db_connection()
    try:
        row = conn.execute("SELECT * FROM sync_local_device WHERE singleton_id = 1").fetchone()
        now_epoch = int(time.time())
        now_iso = _utc_now()
        capabilities = [
            "local_media",
            "file_transfer",
            "remote_jobs",
            "heavy_processing",
            "browser_capture",
        ]
        if row is None:
            device_id = str(uuid.uuid4())
            name = os.environ.get("COMPUTERNAME") or "My Space PC"
            conn.execute(
                """
                INSERT INTO sync_local_device (
                    singleton_id, device_id, name, device_type, platform,
                    capabilities_json, protocol_version, pairing_code,
                    pairing_code_expires_at, created_at, updated_at
                ) VALUES (1, ?, ?, 'desktop', 'windows', ?, ?, ?, ?, ?, ?)
                """,
                (
                    device_id,
                    name,
                    json.dumps(capabilities),
                    SYNC_PROTOCOL_VERSION,
                    _new_pairing_code(),
                    now_epoch + PAIRING_CODE_TTL_SECONDS,
                    now_iso,
                    now_iso,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM sync_local_device WHERE singleton_id = 1").fetchone()
        elif int(row["pairing_code_expires_at"] or 0) <= now_epoch:
            conn.execute(
                "UPDATE sync_local_device SET pairing_code = ?, pairing_code_expires_at = ?, updated_at = ? WHERE singleton_id = 1",
                (_new_pairing_code(), now_epoch + PAIRING_CODE_TTL_SECONDS, now_iso),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM sync_local_device WHERE singleton_id = 1").fetchone()

        return dict(row)
    finally:
        conn.close()


def get_or_create_sync_id(entity_type: str, local_id: str) -> str:
    conn = get_db_connection()
    try:
        sync_id = _get_or_create_sync_id_conn(conn, entity_type, local_id)
        conn.commit()
        return sync_id
    finally:
        conn.close()


def _get_or_create_sync_id_conn(conn, entity_type: str, local_id: str) -> str:
    row = conn.execute(
        "SELECT sync_id FROM sync_entity_ids WHERE entity_type = ? AND local_id = ?",
        (entity_type, str(local_id)),
    ).fetchone()
    if row:
        return row["sync_id"]
    sync_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO sync_entity_ids(entity_type, local_id, sync_id, created_at) VALUES (?, ?, ?, ?)",
        (entity_type, str(local_id), sync_id, _utc_now()),
    )
    return sync_id


def _table_exists(conn, table_name: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone() is not None


def _row_value(row, key: str, default=None):
    return row[key] if key in row.keys() and row[key] is not None else default


def _normalize_media_kind(file_type: str, file_name: str) -> str:
    normalized = (file_type or "").strip().lower()
    if normalized in {"image", "video", "gif"}:
        if normalized == "image" and str(file_name or "").lower().endswith(".gif"):
            return "gif"
        return normalized
    return "other"


def _wire_device(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "deviceId": row["device_id"],
        "name": row["name"],
        "deviceType": row["device_type"],
        "platform": row["platform"],
        "capabilities": json.loads(row["capabilities_json"] or "[]"),
        "protocolVersion": int(row["protocol_version"]),
    }


def _wire_peer(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        **_wire_device(row),
        "pairedAt": row.get("paired_at"),
        "lastSeenAt": row.get("last_seen_at"),
    }


def _require_local_request(request: Request) -> None:
    host = request.client.host if request.client else ""
    if host not in {"127.0.0.1", "::1", "localhost", "testclient"}:
        raise HTTPException(status_code=403, detail="Desktop sync settings are only available on this PC")


def _local_ipv4_addresses() -> List[str]:
    addresses = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, family=socket.AF_INET):
            address = info[4][0]
            if address and not address.startswith("127.") and not address.startswith("169.254."):
                addresses.add(address)
    except OSError:
        pass
    return sorted(addresses)


def _require_peer(request: Request) -> Dict[str, Any]:
    peer_id = request.headers.get("X-MySpace-Peer-Id")
    token = request.headers.get("X-MySpace-Peer-Token")
    if not peer_id or not token:
        raise HTTPException(status_code=401, detail="Peer credentials are required")
    conn = get_db_connection()
    try:
        row = conn.execute("SELECT * FROM sync_peers WHERE device_id = ?", (peer_id,)).fetchone()
        if row is None or not secrets.compare_digest(row["auth_token_hash"], _token_hash(token)):
            raise HTTPException(status_code=401, detail="Peer credentials are invalid")
        conn.execute("UPDATE sync_peers SET last_seen_at = ? WHERE device_id = ?", (_utc_now(), peer_id))
        conn.commit()
        return dict(row)
    finally:
        conn.close()


@router.get("/pairing-info")
def pairing_info(request: Request):
    _require_local_request(request)
    local = ensure_local_device()
    return {
        "localDevice": _wire_device(local),
        "pairingCode": local["pairing_code"],
        "expiresAt": int(local["pairing_code_expires_at"]),
    }


@router.get("/desktop-status")
def desktop_status(request: Request):
    _require_local_request(request)
    local = ensure_local_device()
    conn = get_db_connection()
    try:
        peers = [dict(row) for row in conn.execute(
            "SELECT * FROM sync_peers ORDER BY paired_at DESC"
        ).fetchall()]
    finally:
        conn.close()
    api_port = int(os.environ.get("MY_SPACE_API_PORT", "18472"))
    return {
        "localDevice": _wire_device(local),
        "pairingEnabled": bool(local.get("pairing_enabled", 1)),
        "pairingCode": local["pairing_code"],
        "expiresAt": int(local["pairing_code_expires_at"]),
        "apiPort": api_port,
        "lanEndpoints": [f"http://{address}:{api_port}" for address in _local_ipv4_addresses()],
        "peers": [_wire_peer(peer) for peer in peers],
        "protocolVersion": SYNC_PROTOCOL_VERSION,
    }


@router.patch("/desktop-settings")
def update_desktop_settings(payload: DesktopSyncSettings, request: Request):
    _require_local_request(request)
    ensure_local_device()
    conn = get_db_connection()
    try:
        conn.execute(
            "UPDATE sync_local_device SET pairing_enabled = ?, updated_at = ? WHERE singleton_id = 1",
            (1 if payload.pairingEnabled else 0, _utc_now()),
        )
        conn.commit()
    finally:
        conn.close()
    return {"pairingEnabled": payload.pairingEnabled}


@router.post("/pairing-code/refresh")
def refresh_pairing_code(request: Request):
    _require_local_request(request)
    ensure_local_device()
    code = _new_pairing_code()
    expires_at = int(time.time()) + PAIRING_CODE_TTL_SECONDS
    conn = get_db_connection()
    try:
        conn.execute(
            "UPDATE sync_local_device SET pairing_code = ?, pairing_code_expires_at = ?, updated_at = ? WHERE singleton_id = 1",
            (code, expires_at, _utc_now()),
        )
        conn.commit()
    finally:
        conn.close()
    return {"pairingCode": code, "expiresAt": expires_at}


@router.delete("/peers/{device_id}")
def revoke_peer(device_id: str, request: Request):
    _require_local_request(request)
    conn = get_db_connection()
    try:
        cursor = conn.execute("DELETE FROM sync_peers WHERE device_id = ?", (device_id,))
        conn.commit()
    finally:
        conn.close()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Paired device was not found")
    return {"message": "Device access revoked", "deviceId": device_id}


@router.post("/pair")
def pair_device(payload: PairRequest):
    if payload.device.protocolVersion != SYNC_PROTOCOL_VERSION:
        raise HTTPException(status_code=409, detail="Sync protocol version mismatch")
    local = ensure_local_device()
    if not bool(local.get("pairing_enabled", 1)):
        raise HTTPException(status_code=403, detail="New device pairing is disabled on this PC")
    if int(local["pairing_code_expires_at"]) <= int(time.time()) or not secrets.compare_digest(
        local["pairing_code"], payload.pairingCode
    ):
        raise HTTPException(status_code=403, detail="Pairing code is invalid or expired")

    auth_token = secrets.token_urlsafe(32)
    now = _utc_now()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT INTO sync_peers (
                device_id, name, device_type, platform, capabilities_json,
                protocol_version, auth_token_hash, paired_at, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(device_id) DO UPDATE SET
                name = excluded.name,
                device_type = excluded.device_type,
                platform = excluded.platform,
                capabilities_json = excluded.capabilities_json,
                protocol_version = excluded.protocol_version,
                auth_token_hash = excluded.auth_token_hash,
                last_seen_at = excluded.last_seen_at
            """,
            (
                payload.device.deviceId,
                payload.device.name,
                payload.device.deviceType,
                payload.device.platform,
                json.dumps(payload.device.capabilities),
                payload.device.protocolVersion,
                _token_hash(auth_token),
                now,
                now,
            ),
        )
        conn.execute(
            "UPDATE sync_local_device SET pairing_code = ?, pairing_code_expires_at = ?, updated_at = ? WHERE singleton_id = 1",
            (_new_pairing_code(), int(time.time()) + PAIRING_CODE_TTL_SECONDS, now),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "protocolVersion": SYNC_PROTOCOL_VERSION,
        "authToken": auth_token,
        "localDevice": _wire_device(local),
        "pairedDeviceId": payload.device.deviceId,
    }


@router.post("/hello")
def hello(payload: HelloRequest, request: Request):
    peer = _require_peer(request)
    if peer["device_id"] != payload.device.deviceId:
        raise HTTPException(status_code=403, detail="Peer identity does not match the authenticated device")
    if payload.device.protocolVersion != SYNC_PROTOCOL_VERSION:
        raise HTTPException(status_code=409, detail="Sync protocol version mismatch")
    return {"localDevice": _wire_device(ensure_local_device()), "serverTime": _utc_now()}


@router.get("/library")
def library_manifest(request: Request, limit: int = 5000, afterId: int = 0):
    _require_peer(request)
    bounded_limit = min(max(int(limit), 1), 10000)
    local_device = ensure_local_device()
    conn = get_db_connection()
    try:
        if not _table_exists(conn, "media_assets"):
            return {"items": [], "device": _wire_device(local_device), "nextAfterId": None}

        rows = conn.execute(
            "SELECT * FROM media_assets WHERE id > ? ORDER BY id ASC LIMIT ?",
            (max(afterId, 0), bounded_limit + 1),
        ).fetchall()
        has_more = len(rows) > bounded_limit
        rows = rows[:bounded_limit]
        tag_lookup: Dict[str, List[str]] = {}
        if _table_exists(conn, "media_tags") and _table_exists(conn, "tags"):
            try:
                for tag_row in conn.execute(
                    """
                    SELECT mt.media_id, t.name
                    FROM media_tags mt
                    JOIN tags t ON t.id = mt.tag_id
                    ORDER BY mt.media_id, t.name
                    """
                ).fetchall():
                    tag_lookup.setdefault(str(tag_row["media_id"]), []).append(tag_row["name"])
            except Exception:
                tag_lookup = {}

        items = []
        now = _utc_now()
        for row in rows:
            local_id = str(row["id"])
            sync_id = _get_or_create_sync_id_conn(conn, "media_asset", local_id)
            file_path = str(_row_value(row, "file_path", "") or "")
            file_name = str(_row_value(row, "file_name", os.path.basename(file_path) or f"Media {local_id}"))
            file_type = str(_row_value(row, "file_type", "other"))
            file_exists = bool(file_path and os.path.isfile(file_path))
            try:
                size_bytes = int(_row_value(row, "size", os.path.getsize(file_path) if file_exists else 0)) or None
            except (TypeError, ValueError, OSError):
                size_bytes = None

            metadata = {
                "source": "windows-library",
                "desktopLocalId": local_id,
                "sourceDomain": _row_value(row, "source_domain"),
                "legacyTags": _row_value(row, "tags"),
                "tagNames": tag_lookup.get(local_id, []),
                "width": _row_value(row, "width"),
                "height": _row_value(row, "height"),
                "duration": _row_value(row, "duration"),
                "albumId": _row_value(row, "album_id"),
                "rating": _row_value(row, "rating"),
                "isFavorite": _row_value(row, "is_favorite"),
                "isHidden": _row_value(row, "is_hidden"),
            }
            updated_at = str(
                _row_value(row, "date_modified", _row_value(row, "created_at", now))
            )
            items.append(
                {
                    "assetId": sync_id,
                    "kind": _normalize_media_kind(file_type, file_name),
                    "displayName": file_name,
                    "metadata": metadata,
                    "revision": 0,
                    "updatedAt": updated_at,
                    "deletedAt": None,
                    "replica": {
                        "replicaId": f"{local_device['device_id']}:{sync_id}",
                        "deviceId": local_device["device_id"],
                        "sizeBytes": size_bytes,
                        "fingerprint": None,
                        "availability": "local" if file_exists else "missing",
                        "updatedAt": updated_at,
                    },
                }
            )
        conn.commit()
        return {
            "items": items,
            "device": _wire_device(local_device),
            "nextAfterId": int(rows[-1]["id"]) if has_more else None,
        }
    finally:
        conn.close()


@router.api_route("/media/{asset_sync_id}/file", methods=["GET", "HEAD"])
def download_media_file(asset_sync_id: str, request: Request):
    _require_peer(request)
    conn = get_db_connection()
    try:
        if not _table_exists(conn, "media_assets"):
            raise HTTPException(status_code=404, detail="Media library is unavailable")
        mapping = conn.execute(
            "SELECT local_id FROM sync_entity_ids WHERE entity_type = 'media_asset' AND sync_id = ?",
            (asset_sync_id,),
        ).fetchone()
        if mapping is None:
            raise HTTPException(status_code=404, detail="Media item is unknown")
        row = conn.execute(
            "SELECT file_path, file_name FROM media_assets WHERE id = ?",
            (mapping["local_id"],),
        ).fetchone()
        if row is None or not row["file_path"] or not os.path.isfile(row["file_path"]):
            raise HTTPException(status_code=404, detail="Media file is not available on this device")
        return FileResponse(row["file_path"], filename=row["file_name"] or os.path.basename(row["file_path"]))
    finally:
        conn.close()


@router.get("/changes")
def pull_changes(request: Request, sinceSequence: int = 0, limit: int = 200):
    _require_peer(request)
    bounded_limit = min(max(int(limit), 1), 1000)
    conn = get_db_connection()
    try:
        rows = conn.execute(
            """
            SELECT sequence, change_id, origin_device_id, entity_type, entity_sync_id,
                   operation, payload_json, base_revision, created_at, apply_status
            FROM sync_change_log
            WHERE sequence > ?
            ORDER BY sequence ASC
            LIMIT ?
            """,
            (int(sinceSequence), bounded_limit),
        ).fetchall()
        changes = [
            {
                "sequence": row["sequence"],
                "changeId": row["change_id"],
                "originDeviceId": row["origin_device_id"],
                "entityType": row["entity_type"],
                "entityId": row["entity_sync_id"],
                "operation": row["operation"],
                "payload": json.loads(row["payload_json"] or "{}"),
                "baseRevision": row["base_revision"],
                "createdAt": row["created_at"],
                "applyStatus": row["apply_status"],
            }
            for row in rows
        ]
        return {
            "changes": changes,
            "latestSequence": changes[-1]["sequence"] if changes else int(sinceSequence),
        }
    finally:
        conn.close()


@router.post("/changes")
def push_changes(payload: PushChangesRequest, request: Request):
    peer = _require_peer(request)
    conn = get_db_connection()
    accepted = 0
    try:
        for change in payload.changes:
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO sync_change_log (
                    change_id, origin_device_id, entity_type, entity_sync_id,
                    operation, payload_json, base_revision, created_at, apply_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
                """,
                (
                    change.changeId,
                    peer["device_id"],
                    change.entityType,
                    change.entityId,
                    change.operation,
                    json.dumps(change.payload),
                    change.baseRevision,
                    change.createdAt or _utc_now(),
                ),
            )
            if cursor.rowcount:
                accepted += 1
                deleted_at = _utc_now() if change.operation == "delete" else None
                conn.execute(
                    """
                    INSERT INTO sync_remote_entities (
                        entity_type, entity_sync_id, origin_device_id, payload_json,
                        revision, deleted_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(entity_type, entity_sync_id) DO UPDATE SET
                        origin_device_id = excluded.origin_device_id,
                        payload_json = excluded.payload_json,
                        revision = excluded.revision,
                        deleted_at = excluded.deleted_at,
                        updated_at = excluded.updated_at
                    """,
                    (
                        change.entityType,
                        change.entityId,
                        peer["device_id"],
                        json.dumps(change.payload),
                        change.baseRevision,
                        deleted_at,
                        change.createdAt or _utc_now(),
                    ),
                )
        conn.commit()
        latest = conn.execute("SELECT COALESCE(MAX(sequence), 0) AS latest FROM sync_change_log").fetchone()["latest"]
        return {"accepted": accepted, "latestSequence": int(latest)}
    finally:
        conn.close()
