import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from database import DB_NAME, get_db_connection


SYNC_PROTOCOL_VERSION = 1
PAIRING_CODE_TTL_SECONDS = 10 * 60
LAN_AUTH_COOKIE_ID = "my_space_peer_id"
LAN_AUTH_COOKIE_TOKEN = "my_space_peer_token"
LAN_AUTH_COOKIE_MAX_AGE = 30 * 24 * 60 * 60
PAIR_ATTEMPT_WINDOW_SECONDS = 5 * 60
PAIR_ATTEMPT_MAX_FAILURES = 8
_pair_failures_by_host: Dict[str, List[float]] = {}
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
    state: Optional[Dict[str, Any]] = None
    transport: Optional[str] = None


class AutoPairRequest(BaseModel):
    requestSecret: str = Field(min_length=24, max_length=512)
    transport: str = "wifi"
    wifiEndpoint: Optional[str] = None
    device: DevicePayload


class PairingDecision(BaseModel):
    decision: str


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

            CREATE TABLE IF NOT EXISTS sync_pair_requests (
                request_id TEXT PRIMARY KEY,
                device_id TEXT NOT NULL,
                name TEXT NOT NULL,
                device_type TEXT NOT NULL,
                platform TEXT NOT NULL,
                capabilities_json TEXT NOT NULL,
                protocol_version INTEGER NOT NULL,
                request_secret_hash TEXT NOT NULL,
                transport TEXT NOT NULL,
                wifi_endpoint TEXT,
                client_host TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                issued_auth_token TEXT,
                requested_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_pair_requests_device
                ON sync_pair_requests(device_id);

            CREATE TABLE IF NOT EXISTS sync_device_blacklist (
                device_id TEXT PRIMARY KEY,
                name TEXT,
                device_type TEXT,
                platform TEXT,
                blocked_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sync_peer_presence (
                device_id TEXT PRIMARY KEY,
                transport TEXT,
                client_host TEXT,
                state_json TEXT NOT NULL DEFAULT '{}',
                updated_at TEXT NOT NULL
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
        change_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(sync_change_log)").fetchall()
        }
        if "result_revision" not in change_columns:
            conn.execute("ALTER TABLE sync_change_log ADD COLUMN result_revision INTEGER")
        if "apply_error" not in change_columns:
            conn.execute("ALTER TABLE sync_change_log ADD COLUMN apply_error TEXT")
        # Rows accepted by the pre-apply-pipeline implementation already wrote
        # their shadow state successfully. Preserve that history as applied so
        # existing peers do not lose their cursor-visible changes after upgrade.
        conn.execute(
            """
            UPDATE sync_change_log
            SET apply_status = 'applied',
                result_revision = COALESCE(
                    result_revision,
                    (
                        SELECT remote.revision
                        FROM sync_remote_entities AS remote
                        WHERE remote.entity_type = sync_change_log.entity_type
                          AND remote.entity_sync_id = sync_change_log.entity_sync_id
                    ),
                    base_revision,
                    0
                )
            WHERE apply_status = 'pending'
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


class SyncApplyError(ValueError):
    pass


class SyncConflictError(SyncApplyError):
    pass


def _mapped_local_id(conn, entity_type: str, sync_id: Optional[str]) -> Optional[str]:
    if not sync_id:
        return None
    row = conn.execute(
        "SELECT local_id FROM sync_entity_ids WHERE entity_type = ? AND sync_id = ?",
        (entity_type, str(sync_id)),
    ).fetchone()
    return str(row["local_id"]) if row else None


def _bind_sync_id(conn, entity_type: str, local_id: Any, sync_id: str) -> None:
    local_id = str(local_id)
    existing_sync = conn.execute(
        "SELECT entity_type, local_id FROM sync_entity_ids WHERE sync_id = ?",
        (sync_id,),
    ).fetchone()
    if existing_sync and (
        str(existing_sync["entity_type"]) != str(entity_type)
        or str(existing_sync["local_id"]) != local_id
    ):
        raise SyncApplyError("Sync identity is already bound to another entity")
    existing_local = conn.execute(
        "SELECT sync_id FROM sync_entity_ids WHERE entity_type = ? AND local_id = ?",
        (entity_type, local_id),
    ).fetchone()
    if existing_local and existing_local["sync_id"] != sync_id:
        raise SyncConflictError("Local entity is already bound to another sync identity")
    conn.execute(
        """
        INSERT INTO sync_entity_ids(entity_type, local_id, sync_id, created_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(entity_type, local_id) DO UPDATE SET sync_id = excluded.sync_id
        """,
        (entity_type, local_id, sync_id, _utc_now()),
    )


def _require_mapped_local_int(conn, entity_type: str, sync_id: Optional[str], field_name: str) -> Optional[int]:
    if sync_id in (None, ""):
        return None
    local_id = _mapped_local_id(conn, entity_type, str(sync_id))
    if local_id is None:
        raise SyncApplyError(f"{field_name} references an entity that is not available on this PC")
    try:
        return int(local_id)
    except (TypeError, ValueError) as error:
        raise SyncApplyError(f"{field_name} has an invalid local mapping") from error


def _validate_remote_media_image_ref(conn, sync_id: Optional[str], field_name: str) -> Optional[int]:
    local_id = _require_mapped_local_int(conn, "media_asset", sync_id, field_name)
    if local_id is None:
        return None
    if not _table_exists(conn, "media_assets"):
        raise SyncApplyError("Desktop media catalog is unavailable")
    row = conn.execute("SELECT file_type FROM media_assets WHERE id = ?", (local_id,)).fetchone()
    if row is None:
        raise SyncApplyError(f"{field_name} media is not available on this PC")
    if str(row["file_type"] or "").lower() != "image":
        raise SyncApplyError(f"{field_name} must reference an image")
    return local_id


def _current_remote_revision(conn, entity_type: str, entity_sync_id: str) -> int:
    row = conn.execute(
        """
        SELECT revision
        FROM sync_remote_entities
        WHERE entity_type = ? AND entity_sync_id = ?
        """,
        (entity_type, entity_sync_id),
    ).fetchone()
    if row is None or row["revision"] is None:
        return 0
    return max(int(row["revision"]), 0)


def _store_remote_entity(
    conn,
    *,
    entity_type: str,
    entity_sync_id: str,
    origin_device_id: str,
    payload: Dict[str, Any],
    revision: int,
    operation: str,
    updated_at: str,
) -> None:
    deleted_at = _utc_now() if operation in {"delete", "unlink"} else None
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
            entity_type,
            entity_sync_id,
            origin_device_id,
            json.dumps(payload),
            revision,
            deleted_at,
            updated_at,
        ),
    )


def _local_device_id_conn(conn) -> str:
    row = conn.execute(
        "SELECT device_id FROM sync_local_device WHERE singleton_id = 1"
    ).fetchone()
    if row is None:
        raise RuntimeError("Desktop sync identity is not initialized")
    return str(row["device_id"])


def _semantic_sync_payload(payload: Dict[str, Any]) -> Dict[str, Any]:
    return {
        key: value
        for key, value in dict(payload or {}).items()
        if key not in {"revision", "updatedAt", "deletedAt"}
    }


def _publish_local_snapshot_change(
    conn,
    *,
    entity_type: str,
    local_id: str,
    payload: Optional[Dict[str, Any]],
    operation: str = "upsert",
) -> Optional[Dict[str, Any]]:
    """Publish a semantic desktop-domain delta into the shared sync log.

    Desktop CRUD has many call paths (bulk metadata, importers, direct editors).
    Reconciliation uses this helper so every path participates in one revision
    stream without having to remember to emit a change at each endpoint.
    """
    sync_id = _get_or_create_sync_id_conn(conn, entity_type, str(local_id))
    existing = conn.execute(
        """
        SELECT payload_json, revision, deleted_at
        FROM sync_remote_entities
        WHERE entity_type = ? AND entity_sync_id = ?
        """,
        (entity_type, sync_id),
    ).fetchone()
    current_revision = int(existing["revision"] or 0) if existing else 0

    if operation in {"upsert", "link"}:
        semantic = _semantic_sync_payload(payload or {})
        if existing is not None and existing["deleted_at"] is None:
            try:
                previous = _semantic_sync_payload(json.loads(existing["payload_json"] or "{}"))
            except (TypeError, json.JSONDecodeError):
                previous = {}
            if previous == semantic:
                return None
    elif operation in {"delete", "unlink"}:
        if existing is None or existing["deleted_at"] is not None:
            return None
        try:
            semantic = _semantic_sync_payload(json.loads(existing["payload_json"] or "{}"))
        except (TypeError, json.JSONDecodeError):
            semantic = {}
    else:
        raise ValueError(f"Unsupported local sync operation: {operation}")

    revision = current_revision + 1
    now = _utc_now()
    wire_payload = {
        **semantic,
        "revision": revision,
        "updatedAt": now,
        "deletedAt": now if operation in {"delete", "unlink"} else None,
    }
    device_id = _local_device_id_conn(conn)
    change_id = str(uuid.uuid4())
    conn.execute(
        """
        INSERT INTO sync_change_log (
            change_id, origin_device_id, entity_type, entity_sync_id,
            operation, payload_json, base_revision, created_at, apply_status,
            result_revision, apply_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'applied', ?, NULL)
        """,
        (
            change_id,
            device_id,
            entity_type,
            sync_id,
            operation,
            json.dumps(wire_payload),
            current_revision,
            now,
            revision,
        ),
    )
    _store_remote_entity(
        conn,
        entity_type=entity_type,
        entity_sync_id=sync_id,
        origin_device_id=device_id,
        payload=wire_payload,
        revision=revision,
        operation=operation,
        updated_at=now,
    )
    return {
        "changeId": change_id,
        "entityId": sync_id,
        "revision": revision,
        "operation": operation,
    }


def _parse_json_value(raw: Any, fallback):
    if raw is None or raw == "":
        return fallback
    if isinstance(raw, type(fallback)):
        return raw
    try:
        parsed = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return fallback
    return parsed if isinstance(parsed, type(fallback)) else fallback


def _sync_ref_for_local(conn, entity_type: str, local_id: Any) -> Optional[str]:
    if local_id is None:
        return None
    return _get_or_create_sync_id_conn(conn, entity_type, str(local_id))


def _tag_sync_payload(conn, row) -> Dict[str, Any]:
    return {
        "name": str(_row_value(row, "name", "")),
        "isActive": bool(_row_value(row, "is_active", 1)),
        "aliases": _parse_json_value(_row_value(row, "aliases"), []),
        "description": str(_row_value(row, "description", "") or ""),
        "favorite": bool(_row_value(row, "favorite", 0)),
        "parentTagId": _sync_ref_for_local(conn, "tag", _row_value(row, "parent_id")),
        "avatarAssetId": _sync_ref_for_local(conn, "media_asset", _row_value(row, "avatar_id")),
    }


def _album_sync_payload(row) -> Dict[str, Any]:
    return {
        "name": str(_row_value(row, "name", "")),
        "isActive": bool(_row_value(row, "is_active", 1)),
    }


def _studio_sync_payload(conn, row) -> Dict[str, Any]:
    return {
        "name": str(_row_value(row, "name", "")),
        "isActive": bool(_row_value(row, "is_active", 1)),
        "aliases": _parse_json_value(_row_value(row, "aliases"), []),
        "description": str(_row_value(row, "description", "") or ""),
        "url": str(_row_value(row, "url", "") or ""),
        "favorite": bool(_row_value(row, "favorite", 0)),
        "parentStudioId": _sync_ref_for_local(conn, "studio", _row_value(row, "parent_id")),
        "imageAssetId": _sync_ref_for_local(conn, "media_asset", _row_value(row, "image_id")),
    }


def _character_sync_payload(conn, row) -> Dict[str, Any]:
    age = _row_value(row, "age")
    if age not in (None, ""):
        try:
            age = int(age)
        except (TypeError, ValueError):
            age = None
    else:
        age = None
    return {
        "name": str(_row_value(row, "name", "")),
        "alias": _row_value(row, "alias"),
        "bio": _row_value(row, "bio"),
        "age": age,
        "nationality": _row_value(row, "nationality"),
        "gender": _row_value(row, "gender"),
        "race": _row_value(row, "race"),
        "rating": int(_row_value(row, "rating", 0) or 0),
        "tags": _parse_json_value(_row_value(row, "tags"), []),
        "customFields": _parse_json_value(_row_value(row, "custom_fields"), {}),
        "favorite": bool(_row_value(row, "favorite", 0)),
        "hidden": bool(_row_value(row, "hidden", 0)),
        "archived": bool(_row_value(row, "archived", 0)),
        "avatarAssetId": _sync_ref_for_local(conn, "media_asset", _row_value(row, "avatar_id")),
        "bannerAssetId": _sync_ref_for_local(conn, "media_asset", _row_value(row, "banner_id")),
    }


def _reconcile_local_entity_table(
    conn,
    *,
    entity_type: str,
    table_name: str,
    payload_builder,
    where_sql: str = "",
) -> int:
    if not _table_exists(conn, table_name):
        return 0
    query = f"SELECT * FROM {table_name}"
    if where_sql:
        query += f" WHERE {where_sql}"
    rows = conn.execute(query).fetchall()
    current_ids = {str(row["id"]) for row in rows}
    published = 0
    for row in rows:
        payload = payload_builder(conn, row) if entity_type in {"tag", "character", "studio"} else payload_builder(row)
        if _publish_local_snapshot_change(
            conn,
            entity_type=entity_type,
            local_id=str(row["id"]),
            payload=payload,
        ):
            published += 1

    mappings = conn.execute(
        "SELECT local_id FROM sync_entity_ids WHERE entity_type = ?",
        (entity_type,),
    ).fetchall()
    for mapping in mappings:
        local_id = str(mapping["local_id"])
        if local_id in current_ids:
            continue
        if _publish_local_snapshot_change(
            conn,
            entity_type=entity_type,
            local_id=local_id,
            payload=None,
            operation="delete",
        ):
            published += 1
    return published


def _reconcile_local_relation_rows(
    conn,
    *,
    entity_type: str,
    rows: List[Dict[str, Any]],
    present_operation: str,
    missing_operation: str,
) -> int:
    current_ids = {str(item["local_id"]) for item in rows}
    published = 0
    for item in rows:
        if _publish_local_snapshot_change(
            conn,
            entity_type=entity_type,
            local_id=str(item["local_id"]),
            payload=dict(item["payload"]),
            operation=present_operation,
        ):
            published += 1

    mappings = conn.execute(
        "SELECT local_id FROM sync_entity_ids WHERE entity_type = ?",
        (entity_type,),
    ).fetchall()
    for mapping in mappings:
        local_id = str(mapping["local_id"])
        if local_id in current_ids:
            continue
        if _publish_local_snapshot_change(
            conn,
            entity_type=entity_type,
            local_id=local_id,
            payload=None,
            operation=missing_operation,
        ):
            published += 1
    return published


def _reconcile_desktop_relationships(conn) -> int:
    published = 0

    if _table_exists(conn, "media_tags") and _table_exists(conn, "tags"):
        tag_links = []
        for row in conn.execute(
            """
            SELECT mt.media_id, mt.tag_id
            FROM media_tags AS mt
            JOIN tags AS t ON t.id = mt.tag_id
            WHERE UPPER(t.name) NOT IN ('FAV', 'HIDDEN')
            ORDER BY mt.media_id, mt.tag_id
            """
        ).fetchall():
            media_id = str(row["media_id"])
            tag_id = str(row["tag_id"])
            tag_links.append(
                {
                    "local_id": f"{media_id}:{tag_id}",
                    "payload": {
                        "assetId": _get_or_create_sync_id_conn(conn, "media_asset", media_id),
                        "tagId": _get_or_create_sync_id_conn(conn, "tag", tag_id),
                    },
                }
            )
        published += _reconcile_local_relation_rows(
            conn,
            entity_type="media_tag",
            rows=tag_links,
            present_operation="link",
            missing_operation="unlink",
        )

    if _table_exists(conn, "media_assets"):
        album_links = []
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(media_assets)").fetchall()}
        if "album_id" in columns:
            for row in conn.execute(
                "SELECT id, album_id FROM media_assets WHERE album_id IS NOT NULL ORDER BY id"
            ).fetchall():
                media_id = str(row["id"])
                album_id = str(row["album_id"])
                album_links.append(
                    {
                        "local_id": media_id,
                        "payload": {
                            "assetId": _get_or_create_sync_id_conn(conn, "media_asset", media_id),
                            "albumId": _get_or_create_sync_id_conn(conn, "album", album_id),
                        },
                    }
                )
            published += _reconcile_local_relation_rows(
                conn,
                entity_type="media_album",
                rows=album_links,
                present_operation="upsert",
                missing_operation="delete",
            )

        studio_links = []
        if "studio_id" in columns:
            for row in conn.execute(
                "SELECT id, studio_id FROM media_assets WHERE studio_id IS NOT NULL ORDER BY id"
            ).fetchall():
                media_id = str(row["id"])
                studio_id = str(row["studio_id"])
                studio_row = conn.execute("SELECT name FROM studios WHERE id = ?", (studio_id,)).fetchone() if _table_exists(conn, "studios") else None
                studio_links.append(
                    {
                        "local_id": media_id,
                        "payload": {
                            "assetId": _get_or_create_sync_id_conn(conn, "media_asset", media_id),
                            "studioId": _get_or_create_sync_id_conn(conn, "studio", studio_id),
                            "studioName": studio_row["name"] if studio_row is not None else "",
                        },
                    }
                )
            published += _reconcile_local_relation_rows(
                conn,
                entity_type="media_studio",
                rows=studio_links,
                present_operation="upsert",
                missing_operation="delete",
            )

    if _table_exists(conn, "character_media"):
        character_links = []
        for row in conn.execute(
            "SELECT character_id, media_asset_id FROM character_media ORDER BY character_id, media_asset_id"
        ).fetchall():
            character_id = str(row["character_id"])
            media_id = str(row["media_asset_id"])
            character_links.append(
                {
                    "local_id": f"{character_id}:{media_id}",
                    "payload": {
                        "characterId": _get_or_create_sync_id_conn(conn, "character", character_id),
                        "assetId": _get_or_create_sync_id_conn(conn, "media_asset", media_id),
                    },
                }
            )
        published += _reconcile_local_relation_rows(
            conn,
            entity_type="character_media",
            rows=character_links,
            present_operation="link",
            missing_operation="unlink",
        )

    return published


def reconcile_desktop_metadata_changes(conn) -> int:
    """Snapshot desktop metadata into revisioned sync changes.

    This deliberately starts with standalone entities. Relationship mutation
    streams are added separately because they need independent identities and
    conflict rules.
    """
    published = 0
    published += _reconcile_local_entity_table(
        conn,
        entity_type="tag",
        table_name="tags",
        payload_builder=_tag_sync_payload,
        where_sql="UPPER(name) NOT IN ('FAV', 'HIDDEN')",
    )
    published += _reconcile_local_entity_table(
        conn,
        entity_type="album",
        table_name="albums",
        payload_builder=_album_sync_payload,
    )
    published += _reconcile_local_entity_table(
        conn,
        entity_type="studio",
        table_name="studios",
        payload_builder=_studio_sync_payload,
    )
    published += _reconcile_local_entity_table(
        conn,
        entity_type="character",
        table_name="characters",
        payload_builder=_character_sync_payload,
    )
    published += _reconcile_desktop_relationships(conn)
    return published


def _apply_media_asset_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("media_asset supports only upsert/delete operations")

    payload = dict(change.payload or {})
    if change.operation == "upsert":
        kind = str(payload.get("kind") or "other").strip().lower()
        if kind not in {"image", "video", "gif", "other"}:
            raise SyncApplyError("media_asset kind is invalid")
        display_name = payload.get("displayName")
        if display_name is not None and not isinstance(display_name, str):
            raise SyncApplyError("media_asset displayName must be a string or null")
        metadata = payload.get("metadata", {})
        if not isinstance(metadata, dict):
            raise SyncApplyError("media_asset metadata must be an object")
        payload["kind"] = kind
        payload["displayName"] = display_name
        payload["metadata"] = metadata
        payload["revision"] = new_revision
        payload["deletedAt"] = None
        payload["updatedAt"] = str(payload.get("updatedAt") or change.createdAt or _utc_now())
    else:
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        payload["updatedAt"] = str(payload.get("updatedAt") or change.createdAt or _utc_now())

    # Android-only logical assets deliberately remain in the sync shadow. A
    # generic remote change must never manufacture, rename, or delete a local
    # filesystem-backed media_assets row on Windows.
    return payload


def _apply_media_replica_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("media_replica supports only upsert/delete operations")

    payload = dict(change.payload or {})
    replica_id = str(payload.get("replicaId") or change.entityId).strip()
    if not replica_id or replica_id != change.entityId:
        raise SyncApplyError("media_replica identity does not match the change entity")

    existing = conn.execute(
        "SELECT replica_id, asset_sync_id, device_id FROM media_replicas WHERE replica_id = ?",
        (replica_id,),
    ).fetchone()

    if change.operation == "delete":
        if existing is not None and existing["device_id"] != peer["device_id"]:
            raise SyncApplyError("media_replica is owned by another device")
        conn.execute(
            "DELETE FROM media_replicas WHERE replica_id = ? AND device_id = ?",
            (replica_id, peer["device_id"]),
        )
        payload["replicaId"] = replica_id
        payload["deviceId"] = peer["device_id"]
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload

    asset_id = str(payload.get("assetId") or "").strip()
    device_id = str(payload.get("deviceId") or "").strip()
    if not asset_id:
        raise SyncApplyError("media_replica assetId is required")
    if device_id != peer["device_id"]:
        raise SyncApplyError("media_replica deviceId must match the authenticated peer")
    remote_asset = conn.execute(
        """
        SELECT deleted_at
        FROM sync_remote_entities
        WHERE entity_type = 'media_asset' AND entity_sync_id = ?
        """,
        (asset_id,),
    ).fetchone()
    local_asset = conn.execute(
        """
        SELECT 1
        FROM sync_entity_ids
        WHERE entity_type = 'media_asset' AND sync_id = ?
        """,
        (asset_id,),
    ).fetchone()
    if local_asset is None and (remote_asset is None or remote_asset["deleted_at"] is not None):
        raise SyncApplyError("media_replica references an unknown or deleted media_asset")
    if existing is not None:
        if existing["device_id"] != peer["device_id"]:
            raise SyncApplyError("media_replica is owned by another device")
        if existing["asset_sync_id"] != asset_id:
            raise SyncApplyError("media_replica cannot be reassigned to another asset")

    raw_availability = str(payload.get("availability") or "local").strip().lower()
    if raw_availability not in {"local", "missing", "pending"}:
        raise SyncApplyError("media_replica availability is invalid")
    desktop_availability = "remote" if raw_availability == "local" else raw_availability

    size_bytes = payload.get("sizeBytes")
    if size_bytes is not None:
        if isinstance(size_bytes, bool) or not isinstance(size_bytes, (int, float)) or int(size_bytes) < 0:
            raise SyncApplyError("media_replica sizeBytes must be a non-negative number or null")
        size_bytes = int(size_bytes)
    fingerprint = payload.get("fingerprint")
    if fingerprint is not None and not isinstance(fingerprint, str):
        raise SyncApplyError("media_replica fingerprint must be a string or null")
    updated_at = str(payload.get("updatedAt") or change.createdAt or _utc_now())

    conn.execute(
        """
        INSERT INTO media_replicas (
            replica_id, asset_sync_id, device_id, local_path, size_bytes,
            fingerprint, availability, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)
        ON CONFLICT(replica_id) DO UPDATE SET
            local_path = NULL,
            size_bytes = excluded.size_bytes,
            fingerprint = excluded.fingerprint,
            availability = excluded.availability,
            updated_at = excluded.updated_at
        """,
        (
            replica_id,
            asset_id,
            peer["device_id"],
            size_bytes,
            fingerprint,
            desktop_availability,
            updated_at,
        ),
    )
    payload.update(
        {
            "replicaId": replica_id,
            "assetId": asset_id,
            "deviceId": peer["device_id"],
            "sizeBytes": size_bytes,
            "fingerprint": fingerprint,
            "availability": raw_availability,
            "updatedAt": updated_at,
            "revision": new_revision,
            "deletedAt": None,
        }
    )
    payload.pop("localPath", None)
    payload.pop("uri", None)
    return payload


def _validate_string_list(value: Any, field_name: str) -> List[str]:
    if value is None:
        return []
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise SyncApplyError(f"{field_name} must be an array of strings")
    return [item.strip() for item in value if item.strip()]


def _validate_tag_parent_local(conn, tag_id: Optional[int], parent_id: Optional[int]) -> None:
    if parent_id is None:
        return
    if tag_id is not None and parent_id == tag_id:
        raise SyncApplyError("A tag cannot be its own parent")
    row = conn.execute("SELECT id FROM tags WHERE id = ?", (parent_id,)).fetchone()
    if row is None:
        raise SyncApplyError("Parent tag is not available on this PC")
    current = parent_id
    visited = set()
    while current is not None and current not in visited:
        if tag_id is not None and current == tag_id:
            raise SyncApplyError("Tag parent relationship would create a cycle")
        visited.add(current)
        parent = conn.execute("SELECT parent_id FROM tags WHERE id = ?", (current,)).fetchone()
        current = parent["parent_id"] if parent else None


def _apply_tag_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not _table_exists(conn, "tags"):
        raise SyncApplyError("Desktop tag catalog is unavailable")
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("tag supports only upsert/delete operations")

    payload = dict(change.payload or {})
    mapped_local = _mapped_local_id(conn, "tag", change.entityId)
    local_id = int(mapped_local) if mapped_local is not None else None

    if change.operation == "delete":
        if local_id is not None and conn.execute("SELECT 1 FROM tags WHERE id = ?", (local_id,)).fetchone():
            conn.execute("UPDATE tags SET parent_id = NULL WHERE parent_id = ?", (local_id,))
            if _table_exists(conn, "media_tags"):
                conn.execute("DELETE FROM media_tags WHERE tag_id = ?", (local_id,))
            conn.execute("DELETE FROM tags WHERE id = ?", (local_id,))
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload

    name = str(payload.get("name") or "").strip()
    if not name:
        raise SyncApplyError("tag name is required")
    if name.upper() in {"FAV", "HIDDEN"}:
        raise SyncApplyError("FAV and HIDDEN are reserved media states")
    aliases = _validate_string_list(payload.get("aliases", []), "tag aliases")
    description = str(payload.get("description") or "").strip()
    is_active = bool(payload.get("isActive", True))
    favorite = bool(payload.get("favorite", False))
    parent_sync_id = payload.get("parentTagId")
    if parent_sync_id == change.entityId:
        raise SyncApplyError("A tag cannot be its own parent")
    parent_id = _require_mapped_local_int(conn, "tag", parent_sync_id, "parentTagId")
    avatar_id = _validate_remote_media_image_ref(conn, payload.get("avatarAssetId"), "avatarAssetId")

    collision = conn.execute(
        "SELECT id FROM tags WHERE name = ? COLLATE NOCASE",
        (name,),
    ).fetchone()
    if collision is not None and (local_id is None or int(collision["id"]) != local_id):
        raise SyncConflictError("A different local tag already uses this name")

    _validate_tag_parent_local(conn, local_id, parent_id)
    if local_id is None:
        cursor = conn.execute(
            """
            INSERT INTO tags(name, is_active, avatar_id, aliases, description, favorite, parent_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (name, int(is_active), avatar_id, json.dumps(aliases), description, int(favorite), parent_id),
        )
        local_id = int(cursor.lastrowid)
    elif conn.execute("SELECT 1 FROM tags WHERE id = ?", (local_id,)).fetchone() is None:
        conn.execute(
            """
            INSERT INTO tags(id, name, is_active, avatar_id, aliases, description, favorite, parent_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (local_id, name, int(is_active), avatar_id, json.dumps(aliases), description, int(favorite), parent_id),
        )
    else:
        conn.execute(
            """
            UPDATE tags
            SET name = ?, is_active = ?, avatar_id = ?, aliases = ?,
                description = ?, favorite = ?, parent_id = ?
            WHERE id = ?
            """,
            (name, int(is_active), avatar_id, json.dumps(aliases), description, int(favorite), parent_id, local_id),
        )
    _bind_sync_id(conn, "tag", local_id, change.entityId)
    return {
        "name": name,
        "isActive": is_active,
        "aliases": aliases,
        "description": description,
        "favorite": favorite,
        "parentTagId": parent_sync_id or None,
        "avatarAssetId": payload.get("avatarAssetId") or None,
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": None,
    }


def _apply_album_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not _table_exists(conn, "albums"):
        raise SyncApplyError("Desktop album catalog is unavailable")
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("album supports only upsert/delete operations")
    payload = dict(change.payload or {})
    mapped_local = _mapped_local_id(conn, "album", change.entityId)
    local_id = int(mapped_local) if mapped_local is not None else None

    if change.operation == "delete":
        if local_id is not None:
            if _table_exists(conn, "media_assets"):
                columns = {row["name"] for row in conn.execute("PRAGMA table_info(media_assets)").fetchall()}
                if "album_id" in columns:
                    conn.execute("UPDATE media_assets SET album_id = NULL WHERE album_id = ?", (local_id,))
            conn.execute("DELETE FROM albums WHERE id = ?", (local_id,))
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload

    name = str(payload.get("name") or "").strip()
    if not name:
        raise SyncApplyError("album name is required")
    is_active = bool(payload.get("isActive", True))
    collision = conn.execute(
        "SELECT id FROM albums WHERE name = ? COLLATE NOCASE",
        (name,),
    ).fetchone()
    if collision is not None and (local_id is None or int(collision["id"]) != local_id):
        raise SyncConflictError("A different local album already uses this name")

    if local_id is None:
        cursor = conn.execute("INSERT INTO albums(name, is_active) VALUES (?, ?)", (name, int(is_active)))
        local_id = int(cursor.lastrowid)
    elif conn.execute("SELECT 1 FROM albums WHERE id = ?", (local_id,)).fetchone() is None:
        conn.execute("INSERT INTO albums(id, name, is_active) VALUES (?, ?, ?)", (local_id, name, int(is_active)))
    else:
        conn.execute("UPDATE albums SET name = ?, is_active = ? WHERE id = ?", (name, int(is_active), local_id))
    _bind_sync_id(conn, "album", local_id, change.entityId)
    return {
        "name": name,
        "isActive": is_active,
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": None,
    }


def _validate_studio_parent_local(conn, studio_id: Optional[int], parent_id: Optional[int]) -> None:
    if parent_id is None:
        return
    if studio_id is not None and parent_id == studio_id:
        raise SyncApplyError("A studio cannot be its own parent")
    row = conn.execute("SELECT id FROM studios WHERE id = ?", (parent_id,)).fetchone()
    if row is None:
        raise SyncApplyError("Parent studio is not available on this PC")

    current = parent_id
    visited = set()
    while current is not None:
        if studio_id is not None and current == studio_id:
            raise SyncApplyError("Studio parent relationship would create a cycle")
        if current in visited:
            raise SyncApplyError("Studio parent hierarchy already contains a cycle")
        visited.add(current)
        parent = conn.execute("SELECT parent_id FROM studios WHERE id = ?", (current,)).fetchone()
        current = parent["parent_id"] if parent else None


def _apply_studio_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not _table_exists(conn, "studios"):
        raise SyncApplyError("Desktop studio catalog is unavailable")
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("studio supports only upsert/delete operations")

    payload = dict(change.payload or {})
    mapped_local = _mapped_local_id(conn, "studio", change.entityId)
    local_id = int(mapped_local) if mapped_local is not None else None

    if change.operation == "delete":
        if local_id is not None and conn.execute("SELECT 1 FROM studios WHERE id = ?", (local_id,)).fetchone():
            conn.execute("UPDATE studios SET parent_id = NULL WHERE parent_id = ?", (local_id,))
            if _table_exists(conn, "media_assets"):
                media_columns = {
                    row["name"] for row in conn.execute("PRAGMA table_info(media_assets)").fetchall()
                }
                if "studio_id" in media_columns:
                    conn.execute("UPDATE media_assets SET studio_id = NULL WHERE studio_id = ?", (local_id,))
            conn.execute("DELETE FROM studios WHERE id = ?", (local_id,))
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload

    name = str(payload.get("name") or "").strip()
    if not name:
        raise SyncApplyError("studio name is required")
    aliases = _validate_string_list(payload.get("aliases", []), "studio aliases")
    description = str(payload.get("description") or "").strip()
    url = str(payload.get("url") or "").strip()
    is_active = bool(payload.get("isActive", True))
    favorite = bool(payload.get("favorite", False))
    parent_sync_id = payload.get("parentStudioId")
    if parent_sync_id == change.entityId:
        raise SyncApplyError("A studio cannot be its own parent")
    parent_id = _require_mapped_local_int(conn, "studio", parent_sync_id, "parentStudioId")
    image_id = _validate_remote_media_image_ref(conn, payload.get("imageAssetId"), "imageAssetId")

    collision = conn.execute(
        "SELECT id FROM studios WHERE name = ? COLLATE NOCASE",
        (name,),
    ).fetchone()
    if collision is not None and (local_id is None or int(collision["id"]) != local_id):
        raise SyncConflictError("A different local studio already uses this name")

    _validate_studio_parent_local(conn, local_id, parent_id)
    values = (
        name,
        int(is_active),
        json.dumps(aliases),
        description,
        url,
        int(favorite),
        image_id,
        parent_id,
    )
    existing_local = local_id is not None and conn.execute(
        "SELECT 1 FROM studios WHERE id = ?", (local_id,)
    ).fetchone() is not None
    if local_id is None:
        cursor = conn.execute(
            """
            INSERT INTO studios(name, is_active, aliases, description, url, favorite, image_id, parent_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            values,
        )
        local_id = int(cursor.lastrowid)
    elif not existing_local:
        conn.execute(
            """
            INSERT INTO studios(id, name, is_active, aliases, description, url, favorite, image_id, parent_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (local_id, *values),
        )
    else:
        conn.execute(
            """
            UPDATE studios
            SET name = ?, is_active = ?, aliases = ?, description = ?, url = ?,
                favorite = ?, image_id = ?, parent_id = ?
            WHERE id = ?
            """,
            (*values, local_id),
        )

    _bind_sync_id(conn, "studio", local_id, change.entityId)
    return {
        "name": name,
        "isActive": is_active,
        "aliases": aliases,
        "description": description,
        "url": url,
        "favorite": favorite,
        "parentStudioId": parent_sync_id or None,
        "imageAssetId": payload.get("imageAssetId") or None,
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": None,
    }


def _cleanup_character_local(conn, local_id: int) -> None:
    cleanup = [
        ("character_featured_media", "DELETE FROM character_featured_media WHERE character_id = ?", (local_id,)),
        ("character_notes", "DELETE FROM character_notes WHERE character_id = ?", (local_id,)),
        ("character_relations", "DELETE FROM character_relations WHERE character_id = ? OR related_character_id = ?", (local_id, local_id)),
        ("character_collection_members", "DELETE FROM character_collection_members WHERE character_id = ?", (local_id,)),
        ("character_external_identities", "DELETE FROM character_external_identities WHERE character_id = ?", (local_id,)),
        ("character_visual_details", "DELETE FROM character_visual_details WHERE character_id = ?", (local_id,)),
        ("character_media", "DELETE FROM character_media WHERE character_id = ?", (local_id,)),
    ]
    for table_name, statement, params in cleanup:
        if _table_exists(conn, table_name):
            conn.execute(statement, params)
    conn.execute("DELETE FROM characters WHERE id = ?", (local_id,))


def _apply_character_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not _table_exists(conn, "characters"):
        raise SyncApplyError("Desktop character catalog is unavailable")
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("character supports only upsert/delete operations")
    payload = dict(change.payload or {})
    if "rootFolder" in payload or "root_folder" in payload:
        raise SyncApplyError("Character root folder is device-local and cannot be synchronized")
    mapped_local = _mapped_local_id(conn, "character", change.entityId)
    local_id = int(mapped_local) if mapped_local is not None else None

    if change.operation == "delete":
        if local_id is not None and conn.execute("SELECT 1 FROM characters WHERE id = ?", (local_id,)).fetchone():
            _cleanup_character_local(conn, local_id)
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload

    name = str(payload.get("name") or "").strip()
    if not name or len(name) > 200:
        raise SyncApplyError("character name is required and must be at most 200 characters")
    collision = conn.execute(
        "SELECT id FROM characters WHERE name = ? COLLATE NOCASE",
        (name,),
    ).fetchone()
    if collision is not None and (local_id is None or int(collision["id"]) != local_id):
        raise SyncConflictError("A different local character already uses this name")

    age = payload.get("age")
    if age is not None:
        if isinstance(age, bool):
            raise SyncApplyError("character age must be a non-negative integer or null")
        try:
            age = int(age)
        except (TypeError, ValueError) as error:
            raise SyncApplyError("character age must be a non-negative integer or null") from error
        if age < 0:
            raise SyncApplyError("character age must be a non-negative integer or null")
    rating = payload.get("rating", 0)
    if isinstance(rating, bool):
        raise SyncApplyError("character rating must be an integer from 0 to 5")
    try:
        rating = int(rating)
    except (TypeError, ValueError) as error:
        raise SyncApplyError("character rating must be an integer from 0 to 5") from error
    if not 0 <= rating <= 5:
        raise SyncApplyError("character rating must be an integer from 0 to 5")
    tags = _validate_string_list(payload.get("tags", []), "character tags")
    custom_fields = payload.get("customFields", {})
    if custom_fields is None:
        custom_fields = {}
    if not isinstance(custom_fields, dict):
        raise SyncApplyError("character customFields must be an object")
    avatar_id = _validate_remote_media_image_ref(conn, payload.get("avatarAssetId"), "avatarAssetId")
    banner_id = _validate_remote_media_image_ref(conn, payload.get("bannerAssetId"), "bannerAssetId")

    values = (
        name,
        payload.get("alias"),
        payload.get("bio"),
        age,
        payload.get("nationality"),
        payload.get("gender"),
        payload.get("race"),
        avatar_id,
        banner_id,
        rating,
        json.dumps(tags),
        json.dumps(custom_fields),
        int(bool(payload.get("favorite", False))),
        int(bool(payload.get("hidden", False))),
        int(bool(payload.get("archived", False))),
    )
    existing_local = local_id is not None and conn.execute(
        "SELECT 1 FROM characters WHERE id = ?", (local_id,)
    ).fetchone() is not None
    if local_id is None:
        cursor = conn.execute(
            """
            INSERT INTO characters(
                name, alias, bio, age, nationality, gender, race,
                avatar_id, banner_id, rating, tags, custom_fields,
                favorite, hidden, archived, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            """,
            values,
        )
        local_id = int(cursor.lastrowid)
    elif not existing_local:
        conn.execute(
            """
            INSERT INTO characters(
                id, name, alias, bio, age, nationality, gender, race,
                avatar_id, banner_id, rating, tags, custom_fields,
                favorite, hidden, archived, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            """,
            (local_id, *values),
        )
    else:
        conn.execute(
            """
            UPDATE characters SET
                name = ?, alias = ?, bio = ?, age = ?, nationality = ?, gender = ?, race = ?,
                avatar_id = ?, banner_id = ?, rating = ?, tags = ?, custom_fields = ?,
                favorite = ?, hidden = ?, archived = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (*values, local_id),
        )
    _bind_sync_id(conn, "character", local_id, change.entityId)
    return {
        "name": name,
        "alias": payload.get("alias"),
        "bio": payload.get("bio"),
        "age": age,
        "nationality": payload.get("nationality"),
        "gender": payload.get("gender"),
        "race": payload.get("race"),
        "rating": rating,
        "tags": tags,
        "customFields": custom_fields,
        "favorite": bool(payload.get("favorite", False)),
        "hidden": bool(payload.get("hidden", False)),
        "archived": bool(payload.get("archived", False)),
        "avatarAssetId": payload.get("avatarAssetId") or None,
        "bannerAssetId": payload.get("bannerAssetId") or None,
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": None,
    }


def _relation_local_ids_from_payload(conn, payload: Dict[str, Any], specs: List[tuple]) -> List[int]:
    result = []
    for entity_type, field_name in specs:
        result.append(_require_mapped_local_int(conn, entity_type, payload.get(field_name), field_name))
    if any(value is None for value in result):
        raise SyncApplyError("Relationship references are required")
    return [int(value) for value in result]


def _apply_media_tag_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not (_table_exists(conn, "media_tags") and _table_exists(conn, "tags") and _table_exists(conn, "media_assets")):
        raise SyncApplyError("Desktop media-tag relationships are unavailable")
    if change.operation not in {"link", "unlink"}:
        raise SyncApplyError("media_tag supports only link/unlink operations")
    payload = dict(change.payload or {})
    media_id, tag_id = _relation_local_ids_from_payload(
        conn,
        payload,
        [("media_asset", "assetId"), ("tag", "tagId")],
    )
    if conn.execute("SELECT 1 FROM media_assets WHERE id = ?", (media_id,)).fetchone() is None:
        raise SyncApplyError("media_tag asset is not available on this PC")
    if conn.execute("SELECT 1 FROM tags WHERE id = ?", (tag_id,)).fetchone() is None:
        raise SyncApplyError("media_tag tag is not available on this PC")
    local_key = f"{media_id}:{tag_id}"
    if change.operation == "link":
        conn.execute("INSERT OR IGNORE INTO media_tags(media_id, tag_id) VALUES (?, ?)", (media_id, tag_id))
    else:
        conn.execute("DELETE FROM media_tags WHERE media_id = ? AND tag_id = ?", (media_id, tag_id))
    _bind_sync_id(conn, "media_tag", local_key, change.entityId)
    return {
        "assetId": payload.get("assetId"),
        "tagId": payload.get("tagId"),
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": _utc_now() if change.operation == "unlink" else None,
    }


def _apply_media_album_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not (_table_exists(conn, "media_assets") and _table_exists(conn, "albums")):
        raise SyncApplyError("Desktop media-album relationships are unavailable")
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(media_assets)").fetchall()}
    if "album_id" not in columns:
        raise SyncApplyError("Desktop media-album relationships are unavailable")
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("media_album supports only upsert/delete operations")
    payload = dict(change.payload or {})
    media_id = _require_mapped_local_int(conn, "media_asset", payload.get("assetId"), "assetId")
    if media_id is None:
        mapped_relation = _mapped_local_id(conn, "media_album", change.entityId)
        media_id = int(mapped_relation) if mapped_relation is not None else None
    if media_id is None or conn.execute("SELECT 1 FROM media_assets WHERE id = ?", (media_id,)).fetchone() is None:
        raise SyncApplyError("media_album asset is not available on this PC")
    if change.operation == "delete":
        conn.execute("UPDATE media_assets SET album_id = NULL WHERE id = ?", (media_id,))
        _bind_sync_id(conn, "media_album", str(media_id), change.entityId)
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload
    album_id = _require_mapped_local_int(conn, "album", payload.get("albumId"), "albumId")
    if album_id is None or conn.execute("SELECT 1 FROM albums WHERE id = ?", (album_id,)).fetchone() is None:
        raise SyncApplyError("media_album album is not available on this PC")
    conn.execute("UPDATE media_assets SET album_id = ? WHERE id = ?", (album_id, media_id))
    _bind_sync_id(conn, "media_album", str(media_id), change.entityId)
    return {
        "assetId": payload.get("assetId"),
        "albumId": payload.get("albumId"),
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": None,
    }


def _apply_media_studio_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not (_table_exists(conn, "media_assets") and _table_exists(conn, "studios")):
        raise SyncApplyError("Desktop media-studio relationships are unavailable")
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(media_assets)").fetchall()}
    if "studio_id" not in columns:
        raise SyncApplyError("Desktop media-studio relationships are unavailable")
    if change.operation not in {"upsert", "delete"}:
        raise SyncApplyError("media_studio supports only upsert/delete operations")
    payload = dict(change.payload or {})
    media_id = _require_mapped_local_int(conn, "media_asset", payload.get("assetId"), "assetId")
    if media_id is None:
        mapped_relation = _mapped_local_id(conn, "media_studio", change.entityId)
        media_id = int(mapped_relation) if mapped_relation is not None else None
    if media_id is None or conn.execute("SELECT 1 FROM media_assets WHERE id = ?", (media_id,)).fetchone() is None:
        raise SyncApplyError("media_studio asset is not available on this PC")
    if change.operation == "delete":
        conn.execute("UPDATE media_assets SET studio_id = NULL WHERE id = ?", (media_id,))
        _bind_sync_id(conn, "media_studio", str(media_id), change.entityId)
        payload["revision"] = new_revision
        payload["deletedAt"] = _utc_now()
        return payload
    studio_id = _require_mapped_local_int(conn, "studio", payload.get("studioId"), "studioId")
    if studio_id is None or conn.execute("SELECT 1 FROM studios WHERE id = ?", (studio_id,)).fetchone() is None:
        raise SyncApplyError("media_studio studio is not available on this PC")
    conn.execute("UPDATE media_assets SET studio_id = ? WHERE id = ?", (studio_id, media_id))
    _bind_sync_id(conn, "media_studio", str(media_id), change.entityId)
    return {
        "assetId": payload.get("assetId"),
        "studioId": payload.get("studioId"),
        "studioName": payload.get("studioName") or "",
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": None,
    }


def _apply_character_media_change(conn, change: IncomingChange, peer: Dict[str, Any], new_revision: int) -> Dict[str, Any]:
    if not (_table_exists(conn, "character_media") and _table_exists(conn, "characters") and _table_exists(conn, "media_assets")):
        raise SyncApplyError("Desktop character-media relationships are unavailable")
    if change.operation not in {"link", "unlink"}:
        raise SyncApplyError("character_media supports only link/unlink operations")
    payload = dict(change.payload or {})
    character_id, media_id = _relation_local_ids_from_payload(
        conn,
        payload,
        [("character", "characterId"), ("media_asset", "assetId")],
    )
    if conn.execute("SELECT 1 FROM characters WHERE id = ?", (character_id,)).fetchone() is None:
        raise SyncApplyError("character_media character is not available on this PC")
    if conn.execute("SELECT 1 FROM media_assets WHERE id = ?", (media_id,)).fetchone() is None:
        raise SyncApplyError("character_media asset is not available on this PC")
    local_key = f"{character_id}:{media_id}"
    if change.operation == "link":
        conn.execute(
            "INSERT OR IGNORE INTO character_media"
            "(character_id, media_asset_id, linked_at) VALUES (?, ?, CURRENT_TIMESTAMP)",
            (character_id, media_id),
        )
    else:
        conn.execute(
            "DELETE FROM character_media WHERE character_id = ? AND media_asset_id = ?",
            (character_id, media_id),
        )
        if _table_exists(conn, "character_featured_media"):
            conn.execute(
                "DELETE FROM character_featured_media WHERE character_id = ? AND media_asset_id = ?",
                (character_id, media_id),
            )
    conn.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (character_id,))
    _bind_sync_id(conn, "character_media", local_key, change.entityId)
    return {
        "characterId": payload.get("characterId"),
        "assetId": payload.get("assetId"),
        "revision": new_revision,
        "updatedAt": str(payload.get("updatedAt") or change.createdAt or _utc_now()),
        "deletedAt": _utc_now() if change.operation == "unlink" else None,
    }


def _apply_incoming_change(conn, change: IncomingChange, peer: Dict[str, Any]) -> Dict[str, Any]:
    current_revision = _current_remote_revision(conn, change.entityType, change.entityId)
    requested_base = 0 if change.baseRevision is None else int(change.baseRevision)
    if requested_base != current_revision:
        return {
            "status": "conflict",
            "revision": current_revision,
            "reason": f"Expected base revision {current_revision}, received {requested_base}",
        }

    new_revision = current_revision + 1
    if change.entityType == "media_asset":
        normalized_payload = _apply_media_asset_change(conn, change, peer, new_revision)
    elif change.entityType == "media_replica":
        normalized_payload = _apply_media_replica_change(conn, change, peer, new_revision)
    elif change.entityType == "tag":
        normalized_payload = _apply_tag_change(conn, change, peer, new_revision)
    elif change.entityType == "album":
        normalized_payload = _apply_album_change(conn, change, peer, new_revision)
    elif change.entityType == "studio":
        normalized_payload = _apply_studio_change(conn, change, peer, new_revision)
    elif change.entityType == "character":
        normalized_payload = _apply_character_change(conn, change, peer, new_revision)
    elif change.entityType == "media_tag":
        normalized_payload = _apply_media_tag_change(conn, change, peer, new_revision)
    elif change.entityType == "media_album":
        normalized_payload = _apply_media_album_change(conn, change, peer, new_revision)
    elif change.entityType == "media_studio":
        normalized_payload = _apply_media_studio_change(conn, change, peer, new_revision)
    elif change.entityType == "character_media":
        normalized_payload = _apply_character_media_change(conn, change, peer, new_revision)
    else:
        return {
            "status": "rejected",
            "revision": current_revision,
            "reason": f"Desktop apply is not enabled for entity type '{change.entityType}' yet",
        }

    _store_remote_entity(
        conn,
        entity_type=change.entityType,
        entity_sync_id=change.entityId,
        origin_device_id=peer["device_id"],
        payload=normalized_payload,
        revision=new_revision,
        operation=change.operation,
        updated_at=change.createdAt or _utc_now(),
    )
    return {"status": "applied", "revision": new_revision, "reason": None}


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


def _wire_pair_request(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "requestId": row["request_id"],
        "deviceId": row["device_id"],
        "name": row["name"],
        "deviceType": row["device_type"],
        "platform": row["platform"],
        "capabilities": json.loads(row.get("capabilities_json") or "[]"),
        "protocolVersion": int(row["protocol_version"]),
        "transport": row.get("transport") or "wifi",
        "wifiEndpoint": row.get("wifi_endpoint"),
        "clientHost": row.get("client_host"),
        "status": row.get("status") or "pending",
        "requestedAt": row.get("requested_at"),
        "updatedAt": row.get("updated_at"),
    }


def _wire_blacklist(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "deviceId": row["device_id"],
        "name": row.get("name"),
        "deviceType": row.get("device_type"),
        "platform": row.get("platform"),
        "blockedAt": row.get("blocked_at"),
    }


def _presence_by_device(conn) -> Dict[str, Dict[str, Any]]:
    rows = conn.execute("SELECT * FROM sync_peer_presence").fetchall()
    result: Dict[str, Dict[str, Any]] = {}
    for raw in rows:
        row = dict(raw)
        try:
            state = json.loads(row.get("state_json") or "{}")
        except (TypeError, json.JSONDecodeError):
            state = {}
        result[row["device_id"]] = {
            "transport": row.get("transport"),
            "clientHost": row.get("client_host"),
            "state": state if isinstance(state, dict) else {},
            "updatedAt": row.get("updated_at"),
        }
    return result


def _record_peer_presence(conn, device_id: str, *, transport: Optional[str], client_host: Optional[str], state: Optional[Dict[str, Any]]) -> None:
    now = _utc_now()
    conn.execute(
        """
        INSERT INTO sync_peer_presence(device_id, transport, client_host, state_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
            transport = excluded.transport,
            client_host = excluded.client_host,
            state_json = excluded.state_json,
            updated_at = excluded.updated_at
        """,
        (
            device_id,
            str(transport or "unknown")[:32],
            str(client_host or "")[:128] or None,
            json.dumps(state or {}),
            now,
        ),
    )


def _is_blacklisted(conn, device_id: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM sync_device_blacklist WHERE device_id = ?",
        (device_id,),
    ).fetchone() is not None


def _upsert_peer_from_request(conn, row: Dict[str, Any], auth_token: str) -> None:
    now = _utc_now()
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
            row["device_id"],
            row["name"],
            row["device_type"],
            row["platform"],
            row["capabilities_json"],
            int(row["protocol_version"]),
            _token_hash(auth_token),
            now,
            now,
        ),
    )


def _require_local_request(request: Request) -> None:
    host = request.client.host if request.client else ""
    if not is_local_client_host(host):
        raise HTTPException(status_code=403, detail="Desktop sync settings are only available on this PC")


def is_local_client_host(host: str) -> bool:
    return str(host or "").strip().lower() in {"127.0.0.1", "::1", "localhost", "testclient"}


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


def _run_adb(args: List[str], timeout: float = 3.0) -> Dict[str, Any]:
    adb = _resolve_adb_executable()
    if not adb:
        return {"ok": False, "stdout": "", "stderr": "ADB executable was not found in PATH"}
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        completed = subprocess.run(
            [adb, "-d", *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            creationflags=creationflags,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"ok": False, "stdout": "", "stderr": str(exc)}
    return {
        "ok": completed.returncode == 0,
        "stdout": completed.stdout or "",
        "stderr": completed.stderr or "",
    }


def _resolve_adb_executable() -> Optional[str]:
    executable = "adb.exe" if os.name == "nt" else "adb"
    candidates = [
        os.environ.get("MY_SPACE_ADB"),
        os.path.join(os.environ["ANDROID_SDK_ROOT"], "platform-tools", executable)
        if os.environ.get("ANDROID_SDK_ROOT")
        else None,
        os.path.join(os.environ["ANDROID_HOME"], "platform-tools", executable)
        if os.environ.get("ANDROID_HOME")
        else None,
        os.path.join(os.environ["LOCALAPPDATA"], "Android", "Sdk", "platform-tools", executable)
        if os.environ.get("LOCALAPPDATA")
        else None,
    ]
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return shutil.which("adb")


def _usb_sync_status() -> Dict[str, Any]:
    api_port = int(os.environ.get("MY_SPACE_API_PORT", "18472"))
    adb_available = _resolve_adb_executable() is not None
    if not adb_available:
        return {
            "adbAvailable": False,
            "deviceConnected": False,
            "ready": False,
            "port": api_port,
            "error": "ADB executable was not found in PATH",
        }

    state = _run_adb(["get-state"])
    device_connected = state["ok"] and state["stdout"].strip().lower() == "device"
    if not device_connected:
        return {
            "adbAvailable": True,
            "deviceConnected": False,
            "ready": False,
            "port": api_port,
            "error": (state["stderr"] or "No authorized USB Android device is connected").strip(),
        }

    reverse = _run_adb(["reverse", "--list"])
    ready = False
    if reverse["ok"]:
        target = f"tcp:{api_port}"
        ready = any(
            len(parts := line.strip().split()) >= 2 and parts[-2:] == [target, target]
            for line in reverse["stdout"].splitlines()
        )
    return {
        "adbAvailable": True,
        "deviceConnected": True,
        "ready": ready,
        "port": api_port,
        "error": None if reverse["ok"] else (reverse["stderr"] or "Could not inspect ADB reverse mappings").strip(),
    }


def authenticate_peer_credentials(peer_id: Optional[str], token: Optional[str], *, touch: bool = True) -> Dict[str, Any]:
    if not peer_id or not token:
        raise HTTPException(status_code=401, detail="Peer credentials are required")
    conn = get_db_connection()
    try:
        row = conn.execute("SELECT * FROM sync_peers WHERE device_id = ?", (peer_id,)).fetchone()
        if row is None or not secrets.compare_digest(row["auth_token_hash"], _token_hash(token)):
            raise HTTPException(status_code=401, detail="Peer credentials are invalid")
        if touch:
            conn.execute("UPDATE sync_peers SET last_seen_at = ? WHERE device_id = ?", (_utc_now(), peer_id))
            conn.commit()
        return dict(row)
    finally:
        conn.close()


def peer_credentials_from_request(request) -> tuple:
    peer_id = request.headers.get("X-MySpace-Peer-Id") or request.cookies.get(LAN_AUTH_COOKIE_ID)
    token = request.headers.get("X-MySpace-Peer-Token") or request.cookies.get(LAN_AUTH_COOKIE_TOKEN)
    return peer_id, token


def require_peer_request(request, *, touch: bool = True) -> Dict[str, Any]:
    peer_id, token = peer_credentials_from_request(request)
    return authenticate_peer_credentials(peer_id, token, touch=touch)


def _require_peer(request: Request) -> Dict[str, Any]:
    return authenticate_peer_credentials(
        request.headers.get("X-MySpace-Peer-Id"),
        request.headers.get("X-MySpace-Peer-Token"),
    )


@router.get("/discovery")
def discovery_info():
    local = ensure_local_device()
    return {
        "service": "my-space",
        "localDevice": _wire_device(local),
        "protocolVersion": SYNC_PROTOCOL_VERSION,
        "apiPort": int(os.environ.get("MY_SPACE_API_PORT", "18472")),
        "pairingEnabled": bool(local.get("pairing_enabled", 1)),
    }


@router.post("/pairing-requests")
def create_pairing_request(payload: AutoPairRequest, request: Request):
    if payload.device.protocolVersion != SYNC_PROTOCOL_VERSION:
        raise HTTPException(status_code=409, detail="Sync protocol version mismatch")
    local = ensure_local_device()
    if not bool(local.get("pairing_enabled", 1)):
        raise HTTPException(status_code=403, detail="New device requests are disabled on this PC")

    transport = str(payload.transport or "wifi").strip().lower()
    if transport not in {"usb", "wifi"}:
        raise HTTPException(status_code=400, detail="Unsupported sync transport")
    client_host = request.client.host if request.client else "unknown"
    now = _utc_now()
    conn = get_db_connection()
    try:
        if _is_blacklisted(conn, payload.device.deviceId):
            raise HTTPException(status_code=403, detail="This device is blocked on the desktop")
        existing = conn.execute(
            "SELECT request_id FROM sync_pair_requests WHERE device_id = ?",
            (payload.device.deviceId,),
        ).fetchone()
        request_id = existing["request_id"] if existing else str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO sync_pair_requests(
                request_id, device_id, name, device_type, platform,
                capabilities_json, protocol_version, request_secret_hash,
                transport, wifi_endpoint, client_host, status,
                issued_auth_token, requested_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
            ON CONFLICT(device_id) DO UPDATE SET
                name = excluded.name,
                device_type = excluded.device_type,
                platform = excluded.platform,
                capabilities_json = excluded.capabilities_json,
                protocol_version = excluded.protocol_version,
                request_secret_hash = excluded.request_secret_hash,
                transport = excluded.transport,
                wifi_endpoint = excluded.wifi_endpoint,
                client_host = excluded.client_host,
                status = 'pending',
                issued_auth_token = NULL,
                updated_at = excluded.updated_at
            """,
            (
                request_id,
                payload.device.deviceId,
                payload.device.name,
                payload.device.deviceType,
                payload.device.platform,
                json.dumps(payload.device.capabilities),
                payload.device.protocolVersion,
                _token_hash(payload.requestSecret),
                transport,
                payload.wifiEndpoint,
                client_host,
                now,
                now,
            ),
        )
        conn.commit()
        row = dict(conn.execute(
            "SELECT * FROM sync_pair_requests WHERE device_id = ?",
            (payload.device.deviceId,),
        ).fetchone())
    finally:
        conn.close()
    return {
        **_wire_pair_request(row),
        "localDevice": _wire_device(local),
    }


@router.get("/pairing-requests/{request_id}")
def pairing_request_status(request_id: str, request: Request):
    request_secret = request.headers.get("X-MySpace-Pair-Request-Secret")
    if not request_secret:
        raise HTTPException(status_code=401, detail="Pairing request secret is required")
    conn = get_db_connection()
    try:
        raw = conn.execute(
            "SELECT * FROM sync_pair_requests WHERE request_id = ?",
            (request_id,),
        ).fetchone()
        if raw is None:
            raise HTTPException(status_code=404, detail="Pairing request was not found")
        row = dict(raw)
        if not secrets.compare_digest(row["request_secret_hash"], _token_hash(request_secret)):
            raise HTTPException(status_code=403, detail="Pairing request secret is invalid")
        result = {
            **_wire_pair_request(row),
            "localDevice": _wire_device(ensure_local_device()),
            "pairedDeviceId": row["device_id"],
        }
        if row.get("status") == "approved" and row.get("issued_auth_token"):
            result["authToken"] = row["issued_auth_token"]
        return result
    finally:
        conn.close()


@router.get("/pairing-requests")
def list_pairing_requests(request: Request):
    _require_local_request(request)
    conn = get_db_connection()
    try:
        rows = [dict(row) for row in conn.execute(
            "SELECT * FROM sync_pair_requests WHERE status = 'pending' ORDER BY requested_at ASC"
        ).fetchall()]
    finally:
        conn.close()
    return {"requests": [_wire_pair_request(row) for row in rows]}


@router.post("/pairing-requests/{request_id}/decision")
def decide_pairing_request(request_id: str, payload: PairingDecision, request: Request):
    _require_local_request(request)
    decision = str(payload.decision or "").strip().lower()
    if decision not in {"approve", "reject", "blacklist"}:
        raise HTTPException(status_code=400, detail="Decision must be approve, reject, or blacklist")

    conn = get_db_connection()
    try:
        raw = conn.execute(
            "SELECT * FROM sync_pair_requests WHERE request_id = ?",
            (request_id,),
        ).fetchone()
        if raw is None:
            raise HTTPException(status_code=404, detail="Pairing request was not found")
        row = dict(raw)
        now = _utc_now()
        if decision == "approve":
            if _is_blacklisted(conn, row["device_id"]):
                raise HTTPException(status_code=409, detail="Unblock this device before approving it")
            auth_token = secrets.token_urlsafe(32)
            _upsert_peer_from_request(conn, row, auth_token)
            _record_peer_presence(
                conn,
                row["device_id"],
                transport=row.get("transport"),
                client_host=row.get("client_host"),
                state={"connection": "approved", "desktopSynced": False},
            )
            conn.execute(
                "UPDATE sync_pair_requests SET status = 'approved', issued_auth_token = ?, updated_at = ? WHERE request_id = ?",
                (auth_token, now, request_id),
            )
        elif decision == "blacklist":
            conn.execute(
                """
                INSERT INTO sync_device_blacklist(device_id, name, device_type, platform, blocked_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(device_id) DO UPDATE SET
                    name = excluded.name,
                    device_type = excluded.device_type,
                    platform = excluded.platform,
                    blocked_at = excluded.blocked_at
                """,
                (row["device_id"], row["name"], row["device_type"], row["platform"], now),
            )
            conn.execute("DELETE FROM sync_peers WHERE device_id = ?", (row["device_id"],))
            conn.execute("DELETE FROM sync_peer_presence WHERE device_id = ?", (row["device_id"],))
            conn.execute(
                "UPDATE sync_pair_requests SET status = 'blacklisted', issued_auth_token = NULL, updated_at = ? WHERE request_id = ?",
                (now, request_id),
            )
        else:
            conn.execute(
                "UPDATE sync_pair_requests SET status = 'rejected', issued_auth_token = NULL, updated_at = ? WHERE request_id = ?",
                (now, request_id),
            )
        conn.commit()
        updated = dict(conn.execute(
            "SELECT * FROM sync_pair_requests WHERE request_id = ?",
            (request_id,),
        ).fetchone())
    finally:
        conn.close()
    return _wire_pair_request(updated)


@router.get("/blacklist")
def list_blacklisted_devices(request: Request):
    _require_local_request(request)
    conn = get_db_connection()
    try:
        rows = [dict(row) for row in conn.execute(
            "SELECT * FROM sync_device_blacklist ORDER BY blocked_at DESC"
        ).fetchall()]
    finally:
        conn.close()
    return {"devices": [_wire_blacklist(row) for row in rows]}


@router.delete("/blacklist/{device_id}")
def unblock_device(device_id: str, request: Request):
    _require_local_request(request)
    conn = get_db_connection()
    try:
        cursor = conn.execute("DELETE FROM sync_device_blacklist WHERE device_id = ?", (device_id,))
        conn.commit()
    finally:
        conn.close()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Blocked device was not found")
    return {"message": "Device unblocked", "deviceId": device_id}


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
        presence = _presence_by_device(conn)
        pending_requests = [dict(row) for row in conn.execute(
            "SELECT * FROM sync_pair_requests WHERE status = 'pending' ORDER BY requested_at ASC"
        ).fetchall()]
        blacklist = [dict(row) for row in conn.execute(
            "SELECT * FROM sync_device_blacklist ORDER BY blocked_at DESC"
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
        "peers": [
            {**_wire_peer(peer), "presence": presence.get(peer["device_id"])}
            for peer in peers
        ],
        "pendingRequests": [_wire_pair_request(row) for row in pending_requests],
        "blacklist": [_wire_blacklist(row) for row in blacklist],
        "protocolVersion": SYNC_PROTOCOL_VERSION,
    }


@router.get("/usb-status")
def usb_status(request: Request):
    _require_local_request(request)
    return _usb_sync_status()


@router.post("/usb-retry")
def retry_usb_tunnel(request: Request):
    _require_local_request(request)
    status = _usb_sync_status()
    if not status["adbAvailable"] or not status["deviceConnected"]:
        return status
    port = int(status["port"])
    reverse = _run_adb(["reverse", f"tcp:{port}", f"tcp:{port}"])
    refreshed = _usb_sync_status()
    if not refreshed["ready"] and reverse["stderr"]:
        refreshed["error"] = reverse["stderr"].strip()
    return refreshed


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
        conn.execute("DELETE FROM sync_peer_presence WHERE device_id = ?", (device_id,))
        conn.execute("DELETE FROM sync_pair_requests WHERE device_id = ?", (device_id,))
        conn.commit()
    finally:
        conn.close()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Paired device was not found")
    return {"message": "Device access revoked", "deviceId": device_id}


@router.post("/pair")
def pair_device(payload: PairRequest, response: Response, request: Request):
    if payload.device.protocolVersion != SYNC_PROTOCOL_VERSION:
        raise HTTPException(status_code=409, detail="Sync protocol version mismatch")
    local = ensure_local_device()
    if not bool(local.get("pairing_enabled", 1)):
        raise HTTPException(status_code=403, detail="New device pairing is disabled on this PC")
    client_host = request.client.host if request.client else "unknown"
    now_mono = time.monotonic()
    recent_failures = [
        timestamp
        for timestamp in _pair_failures_by_host.get(client_host, [])
        if now_mono - timestamp < PAIR_ATTEMPT_WINDOW_SECONDS
    ]
    _pair_failures_by_host[client_host] = recent_failures
    if len(recent_failures) >= PAIR_ATTEMPT_MAX_FAILURES:
        raise HTTPException(status_code=429, detail="Too many failed pairing attempts. Try again later.")
    if int(local["pairing_code_expires_at"]) <= int(time.time()) or not secrets.compare_digest(
        local["pairing_code"], payload.pairingCode
    ):
        recent_failures.append(now_mono)
        _pair_failures_by_host[client_host] = recent_failures
        raise HTTPException(status_code=403, detail="Pairing code is invalid or expired")

    auth_token = secrets.token_urlsafe(32)
    now = _utc_now()
    conn = get_db_connection()
    try:
        if _is_blacklisted(conn, payload.device.deviceId):
            raise HTTPException(status_code=403, detail="This device is blocked on the desktop")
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
        conn.execute("DELETE FROM sync_pair_requests WHERE device_id = ?", (payload.device.deviceId,))
        conn.commit()
    finally:
        conn.close()
    _pair_failures_by_host.pop(client_host, None)

    if payload.device.deviceType == "browser":
        response.set_cookie(
            LAN_AUTH_COOKIE_ID,
            payload.device.deviceId,
            max_age=LAN_AUTH_COOKIE_MAX_AGE,
            httponly=True,
            samesite="strict",
            secure=False,
            path="/",
        )
        response.set_cookie(
            LAN_AUTH_COOKIE_TOKEN,
            auth_token,
            max_age=LAN_AUTH_COOKIE_MAX_AGE,
            httponly=True,
            samesite="strict",
            secure=False,
            path="/",
        )

    result = {
        "protocolVersion": SYNC_PROTOCOL_VERSION,
        "localDevice": _wire_device(local),
        "pairedDeviceId": payload.device.deviceId,
    }
    # LAN browsers authenticate with the HttpOnly cookies above. Keeping the
    # bearer token out of JavaScript-visible response data preserves the point
    # of using HttpOnly storage. Native/mobile peers still need the token body
    # so they can persist it in platform-secure storage and send peer headers.
    if payload.device.deviceType != "browser":
        result["authToken"] = auth_token
    return result


@router.post("/hello")
def hello(payload: HelloRequest, request: Request):
    peer = _require_peer(request)
    if peer["device_id"] != payload.device.deviceId:
        raise HTTPException(status_code=403, detail="Peer identity does not match the authenticated device")
    if payload.device.protocolVersion != SYNC_PROTOCOL_VERSION:
        raise HTTPException(status_code=409, detail="Sync protocol version mismatch")
    conn = get_db_connection()
    try:
        _record_peer_presence(
            conn,
            peer["device_id"],
            transport=payload.transport,
            client_host=request.client.host if request.client else None,
            state=payload.state,
        )
        conn.execute("DELETE FROM sync_pair_requests WHERE device_id = ?", (peer["device_id"],))
        peer_rows = [dict(row) for row in conn.execute(
            "SELECT * FROM sync_peers WHERE device_id <> ? ORDER BY paired_at DESC",
            (peer["device_id"],),
        ).fetchall()]
        presence = _presence_by_device(conn)
        conn.commit()
    finally:
        conn.close()
    return {
        "localDevice": _wire_device(ensure_local_device()),
        "serverTime": _utc_now(),
        "devices": [
            {**_wire_peer(row), "presence": presence.get(row["device_id"])}
            for row in peer_rows
        ],
    }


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


def _resolve_sync_media_path(asset_sync_id: str) -> tuple:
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
            "SELECT file_path, file_name, file_type FROM media_assets WHERE id = ?",
            (mapping["local_id"],),
        ).fetchone()
        if row is None or not row["file_path"] or not os.path.isfile(row["file_path"]):
            raise HTTPException(status_code=404, detail="Media file is not available on this device")
        try:
            file_type = row["file_type"]
        except (IndexError, KeyError):
            file_type = ""
        return row["file_path"], row["file_name"] or os.path.basename(row["file_path"]), file_type or ""
    finally:
        conn.close()


def _sync_import_dir(peer_device_id: str) -> str:
    root = os.environ.get("MY_SPACE_SYNC_IMPORT_DIR") or os.path.join(
        os.path.dirname(os.path.abspath(DB_NAME)), "sync_imports"
    )
    safe_peer = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in peer_device_id)[:80] or "peer"
    target = os.path.join(root, safe_peer)
    os.makedirs(target, exist_ok=True)
    return target


def _safe_sync_file_name(value: str, fallback: str) -> str:
    base = os.path.basename(str(value or "").strip())
    safe = "".join("_" if ch in '<>:"/\\|?*' or ord(ch) < 32 else ch for ch in base).strip(" .")
    return (safe or fallback)[:180]


@router.put("/media/{asset_sync_id}/file")
async def upload_media_file(asset_sync_id: str, request: Request):
    peer = _require_peer(request)
    conn = get_db_connection()
    try:
        remote = conn.execute(
            """
            SELECT origin_device_id, payload_json, deleted_at
            FROM sync_remote_entities
            WHERE entity_type = 'media_asset' AND entity_sync_id = ?
            """,
            (asset_sync_id,),
        ).fetchone()
        if remote is None or remote["deleted_at"] is not None:
            raise HTTPException(status_code=404, detail="Media item is unknown or deleted")
        if remote["origin_device_id"] != peer["device_id"]:
            raise HTTPException(status_code=403, detail="Peer does not own this media item")
        payload = json.loads(remote["payload_json"] or "{}") if remote is not None else {}
    finally:
        conn.close()

    display_name = str(payload.get("displayName") or f"{asset_sync_id}.bin")
    file_name = _safe_sync_file_name(display_name, f"{asset_sync_id}.bin")
    target_dir = _sync_import_dir(peer["device_id"])
    target_path = os.path.join(target_dir, f"{asset_sync_id}-{file_name}")
    temp_path = target_path + ".part"
    expected_size = request.headers.get("X-MySpace-File-Size")
    expected_bytes = None
    if expected_size:
        try:
            expected_bytes = int(expected_size)
            if expected_bytes < 0:
                raise ValueError()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid file size header") from exc

    bytes_written = 0
    try:
        with open(temp_path, "wb") as handle:
            async for chunk in request.stream():
                if not chunk:
                    continue
                handle.write(chunk)
                bytes_written += len(chunk)
        if expected_bytes is not None and bytes_written != expected_bytes:
            raise HTTPException(status_code=400, detail="Uploaded file size does not match the declared size")
        os.replace(temp_path, target_path)
    except Exception:
        try:
            os.remove(temp_path)
        except OSError:
            pass
        raise

    kind = str(payload.get("kind") or "other").strip().lower()
    if kind not in {"image", "video", "gif", "other"}:
        kind = "other"
    conn = get_db_connection()
    try:
        mapping = conn.execute(
            "SELECT local_id FROM sync_entity_ids WHERE entity_type = 'media_asset' AND sync_id = ?",
            (asset_sync_id,),
        ).fetchone()
        if mapping is None:
            cursor = conn.execute(
                "INSERT INTO media_assets(file_path, file_type, file_name, source_domain) VALUES (?, ?, ?, ?)",
                (target_path, kind, file_name, f"sync:{peer['device_id']}"),
            )
            local_id = str(cursor.lastrowid)
            _bind_sync_id(conn, "media_asset", local_id, asset_sync_id)
        else:
            local_id = str(mapping["local_id"])
            row = conn.execute("SELECT id FROM media_assets WHERE id = ?", (local_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=409, detail="Media sync identity points to a missing local row")
            conn.execute(
                "UPDATE media_assets SET file_path = ?, file_type = ?, file_name = ? WHERE id = ?",
                (target_path, kind, file_name, local_id),
            )
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(media_assets)").fetchall()}
        if "size" in columns:
            conn.execute("UPDATE media_assets SET size = ? WHERE id = ?", (bytes_written, local_id))
        if "source_available" in columns:
            if mapping is None:
                conn.execute(
                    "UPDATE media_assets SET source_available = 1 WHERE id = ?",
                    (local_id,),
                )
            elif {"thumbnail_version", "preview_version"}.issubset(columns):
                conn.execute(
                    "UPDATE media_assets SET source_available = 1, thumbnail_version = NULL, preview_version = NULL WHERE id = ?",
                    (local_id,),
                )
            else:
                conn.execute(
                    "UPDATE media_assets SET source_available = 1 WHERE id = ?",
                    (local_id,),
                )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {
        "assetId": asset_sync_id,
        "localId": local_id,
        "fileName": file_name,
        "bytes": bytes_written,
    }


@router.api_route("/media/{asset_sync_id}/file", methods=["GET", "HEAD"])
def download_media_file(asset_sync_id: str, request: Request):
    _require_peer(request)
    file_path, file_name, _file_type = _resolve_sync_media_path(asset_sync_id)
    return FileResponse(file_path, filename=file_name)


def _thumbnail_cache_dir() -> str:
    cache_dir = os.environ.get("MY_SPACE_THUMB_CACHE") or os.path.join(
        os.path.dirname(os.path.abspath(DB_NAME)), "sync_thumbnails"
    )
    os.makedirs(cache_dir, exist_ok=True)
    return cache_dir


def _write_image_thumbnail(source_path: str, dest_path: str, size: int) -> None:
    from PIL import Image

    with Image.open(source_path) as image:
        image.thumbnail((size, size))
        if image.mode in ("RGBA", "LA", "PA"):
            background = Image.new("RGB", image.size, (0, 0, 0))
            background.paste(image, mask=image.split()[-1])
            image = background
        elif image.mode != "RGB":
            image = image.convert("RGB")
        image.save(dest_path, "JPEG", quality=82)


def _write_video_thumbnail(source_path: str, dest_path: str, size: int) -> None:
    import cv2
    from PIL import Image

    capture = cv2.VideoCapture(source_path)
    try:
        frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if frame_count > 1:
            capture.set(cv2.CAP_PROP_POS_FRAMES, min(frame_count // 10, frame_count - 1))
        ok, frame = capture.read()
        if not ok or frame is None:
            raise ValueError("No video frame available")
        image = Image.fromarray(frame[:, :, ::-1])
        image.thumbnail((size, size))
        image.save(dest_path, "JPEG", quality=82)
    finally:
        capture.release()


@router.get("/media/{asset_sync_id}/thumbnail")
def media_thumbnail(asset_sync_id: str, request: Request, size: int = 320):
    _require_peer(request)
    bounded = min(max(int(size), 64), 640)
    file_path, file_name, file_type = _resolve_sync_media_path(asset_sync_id)
    kind = _normalize_media_kind(file_type, file_name)
    if kind not in ("image", "video", "gif"):
        raise HTTPException(status_code=404, detail="Thumbnails are not available for this file")
    try:
        stat = os.stat(file_path)
    except OSError:
        raise HTTPException(status_code=404, detail="Media file is not available on this device")
    safe_id = "".join(c if c.isalnum() else "_" for c in asset_sync_id)[:48]
    fingerprint = hashlib.sha1(f"{stat.st_mtime_ns}:{stat.st_size}:{bounded}".encode()).hexdigest()[:16]
    cached = os.path.join(_thumbnail_cache_dir(), f"{safe_id}_{fingerprint}.jpg")
    if not os.path.isfile(cached):
        tmp_path = f"{cached}.tmp"
        try:
            if kind == "video":
                _write_video_thumbnail(file_path, tmp_path, bounded)
            else:
                _write_image_thumbnail(file_path, tmp_path, bounded)
            os.replace(tmp_path, cached)
        except HTTPException:
            raise
        except Exception:
            try:
                os.remove(tmp_path)
            except OSError:
                pass
            raise HTTPException(status_code=404, detail="Thumbnail could not be generated")
        for stale in os.listdir(_thumbnail_cache_dir()):
            if stale.startswith(f"{safe_id}_") and stale != os.path.basename(cached) and stale.endswith(".jpg"):
                try:
                    os.remove(os.path.join(_thumbnail_cache_dir(), stale))
                except OSError:
                    pass
    return FileResponse(cached, media_type="image/jpeg")


@router.get("/changes")
def pull_changes(request: Request, sinceSequence: int = 0, limit: int = 200):
    _require_peer(request)
    bounded_limit = min(max(int(limit), 1), 1000)
    conn = get_db_connection()
    try:
        reconcile_desktop_metadata_changes(conn)
        conn.commit()
        rows = conn.execute(
            """
            SELECT sequence, change_id, origin_device_id, entity_type, entity_sync_id,
                   operation, payload_json, base_revision, created_at, apply_status,
                   result_revision, apply_error
            FROM sync_change_log
            WHERE sequence > ?
            ORDER BY sequence ASC
            LIMIT ?
            """,
            (int(sinceSequence), bounded_limit + 1),
        ).fetchall()
        has_more = len(rows) > bounded_limit
        rows = rows[:bounded_limit]
        changes = []
        for row in rows:
            if row["apply_status"] != "applied":
                continue
            changes.append(
                {
                    "sequence": row["sequence"],
                    "changeId": row["change_id"],
                    "originDeviceId": row["origin_device_id"],
                    "entityType": row["entity_type"],
                    "entityId": row["entity_sync_id"],
                    "operation": row["operation"],
                    "payload": json.loads(row["payload_json"] or "{}"),
                    "baseRevision": row["base_revision"],
                    "revision": row["result_revision"],
                    "createdAt": row["created_at"],
                    "applyStatus": row["apply_status"],
                }
            )
        return {
            "changes": changes,
            # Advance across rejected/conflicting rows too; otherwise a peer can
            # get stuck forever behind a change it is intentionally not allowed
            # to apply.
            "latestSequence": int(rows[-1]["sequence"]) if rows else int(sinceSequence),
            "hasMore": has_more,
        }
    finally:
        conn.close()


@router.post("/changes")
def push_changes(payload: PushChangesRequest, request: Request):
    peer = _require_peer(request)
    conn = get_db_connection()
    accepted = 0
    results = []
    try:
        # Capture any desktop edits first so an Android write based on an older
        # revision conflicts instead of silently overwriting a newer PC edit.
        reconcile_desktop_metadata_changes(conn)
        for change in payload.changes:
            existing_change = conn.execute(
                """
                SELECT change_id, origin_device_id, entity_type, entity_sync_id,
                       operation, payload_json, base_revision, apply_status,
                       result_revision, apply_error
                FROM sync_change_log
                WHERE change_id = ?
                """,
                (change.changeId,),
            ).fetchone()
            if existing_change is not None:
                try:
                    stored_payload = json.loads(existing_change["payload_json"] or "{}")
                except (TypeError, json.JSONDecodeError):
                    stored_payload = {}
                same_envelope = (
                    existing_change["origin_device_id"] == peer["device_id"]
                    and existing_change["entity_type"] == change.entityType
                    and existing_change["entity_sync_id"] == change.entityId
                    and existing_change["operation"] == change.operation
                    and stored_payload == change.payload
                    and existing_change["base_revision"] == change.baseRevision
                )
                if not same_envelope:
                    results.append(
                        {
                            "changeId": change.changeId,
                            "entityType": change.entityType,
                            "entityId": change.entityId,
                            "status": "rejected",
                            "revision": _current_remote_revision(
                                conn, change.entityType, change.entityId
                            ),
                            "reason": "changeId is already bound to a different sync change",
                            "duplicate": True,
                        }
                    )
                    continue
                results.append(
                    {
                        "changeId": change.changeId,
                        "entityType": existing_change["entity_type"],
                        "entityId": existing_change["entity_sync_id"],
                        "status": existing_change["apply_status"],
                        "revision": existing_change["result_revision"],
                        "reason": existing_change["apply_error"],
                        "duplicate": True,
                    }
                )
                continue

            cursor = conn.execute(
                """
                INSERT INTO sync_change_log (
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
            if not cursor.rowcount:
                continue
            accepted += 1

            result = None
            conn.execute("SAVEPOINT apply_incoming_change")
            try:
                result = _apply_incoming_change(conn, change, peer)
                conn.execute("RELEASE SAVEPOINT apply_incoming_change")
            except SyncConflictError as error:
                conn.execute("ROLLBACK TO SAVEPOINT apply_incoming_change")
                conn.execute("RELEASE SAVEPOINT apply_incoming_change")
                result = {
                    "status": "conflict",
                    "revision": _current_remote_revision(conn, change.entityType, change.entityId),
                    "reason": str(error),
                }
            except (SyncApplyError, TypeError, ValueError) as error:
                conn.execute("ROLLBACK TO SAVEPOINT apply_incoming_change")
                conn.execute("RELEASE SAVEPOINT apply_incoming_change")
                result = {
                    "status": "rejected",
                    "revision": _current_remote_revision(conn, change.entityType, change.entityId),
                    "reason": str(error),
                }

            conn.execute(
                """
                UPDATE sync_change_log
                SET apply_status = ?, result_revision = ?, apply_error = ?
                WHERE change_id = ?
                """,
                (
                    result["status"],
                    result.get("revision"),
                    result.get("reason"),
                    change.changeId,
                ),
            )
            results.append(
                {
                    "changeId": change.changeId,
                    "entityType": change.entityType,
                    "entityId": change.entityId,
                    "status": result["status"],
                    "revision": result.get("revision"),
                    "reason": result.get("reason"),
                    "duplicate": False,
                }
            )
        conn.commit()
        latest = conn.execute("SELECT COALESCE(MAX(sequence), 0) AS latest FROM sync_change_log").fetchone()["latest"]
        return {"accepted": accepted, "latestSequence": int(latest), "results": results}
    finally:
        conn.close()
