import hashlib
import json
import os
import secrets
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request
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

            CREATE INDEX IF NOT EXISTS idx_sync_change_sequence
                ON sync_change_log(sequence);
            CREATE INDEX IF NOT EXISTS idx_media_replicas_asset
                ON media_replicas(asset_sync_id, availability);
            """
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
        conn.commit()
        return sync_id
    finally:
        conn.close()


def _wire_device(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "deviceId": row["device_id"],
        "name": row["name"],
        "deviceType": row["device_type"],
        "platform": row["platform"],
        "capabilities": json.loads(row["capabilities_json"] or "[]"),
        "protocolVersion": int(row["protocol_version"]),
    }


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
    host = request.client.host if request.client else ""
    if host not in {"127.0.0.1", "::1", "localhost", "testclient"}:
        raise HTTPException(status_code=403, detail="Pairing code is only visible on the local desktop")
    local = ensure_local_device()
    return {
        "localDevice": _wire_device(local),
        "pairingCode": local["pairing_code"],
        "expiresAt": int(local["pairing_code_expires_at"]),
    }


@router.post("/pair")
def pair_device(payload: PairRequest):
    if payload.device.protocolVersion != SYNC_PROTOCOL_VERSION:
        raise HTTPException(status_code=409, detail="Sync protocol version mismatch")
    local = ensure_local_device()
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
            accepted += 1 if cursor.rowcount else 0
        conn.commit()
        latest = conn.execute("SELECT COALESCE(MAX(sequence), 0) AS latest FROM sync_change_log").fetchone()["latest"]
        return {"accepted": accepted, "latestSequence": int(latest)}
    finally:
        conn.close()
