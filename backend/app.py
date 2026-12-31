from fastapi import FastAPI, BackgroundTasks, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse, RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import uvicorn
import signal
import sys
import os
import json
import shutil
import subprocess
import urllib.parse
import urllib.request
import zipfile
import io
import hashlib
import math
import mimetypes
import tempfile
import re
import socket
import tkinter as tk
from tkinter import filedialog
import sqlite3
from database import (
    delete_media_asset_record,
    ensure_media_source_membership_table,
    init_db,
    get_db_connection,
    remove_media_asset_sidecars,
    replace_media_taxonomy_tags,
)
from image_delivery import deliver_image, DEFAULT_CACHE_DIR
from video_delivery import deliver_video, DEFAULT_VIDEO_CACHE_DIR
from scanner import (
    run_global_scan, run_source_scan, run_generate_image_thumbnails, run_generate_video_previews,
    run_clean_ghosts, _path_is_within,
    _get_file_metadata, _parse_resolution, generate_image_thumbnail,
    thumbnail_cache_path, preview_cache_path, remove_media_cache, cache_is_fresh,
    THUMBNAILS_DIR, PREVIEWS_DIR, FFMPEG_BIN, FFPROBE_BIN
)
from mod_engine import load_rules, process_mod_file
from tools_engine import TOOLS_DATA_DIR, save_perchance_session, get_sessions, get_session_details
from rule_engine import apply_rules, load_active_rules, RuleEngineError
from rule_definitions import RULE_SCHEMA
from media_catalog import (
    _UNSET as _DERIVATIVE_UNSET,
    backfill_missing_derivative_state,
    build_derivative_index,
    clear_all_derivative_versions,
    derivative_version,
    hydrate_rows_derivative_state,
    media_derivative_versions,
    media_select_sql,
    serialize_media_row,
    update_media_derivative_state,
)
from metadata_plugins import (
    COMMUNITY_SOURCES,
    MetadataPluginError,
    PluginManager,
    StashCommunityScraper,
    metadata_custom_fields,
)
from sync_api import (
    ensure_sync_schema,
    is_local_client_host,
    require_peer_request,
    router as sync_router,
)
from fastapi import File, UploadFile, Form, WebSocket, WebSocketDisconnect
import asyncio
from typing import List, Optional, Dict, Any
from datetime import datetime

# --- Task Queue & WebSocket Manager ---
class TaskConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        for connection in list(self.active_connections):
            try:
                await connection.send_json(message)
            except Exception:
                # A disconnect can race with an in-flight send and remove the
                # same socket first.  Logging must never be able to crash the
                # global task worker because of that race.
                if connection in self.active_connections:
                    self.active_connections.remove(connection)

task_manager = TaskConnectionManager()

import uuid

# Global Task State
global_tasks = {
    "queue": [],
    "active": 0,
    "max_concurrent": 1,
    "is_paused": False,
    "current_task": None,
    "kill_current": False,  # Set to True to interrupt the running task
    # Short user-initiated jobs (e.g. bulk delete) run in their own lane so they
    # never wait behind long scans/warmups in the main serial queue.
    "interactive_queue": [],
    "interactive_current": None,
}

async def ws_log(msg: str, progress: int = None, status: str = "running", task: dict = None):
    payload = {
        "timestamp": datetime.now().strftime("%H:%M:%S"),
        "message": msg,
        "status": status
    }
    if progress is not None:
        payload["progress"] = progress
    if task:
        payload["task"] = {
            "id": task.get("id"),
            "name": task.get("name"),
            "meta": dict(task.get("meta") or {}),
        }
    await task_manager.broadcast(payload)

# Global Worker Queue Loop
async def task_worker():
    while True:
        if not global_tasks["is_paused"] and global_tasks["active"] < global_tasks["max_concurrent"] and global_tasks["queue"]:
            task = global_tasks["queue"].pop(0)
            global_tasks["active"] += 1
            global_tasks["current_task"] = task
            action_name = task.get("name", "Unknown Task")
            await ws_log(f"--- Started Task: {action_name} ---", 0, "running")

            # Keep the actual asyncio runner for lifecycle/status tracking. User
            # cancellation is cooperative so thread-backed work cannot outlive
            # the serial queue slot.
            runner = asyncio.create_task(run_queued_task(task))
            task["_runner"] = runner
        await asyncio.sleep(1)

async def run_queued_task(task: dict):
    try:
        func = task["func"]
        args = task.get("args", [])
        kwargs = task.get("kwargs", {})
        if "log_callback" in func.__code__.co_varnames:
            kwargs["log_callback"] = ws_log
        if "cancel_requested" in func.__code__.co_varnames:
            kwargs.setdefault(
                "cancel_requested",
                lambda: bool(global_tasks.get("kill_current")),
            )

        await func(*args, **kwargs)
    except asyncio.CancelledError:
        await ws_log(f"Task Killed: {task.get('name', 'Unknown')}", None, "error")
    except Exception as e:
        await ws_log(f"Task Failed: {str(e)}", None, "error")
    finally:
        global_tasks["kill_current"] = False
        global_tasks["active"] -= 1
        global_tasks["current_task"] = None
        # Emit completion for every task, not only when the whole queue drains.
        # Consumers use task metadata for targeted cache/library invalidation.
        await ws_log(f"Task finished: {task.get('name', 'Unknown')}", 100, "task_complete", task=task)
        if global_tasks["active"] == 0 and not global_tasks["queue"]:
            await ws_log("All background tasks completed.", 100, "idle")


async def interactive_task_worker():
    while True:
        if global_tasks["interactive_current"] is None and global_tasks["interactive_queue"]:
            task = global_tasks["interactive_queue"].pop(0)
            global_tasks["interactive_current"] = task
            asyncio.create_task(run_interactive_task(task))
        await asyncio.sleep(0.2)


async def run_interactive_task(task: dict):
    async def lane_log(msg: str, progress: int = None, status: str = "running", task: dict = None):
        # "running" messages would overwrite the heavy task's progress in the
        # status bar, so this lane only reports terminal states.
        if status == "running":
            return
        await ws_log(msg, progress, status, task=task)

    try:
        func = task["func"]
        args = task.get("args", [])
        kwargs = task.get("kwargs", {})
        if "log_callback" in func.__code__.co_varnames:
            kwargs["log_callback"] = lane_log
        if "cancel_requested" in func.__code__.co_varnames:
            kwargs.setdefault("cancel_requested", lambda: bool(task.get("cancel")))

        await func(*args, **kwargs)
    except Exception as e:
        await ws_log(f"Task Failed: {str(e)}", None, "error")
    finally:
        global_tasks["interactive_current"] = None
        await ws_log(f"Task finished: {task.get('name', 'Unknown')}", 100, "task_complete", task=task)


# Initialize Database. Core schema/data migrations are owned by database.init_db;
# Sync keeps its own compatibility schema because Android peers share that contract.
init_db()
ensure_sync_schema()
backfill_missing_derivative_state()

app = FastAPI()
app.include_router(sync_router)
metadata_plugins = PluginManager(get_db_connection)

_FRONTEND_PORT = str(os.environ.get("MY_SPACE_FRONTEND_PORT", "18473"))


def _local_frontend_origins() -> set:
    hosts = {"localhost", "127.0.0.1", "[::1]"}
    try:
        hosts.add(socket.gethostname())
        for info in socket.getaddrinfo(socket.gethostname(), None, family=socket.AF_INET):
            address = info[4][0]
            if address and not address.startswith("169.254."):
                hosts.add(address)
    except OSError:
        pass
    origins = {f"http://{host}:{_FRONTEND_PORT}" for host in hosts}
    origins.update({f"https://{host}:{_FRONTEND_PORT}" for host in hosts})
    configured = str(os.environ.get("MY_SPACE_ALLOWED_ORIGINS", "")).strip()
    origins.update(item.strip().rstrip("/") for item in configured.split(",") if item.strip())
    return origins


_TRUSTED_FRONTEND_ORIGINS = _local_frontend_origins()

_DEFAULT_EXTENSION_IDS = {"pjpkadokglgchdjhhonpdmdpfdilocgi"}


def _trusted_extension_origins() -> set:
    extension_ids = set(_DEFAULT_EXTENSION_IDS)
    configured = str(os.environ.get("MY_SPACE_EXTENSION_IDS", "")).strip()
    extension_ids.update(
        item.strip().lower()
        for item in configured.split(",")
        if re.fullmatch(r"[a-p]{32}", item.strip().lower())
    )
    return {f"chrome-extension://{extension_id}" for extension_id in extension_ids}


_TRUSTED_EXTENSION_ORIGINS = _trusted_extension_origins()


def _is_trusted_browser_request(request) -> bool:
    origin = str(request.headers.get("origin") or "").rstrip("/")
    fetch_site = str(request.headers.get("sec-fetch-site") or "").lower()
    if fetch_site == "cross-site":
        return False
    if not origin:
        return True
    return origin in _TRUSTED_FRONTEND_ORIGINS or origin in _TRUSTED_EXTENSION_ORIGINS


def _require_local_desktop_request(request: Request) -> None:
    """Restrict host-control actions to the desktop machine itself.

    Paired LAN clients intentionally get broad access to the data API, but they
    must not be able to make the PC open arbitrary paths, launch executables, or
    display native dialogs.
    """
    client_host = request.client.host if request.client else ""
    if not is_local_client_host(client_host):
        raise HTTPException(status_code=403, detail="This action is only available on this PC")


def _remote_serve_path_is_allowed(filepath: str) -> bool:
    """Return whether a paired LAN client may read a generic served path.

    Desktop loopback keeps backwards-compatible arbitrary-path serving for old
    Home configs.  Remote clients are limited to catalog media and app-managed
    background/tool data so `/api/serve` cannot become a general PC file reader.
    """
    absolute_path = os.path.abspath(os.path.expanduser(str(filepath or "")))

    managed_roots = [
        os.path.abspath(HOME_BACKGROUND_DIR),
        os.path.abspath(TOOLS_DATA_DIR),
    ]
    if any(_path_is_within(absolute_path, root) for root in managed_roots):
        return True

    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT 1 FROM media_assets WHERE file_path IN (?, ?) LIMIT 1",
            (str(filepath), absolute_path),
        ).fetchone()
        return row is not None
    finally:
        conn.close()


_LOCAL_ONLY_HTTP_PATHS = {
    # These routes make the desktop fetch arbitrary user-supplied URLs. Keeping
    # them loopback-only prevents a paired LAN client from turning the PC into an
    # SSRF proxy for localhost/private-network services.
    "/api/home/background/import-url",
    "/api/import_asset_url",
}


@app.middleware("http")
async def require_authenticated_lan_access(request: Request, call_next):
    """Keep local desktop/extension access frictionless while protecting LAN APIs.

    Sync routes keep their own peer/local checks. Remote browser clients pair once
    using the existing trusted-device flow and then authenticate through the
    HttpOnly peer cookies issued by /api/sync/pair.
    """
    client_host = request.client.host if request.client else ""
    path = request.url.path
    if request.method == "OPTIONS":
        return await call_next(request)
    if is_local_client_host(client_host):
        if not _is_trusted_browser_request(request):
            return JSONResponse(status_code=403, content={"detail": "Untrusted browser origin"})
        return await call_next(request)
    if path in _LOCAL_ONLY_HTTP_PATHS:
        return JSONResponse(
            status_code=403,
            content={"detail": "This network-fetch action is only available on this PC"},
        )
    if path in {"/", "/api/status", "/api/lan-access/status"} or path.startswith("/api/sync/"):
        return await call_next(request)

    try:
        require_peer_request(request, touch=False)
    except HTTPException as error:
        return JSONResponse(
            status_code=error.status_code,
            content={"detail": error.detail, "code": "LAN_AUTH_REQUIRED"},
        )
    return await call_next(request)

FONT_MEDIA_TYPES = {
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}
FONTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "_fonts"))


def _font_id(source_key: str) -> str:
    return hashlib.sha1(source_key.encode("utf-8")).hexdigest()[:20]


def _discover_fonts():
    fonts = []
    if not os.path.isdir(FONTS_DIR):
        return fonts

    for root, _, files in os.walk(FONTS_DIR):
        for filename in sorted(files, key=str.lower):
            path = os.path.join(root, filename)
            rel_path = os.path.relpath(path, FONTS_DIR).replace(os.sep, "/")
            ext = os.path.splitext(filename)[1].lower()

            if ext in FONT_MEDIA_TYPES:
                source_key = f"file:{rel_path}"
                fonts.append({
                    "id": _font_id(source_key),
                    "name": os.path.splitext(filename)[0],
                    "source": rel_path,
                    "media_type": FONT_MEDIA_TYPES[ext],
                    "kind": "file",
                    "path": path,
                })
                continue

            if ext != ".zip":
                continue

            try:
                with zipfile.ZipFile(path) as archive:
                    for entry in sorted(archive.namelist(), key=str.lower):
                        entry_ext = os.path.splitext(entry)[1].lower()
                        if entry.endswith("/") or entry_ext not in FONT_MEDIA_TYPES:
                            continue
                        source_key = f"zip:{rel_path}:{entry}"
                        fonts.append({
                            "id": _font_id(source_key),
                            "name": os.path.splitext(os.path.basename(entry))[0],
                            "source": f"{rel_path} › {entry}",
                            "media_type": FONT_MEDIA_TYPES[entry_ext],
                            "kind": "zip",
                            "zip_path": path,
                            "entry": entry,
                        })
            except (OSError, zipfile.BadZipFile):
                continue

    fonts.sort(key=lambda font: (font["name"].lower(), font["source"].lower()))
    return fonts


# --- Task Control Endpoints ---
def _public_task(task):
    if not task:
        return None
    public = {"id": task["id"], "name": task["name"]}
    if isinstance(task.get("meta"), dict):
        public["meta"] = task["meta"]
    return public


def _enqueue_task(task: dict, dedupe_key: Optional[str] = None) -> bool:
    """Append task unless an identical one is already queued or running. Returns True if queued."""
    if dedupe_key:
        task.setdefault("meta", {})["dedupe_key"] = dedupe_key
        current = global_tasks.get("current_task") or {}
        if (current.get("meta") or {}).get("dedupe_key") == dedupe_key:
            return False
        if any((t.get("meta") or {}).get("dedupe_key") == dedupe_key for t in global_tasks["queue"]):
            return False
    global_tasks["queue"].append(task)
    return True


@app.get("/api/tasks")
def get_task_queue():
    return {
        "is_paused": global_tasks["is_paused"],
        "max_concurrent": global_tasks["max_concurrent"],
        "active": global_tasks["active"],
        "current_task": _public_task(global_tasks["current_task"]),
        "queue": [_public_task(t) for t in global_tasks["queue"]],
        "interactive": {
            "current": _public_task(global_tasks["interactive_current"]),
            "queue": [_public_task(t) for t in global_tasks["interactive_queue"]],
        },
    }

@app.post("/api/tasks/concurrency")
async def update_concurrency(request: Request):
    data = await request.json()
    new_limit = data.get("max_concurrent", 1)
    if new_limit != 1:
        raise HTTPException(
            status_code=400,
            detail="The current task-state model is serial. Multi-task concurrency is disabled until active tasks have independent cancellation/progress state.",
        )
    global_tasks["max_concurrent"] = 1
    return {"status": "success", "max_concurrent": global_tasks["max_concurrent"]}

@app.post("/api/tasks/pause")
def pause_tasks():
    global_tasks["is_paused"] = True
    return {"message": "Tasks paused"}

@app.post("/api/tasks/resume")
def resume_tasks():
    global_tasks["is_paused"] = False
    return {"message": "Tasks resumed"}

@app.post("/api/tasks/cancel_all")
async def cancel_all_tasks():
    global_tasks["queue"].clear()
    return {"message": "All pending tasks cancelled"}

@app.post("/api/tasks/kill_current")
async def kill_current_task():
    """Request cooperative cancellation without releasing the serial slot early.

    Several tasks delegate work to threads/process wrappers. Cancelling only the
    outer coroutine does not stop that underlying work, so doing so would let the
    next queued task start concurrently while `max_concurrent` still claims to be
    one. Keep the runner alive until the operation reaches a safe checkpoint or
    finishes naturally.
    """
    if not global_tasks["current_task"]:
        return {"message": "No task running"}
    global_tasks["kill_current"] = True
    current_task = global_tasks["current_task"]
    await ws_log(f"[KILL] Cancellation requested: {current_task['name']}", None, "warning")
    return {"message": "Cancellation requested; waiting for a safe checkpoint"}

@app.delete("/api/tasks/{task_id}")
async def cancel_task(task_id: str):
    original_len = len(global_tasks["queue"])
    global_tasks["queue"] = [t for t in global_tasks["queue"] if t["id"] != task_id]
    if len(global_tasks["queue"]) < original_len:
        return {"message": f"Task {task_id} removed from queue"}
    return {"message": "Task not found in pending queue", "status": "not_found"}

# --- VIDEO EATER ROUTES ---

class SegmentData(BaseModel):
    start: str
    end: str
    tag: Optional[str] = None

class VideoEaterPayload(BaseModel):
    url: str
    global_tag: Optional[str] = "NoTag"
    segments: List[SegmentData]

from video_eater import download_segment_task, get_seconds, parse_smart_time

@app.post("/api/tools/video_eater/eat")
async def video_eater_eat(payload: VideoEaterPayload):
    for seg in payload.segments:
        start_hms = parse_smart_time(seg.start)
        end_hms = parse_smart_time(seg.end)
        if not start_hms or not end_hms:
            raise HTTPException(status_code=400, detail=f"Invalid segment time: {seg.start} - {seg.end}")
        if get_seconds(end_hms) <= get_seconds(start_hms):
            raise HTTPException(status_code=400, detail=f"Segment end must be later than start: {seg.start} - {seg.end}")
        tags_to_use = []
        for raw_tag in (payload.global_tag, seg.tag):
            tag = (raw_tag or "").strip()
            if tag and tag not in tags_to_use:
                tags_to_use.append(tag)
        global_tasks["queue"].append({
            "id": str(uuid.uuid4()),
            "name": f"Video Eater: Extract {start_hms} - {end_hms}",
            "func": download_segment_task,
            "args": [payload.url, start_hms, end_hms, tags_to_use],
            "meta": {
                "kind": "video_eater",
                "url": payload.url,
                "start": start_hms,
                "end": end_hms,
                "affects_media": True,
            },
        })
    return {"status": "enqueued", "messages": f"{len(payload.segments)} segments queued."}

@app.get("/api/tools/video_eater/history")
def get_video_eater_history():
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT * FROM download_history ORDER BY created_at DESC LIMIT 200")
    rows = [dict(r) for r in c.fetchall()]
    conn.close()
    return JSONResponse(content=rows)

@app.delete("/api/tools/video_eater/history")
def clear_video_eater_history():
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("DELETE FROM download_history")
    conn.commit()
    conn.close()
    return {"status": "success", "message": "History cleared"}

@app.on_event("startup")
async def startup_event():
    asyncio.create_task(task_worker())
    asyncio.create_task(interactive_task_worker())

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(_TRUSTED_FRONTEND_ORIGINS | _TRUSTED_EXTENSION_ORIGINS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["ETag"],
)

@app.get("/")
def read_root():
    return {"message": "My Space Backend is Running", "docs": "/docs"}


@app.get("/api/lan-access/status")
def lan_access_status(request: Request):
    client_host = request.client.host if request.client else ""
    if is_local_client_host(client_host):
        return {"authRequired": False, "authenticated": True, "peer": None}
    try:
        peer = require_peer_request(request, touch=True)
    except HTTPException:
        return {"authRequired": True, "authenticated": False, "peer": None}
    return {
        "authRequired": True,
        "authenticated": True,
        "peer": {
            "deviceId": peer["device_id"],
            "name": peer["name"],
            "deviceType": peer["device_type"],
        },
    }


@app.get("/api/fonts")
def list_fonts():
    fonts = _discover_fonts()
    return {
        "fonts": [
            {"id": font["id"], "name": font["name"], "source": font["source"], "kind": font["kind"]}
            for font in fonts
        ]
    }


@app.get("/api/fonts/{font_id}")
def serve_font(font_id: str):
    font = next((item for item in _discover_fonts() if item["id"] == font_id), None)
    if not font:
        raise HTTPException(status_code=404, detail="Font not found")

    headers = {"Cache-Control": "public, max-age=3600"}
    if font["kind"] == "file":
        return FileResponse(font["path"], media_type=font["media_type"], headers=headers)

    try:
        with zipfile.ZipFile(font["zip_path"]) as archive:
            payload = archive.read(font["entry"])
    except (OSError, KeyError, zipfile.BadZipFile) as error:
        raise HTTPException(status_code=404, detail="Font source is unavailable") from error

    return StreamingResponse(io.BytesIO(payload), media_type=font["media_type"], headers=headers)


@app.websocket("/api/ws/tasks")
async def websocket_task_endpoint(websocket: WebSocket):
    client_host = websocket.client.host if websocket.client else ""
    if is_local_client_host(client_host):
        if not _is_trusted_browser_request(websocket):
            await websocket.close(code=4403, reason="Untrusted browser origin")
            return
    else:
        try:
            require_peer_request(websocket, touch=False)
        except HTTPException:
            await websocket.close(code=4401, reason="LAN authentication required")
            return
    await task_manager.connect(websocket)
    try:
        # Send initial state
        await websocket.send_json({
            "message": "Connected to Action Pipeline.",
            "status": "idle" if not global_tasks["active"] else "running",
            "progress": 0
        })
        while True:
            data = await websocket.receive_text()
            # Can handle incoming client commands if needed
    except WebSocketDisconnect:
        task_manager.disconnect(websocket)

@app.get("/api/browse_folder")
def api_browse_folder(request: Request):
    _require_local_desktop_request(request)
    root = None
    try:
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        folder_path = filedialog.askdirectory()
        return {"path": folder_path}
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Folder picker is unavailable: {error}")
    finally:
        if root is not None:
            root.destroy()

class InstallModRequest(BaseModel):
    file_path: str
    game: str

class RenameRequest(BaseModel):
    new_name: str

class MoveFolderRequest(BaseModel):
    new_folder_path: str

class AlbumRequest(BaseModel):
    album_name: str

class StudioRequest(BaseModel):
    studio_name: str

class TagsRequest(BaseModel):
    tags: List[str]

class FavoriteStateRequest(BaseModel):
    is_favorite: bool

class HiddenStateRequest(BaseModel):
    is_hidden: bool

class BulkFavoriteStateRequest(FavoriteStateRequest):
    ids: List[int]

class BulkHiddenStateRequest(HiddenStateRequest):
    ids: List[int]

class BulkDeleteRequest(BaseModel):
    ids: List[int]

class BulkMetadataRequest(BaseModel):
    ids: List[int]
    album_name: Optional[str] = None
    studio_name: Optional[str] = None
    rating: Optional[int] = Field(default=None, ge=0, le=5)
    is_favorite: Optional[bool] = None
    is_hidden: Optional[bool] = None
    tags_add: List[str] = Field(default_factory=list)
    tags_remove: List[str] = Field(default_factory=list)
    custom_fields: Dict[str, Any] = Field(default_factory=dict)
    custom_fields_remove: List[str] = Field(default_factory=list)

class PathRequest(BaseModel):
    file_path: str

class RuleCreate(BaseModel):
    name: str
    scope: str = "Global"
    conditions: List[Dict[str, Any]]
    actions: List[Dict[str, Any]]
    active: bool = True

class ExecuteRulesRequest(BaseModel):
    scope: str


def _validate_rule_definition(rule: RuleCreate) -> str:
    """Validate a rule against the executable schema before persisting it."""
    scope = rule.scope.strip()
    valid_scopes = {entry["value"] for entry in RULE_SCHEMA.get("scopes", [])}
    if scope not in valid_scopes:
        raise HTTPException(status_code=400, detail="Unsupported rule scope")

    field_defs = {
        entry["value"]: entry for entry in RULE_SCHEMA["conditions"]["fields"]
    }
    operator_defs = {
        entry["value"] for entry in RULE_SCHEMA["conditions"]["operators"]
    }
    for condition in rule.conditions:
        field = condition.get("field")
        operator = condition.get("operator")
        field_def = field_defs.get(field)
        if not field_def or scope not in field_def.get("scopes", [scope]):
            raise HTTPException(
                status_code=400,
                detail=f"Condition field '{field}' is not available for {scope} rules",
            )
        allowed_operators = set(field_def.get("operators") or operator_defs)
        if operator not in allowed_operators:
            raise HTTPException(
                status_code=400,
                detail=f"Operator '{operator}' is not valid for condition field '{field}'",
            )

    category_defs = {
        entry["value"]: entry for entry in RULE_SCHEMA["actions"]["categories"]
    }
    for action in rule.actions:
        category = action.get("category")
        target = action.get("target")
        operation = action.get("operation")
        category_def = category_defs.get(category)
        if not category_def:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported action category '{category}'",
            )
        target_def = next(
            (entry for entry in category_def["targets"] if entry["value"] == target),
            None,
        )
        if not target_def or scope not in target_def.get("scopes", [scope]):
            raise HTTPException(
                status_code=400,
                detail=f"Action target '{target}' is not available for {scope} rules",
            )
        if operation not in target_def.get("operations", []):
            raise HTTPException(
                status_code=400,
                detail=f"Operation '{operation}' is not valid for action target '{target}'",
            )
        parameter = str(action.get("parameter") or "")
        if category == "ORGANIZE" and target == "file" and operation in {"Rename", "Move", "Copy"}:
            if not parameter.strip():
                raise HTTPException(
                    status_code=400,
                    detail=f"{operation} action requires a non-empty parameter",
                )
        if category == "EDIT" and target == "title" and operation == "Replace":
            old_value = parameter.split("|", 1)[0] if "|" in parameter else ""
            if not old_value:
                raise HTTPException(
                    status_code=400,
                    detail="Replace action parameter must use 'old|new' with a non-empty old value",
                )
        if category == "ORGANIZE" and target == "tag" and operation in {"Add", "Remove"} and not parameter.strip():
            raise HTTPException(
                status_code=400,
                detail=f"{operation} tag action requires a tag name",
            )

    return scope


def install_mod_wrapper(file_path: str, game: str):
    """Wrapper to run installation then apply rules."""
    try:
        # 1. Process/Install Mod
        installation = process_mod_file(file_path, game, return_details=True)
        if not isinstance(installation, dict) or not installation.get("installed"):
            return installation

        # 2. Apply rules to the installed payload, not to the source archive.
        installed_path = installation["install_path"]
        item = {
            "mod_id": installation["mod_id"],
            "filename": installation["mod_name"],
            "extension": os.path.splitext(installed_path)[1],
            "file_path": installed_path,
            "domain": "ModManager",
        }
        result = apply_rules(item, scope="Mods")

        final_path = result.get("file_path") or installed_path
        if final_path != installed_path:
            conn = get_db_connection()
            try:
                conn.execute(
                    "UPDATE installed_mods SET install_path = ? WHERE id = ?",
                    (final_path, installation["mod_id"]),
                )
                conn.commit()
            except Exception:
                conn.rollback()
                if os.path.exists(final_path) and not os.path.exists(installed_path):
                    try:
                        shutil.move(final_path, installed_path)
                    except OSError as restore_error:
                        raise RuntimeError(
                            f"Rule moved the mod but the catalog update failed and the original path could not be restored: {restore_error}"
                        )
                raise
            finally:
                conn.close()

        print(f"Rules applied for installed mod: {final_path}")
        return {**installation, "install_path": final_path}

    except Exception as e:
        print(f"Error in install_mod_wrapper: {e}")
        raise


def _validate_mod_game(game: str) -> str:
    game_name = (game or "").strip()
    games = load_rules().get("games", {})
    if not game_name or game_name not in games:
        raise HTTPException(status_code=400, detail=f"Game '{game_name}' is not configured")
    return game_name


def _validate_mod_source(file_path: str) -> str:
    source_path = os.path.abspath(os.path.expanduser((file_path or "").strip()))
    if not source_path or not os.path.isfile(source_path):
        raise HTTPException(status_code=400, detail="Mod archive was not found on the server")
    return source_path


async def run_mod_install_task(
    file_path: str,
    game: str,
    cleanup_dir: Optional[str] = None,
    log_callback=None,
):
    """Run the synchronous mod installer without blocking the shared worker loop."""
    try:
        if log_callback:
            await log_callback(f"Installing mod for {game}: {os.path.basename(file_path)}", 5, "running")
        result = await asyncio.to_thread(install_mod_wrapper, file_path, game)
        if not isinstance(result, dict) or not result.get("installed"):
            detail = result.get("message") if isinstance(result, dict) else None
            raise RuntimeError(detail or "Mod installation did not complete")
        if log_callback:
            await log_callback(result.get("message", "Mod installation completed"), 100, "success")
        return result
    finally:
        if cleanup_dir:
            shutil.rmtree(cleanup_dir, ignore_errors=True)


def _enqueue_mod_install(file_path: str, game: str, cleanup_dir: Optional[str] = None):
    game_name = _validate_mod_game(game)
    source_path = _validate_mod_source(file_path)
    task_id = str(uuid.uuid4())
    global_tasks["queue"].append({
        "id": task_id,
        "name": f"Install mod: {os.path.basename(source_path)}",
        "func": run_mod_install_task,
        "args": [source_path, game_name, cleanup_dir],
    })
    return {
        "status": "enqueued",
        "task_id": task_id,
        "message": f"Installation queued for {os.path.basename(source_path)} ({game_name})",
    }

@app.get("/api/rules/schema")
def get_rule_schema():
    return RULE_SCHEMA

@app.get("/api/rules")
def get_all_rules():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM automation_rules ORDER BY created_at DESC")
    rules = [dict(row) for row in cursor.fetchall()]
    conn.close()
    # Parse JSON fields
    for r in rules:
        r['conditions'] = json.loads(r['conditions']) if r['conditions'] else []
        r['actions'] = json.loads(r['actions']) if r['actions'] else []
    return rules

@app.post("/api/rules")
def create_rule(rule: RuleCreate):
    scope = _validate_rule_definition(rule)
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES (?, ?, ?, ?, ?)",
        (rule.name, scope, json.dumps(rule.conditions), json.dumps(rule.actions), rule.active)
    )
    conn.commit()
    conn.close()
    return {"message": "Rule created"}

@app.put("/api/rules/{rule_id}")
def update_rule(rule_id: int, rule: RuleCreate):
    scope = _validate_rule_definition(rule)
    conn = get_db_connection()
    # Check existence
    cursor = conn.execute("SELECT id FROM automation_rules WHERE id = ?", (rule_id,))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="Rule not found")

    conn.execute(
        "UPDATE automation_rules SET name=?, scope=?, conditions=?, actions=?, active=? WHERE id=?",
        (rule.name, scope, json.dumps(rule.conditions), json.dumps(rule.actions), rule.active, rule_id)
    )
    conn.commit()
    conn.close()
    return {"message": "Rule updated"}

@app.patch("/api/rules/{rule_id}/toggle")
def toggle_rule(rule_id: int):
    conn = get_db_connection()
    try:
        # Serialize the read-modify-write so two concurrent toggles cannot both
        # read the same old value and collapse into a single logical toggle.
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT active FROM automation_rules WHERE id = ?", (rule_id,)
        ).fetchone()
        if not row:
            conn.rollback()
            raise HTTPException(status_code=404, detail="Rule not found")

        new_status = not bool(row['active'])
        conn.execute(
            "UPDATE automation_rules SET active = ? WHERE id = ?",
            (new_status, rule_id),
        )
        conn.commit()
        return {"message": "Rule toggled", "active": new_status}
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.post("/api/rules/{rule_id}/duplicate")
def duplicate_rule(rule_id: int):
    conn = get_db_connection()
    cursor = conn.execute("SELECT * FROM automation_rules WHERE id = ?", (rule_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Rule not found")
    
    # Clone
    new_name = f"{row['name']} (Copy)"
    cursor.execute(
        "INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES (?, ?, ?, ?, ?)",
        (new_name, row['scope'], row['conditions'], row['actions'], 0) # Default to inactive on clone
    )
    conn.commit()
    conn.close()
    return {"message": "Rule duplicated"}

@app.delete("/api/rules/{rule_id}")
def delete_rule(rule_id: int):
    conn = get_db_connection()
    conn.execute("DELETE FROM automation_rules WHERE id = ?", (rule_id,))
    conn.commit()
    conn.close()
    return {"message": "Rule deleted"}

async def run_rules_retroactive_task(scope: str, log_callback=None):
    items_to_process = []
    conn = get_db_connection()
    try:
        if scope == "Global":
            rows = conn.execute(
                """
                SELECT m.id, m.file_path, m.file_name, m.size,
                       (SELECT json_group_array(t.name)
                        FROM media_tags mt
                        JOIN tags t ON t.id = mt.tag_id
                        WHERE mt.media_id = m.id AND t.is_active = 1) AS tag_list
                FROM media_assets m
                ORDER BY m.id
                """
            ).fetchall()
            for row in rows:
                fpath = row["file_path"]
                if not fpath or not os.path.exists(fpath):
                    continue
                try:
                    tags = json.loads(row["tag_list"] or "[]")
                except (TypeError, json.JSONDecodeError):
                    tags = []
                size_bytes = row["size"] or os.path.getsize(fpath)
                items_to_process.append({
                    "id": row["id"],
                    "filename": row["file_name"],
                    "file_path": fpath,
                    "extension": os.path.splitext(fpath)[1].lower(),
                    "size_mb": round(size_bytes / (1024 * 1024), 2),
                    "domain": "LocalLibrary",
                    "tags": tags,
                })
        elif scope == "Mods":
            rows = conn.execute("SELECT id, mod_name, install_path FROM installed_mods ORDER BY id").fetchall()
            for row in rows:
                fpath = row["install_path"]
                if not fpath or not os.path.exists(fpath):
                    continue
                items_to_process.append({
                    "mod_id": row["id"],
                    "filename": row["mod_name"],
                    "file_path": fpath,
                    "extension": os.path.splitext(fpath)[1].lower(),
                    "size_mb": round(os.path.getsize(fpath) / (1024 * 1024), 2),
                    "domain": "ModManager",
                })
        elif scope == "Knowledge":
            # Knowledge items do not have a persistent store yet. Running a
            # retroactive pass against media would silently execute the wrong scope.
            if log_callback:
                await log_callback("No persistent Knowledge store is available for retroactive execution.", 100, "warning")
            return {"processed": 0, "failed": 0}
        else:
            raise ValueError(f"Unsupported rule scope: {scope}")
    finally:
        conn.close()

    total = len(items_to_process)
    if log_callback:
        await log_callback(f"Applying {scope} rules to {total} items...", 0, "running")

    rules = await asyncio.to_thread(load_active_rules, scope)

    processed = 0
    failed = 0
    last_progress = -1
    max_failure_warnings = 20
    for index, item in enumerate(items_to_process, start=1):
        if global_tasks["kill_current"]:
            raise asyncio.CancelledError()

        original_path = item.get("file_path")
        original_tags = list(item.get("tags") or [])
        try:
            result = await asyncio.to_thread(apply_rules, dict(item), scope=scope, rules=rules)
            if scope == "Global":
                media_id = item["id"]
                final_path = result.get("file_path") or original_path
                final_name = result.get("filename") or os.path.basename(final_path)
                try:
                    final_tags = result.get("tags")
                    normalized_final_tags = None
                    if final_tags is not None and list(final_tags) != original_tags:
                        normalized_final_tags = _normalize_taxonomy_tag_names(final_tags)
                    conn = get_db_connection()
                    try:
                        conn.execute(
                            "UPDATE media_assets SET file_path = ?, file_name = ? WHERE id = ?",
                            (final_path, final_name, media_id),
                        )
                        if normalized_final_tags is not None:
                            replace_media_taxonomy_tags(conn, media_id, normalized_final_tags)
                        conn.commit()
                    except Exception:
                        conn.rollback()
                        raise
                    finally:
                        conn.close()
                except Exception:
                    if final_path != original_path and os.path.exists(final_path) and not os.path.exists(original_path):
                        try:
                            shutil.move(final_path, original_path)
                        except OSError as restore_error:
                            raise RuntimeError(
                                f"Rule changed the file path but the catalog update failed and restore also failed: {restore_error}"
                            )
                    raise
            elif scope == "Mods":
                final_path = result.get("file_path") or original_path
                if final_path != original_path:
                    conn = get_db_connection()
                    try:
                        conn.execute("UPDATE installed_mods SET install_path = ? WHERE id = ?", (final_path, item["mod_id"]))
                        conn.commit()
                    except Exception:
                        conn.rollback()
                        if final_path != original_path and os.path.exists(final_path) and not os.path.exists(original_path):
                            try:
                                shutil.move(final_path, original_path)
                            except OSError as restore_error:
                                raise RuntimeError(
                                    f"Rule changed the mod path but the catalog update failed and restore also failed: {restore_error}"
                                )
                        raise
                    finally:
                        conn.close()
            processed += 1
        except asyncio.CancelledError:
            raise
        except Exception as error:
            failed += 1
            if log_callback and failed <= max_failure_warnings:
                if isinstance(error, RuleEngineError):
                    context = error.as_dict()
                    rule_label = context.get("rule_name") or context.get("rule_id") or "unknown rule"
                    message = f"Rule execution failed [{context['code']}] {rule_label}: {context['message']}"
                else:
                    message = f"Rule execution failed for {item.get('filename')}: {error}"
                await log_callback(message, None, "warning")

        if log_callback:
            progress = int(index * 100 / max(1, total))
            if progress != last_progress or index == total:
                last_progress = progress
                await log_callback(
                    f"Rules: {index}/{total} items processed",
                    progress,
                    "running",
                )
        await asyncio.sleep(0)

    if log_callback and failed > max_failure_warnings:
        await log_callback(
            f"{failed - max_failure_warnings} more rule failures were not listed individually.",
            None,
            "warning",
        )
    if log_callback:
        await log_callback(
            f"Rule execution completed: {processed} processed, {failed} failed.",
            100,
            "warning" if failed else "success",
        )
    return {"processed": processed, "failed": failed}


@app.post("/api/rules/execute_all")
def execute_rules_retroactive(req: ExecuteRulesRequest):
    scope = req.scope.strip()
    if scope not in {"Global", "Mods", "Knowledge"}:
        raise HTTPException(status_code=400, detail="Unsupported rule scope")

    task_id = str(uuid.uuid4())
    queued = _enqueue_task({
        "id": task_id,
        "name": f"Run {scope} automation rules",
        "func": run_rules_retroactive_task,
        "args": [scope],
        "meta": {"affects_media": scope == "Global"},
    }, dedupe_key=f"rules:{scope}")
    response = {
        "status": "enqueued",
        "task_id": task_id,
        "message": f"{scope} rule execution queued",
    }
    if not queued:
        response["already_queued"] = True
    return response


@app.post("/api/knowledge/add")
def add_knowledge_item(item: Dict[str, Any], background_tasks: BackgroundTasks):
    """
    Endpoint to add a generic knowledge item and apply rules.
    Expected item: { "title": "...", "content": "...", ... }
    """
    # 1. Apply Rules BEFORE saving (as requested)
    # We treat 'item' as the transparent object
    apply_rules(item, scope="Knowledge")
    
    # 2. Save Logic (Mock for now, or insert into a generic table if we had one)
    # Since we don't have a 'knowledge' table explicitly defined in the task summary besides 'media_assets',
    # we'll assume this might store into a new place or just return the transformed item.
    # For PHASE 6 compliance: We just verify rules run.
    
    return {"message": "Knowledge processed", "item": item}

@app.get("/api/mods/config")
def get_mod_config():
    games = load_rules().get("games", {})
    return {"games": sorted(games.keys())}


@app.post("/api/mods/install")
def install_mod(request: InstallModRequest):
    return _enqueue_mod_install(request.file_path, request.game)


@app.post("/api/mods/install/upload")
async def install_mod_upload(game: str = Form(...), file: UploadFile = File(...)):
    game_name = _validate_mod_game(game)
    temp_dir = tempfile.mkdtemp(prefix="my-space-mod-")
    safe_name = os.path.basename(file.filename or "mod-upload.bin") or "mod-upload.bin"
    temp_path = os.path.join(temp_dir, safe_name)

    try:
        with open(temp_path, "wb") as output:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                output.write(chunk)
        return _enqueue_mod_install(temp_path, game_name, cleanup_dir=temp_dir)
    except Exception:
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise
    finally:
        await file.close()

@app.get("/api/mods/history")
def get_mod_history():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT * FROM installed_mods ORDER BY installed_at DESC LIMIT 20')
    rows = cursor.fetchall()
    conn.close()
    # Convert 'installed_at' timestamps if necessary, but returning compatible strings is fine usually
    return [dict(row) for row in rows]

# --- Tools / Perchance Endpoints ---

@app.post("/api/tools/perchance/save")
async def save_tool_data(metadata: str = Form(...), files: List[UploadFile] = File(...)):
    try:
        result = await asyncio.to_thread(save_perchance_session, metadata, files)
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        import traceback
        print(f"Tool Save Error: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        for upload in files:
            await upload.close()

@app.get("/api/tools/perchance")
def list_sessions():
    return get_sessions()

@app.get("/api/tools/perchance/{session_id}")
def get_session(session_id: int):
    session = get_session_details(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session

@app.delete("/api/tools/perchance/{session_id}")
def delete_session(session_id: int):
    from tools_engine import delete_perchance_session
    try:
        return delete_perchance_session(session_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/status")
def get_status():
    return {"status": "alive", "message": "Python Engine is Ready"}

def _setting_etag(value: Optional[str]) -> str:
    payload = value if value is not None else "\0__missing_setting__\0"
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f'"{digest}"'


@app.get("/api/settings/{key}")
def get_setting(key: str, response: Response):
    conn = get_db_connection()
    cursor = conn.execute("SELECT value FROM global_settings WHERE key = ?", (key,))
    row = cursor.fetchone()
    conn.close()
    value = row['value'] if row else None
    response.headers["ETag"] = _setting_etag(value)
    return {"value": value}

@app.put("/api/settings/{key}")
async def update_setting(key: str, req: Request):
    data = await req.json()
    value_str = data.get("value") if isinstance(data, dict) and "value" in data else json.dumps(data)
    value_str = str(value_str)
    conn = get_db_connection()
    try:
        if key == "home_config":
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT value FROM global_settings WHERE key = ?", (key,)).fetchone()
            current_value = row['value'] if row else None
            current_etag = _setting_etag(current_value)
            if_match = req.headers.get("if-match")

            if not if_match:
                conn.rollback()
                return JSONResponse(
                    status_code=428,
                    content={"detail": "Home settings require a fresh version. Reload Home before saving."},
                    headers={"ETag": current_etag},
                )

            if if_match.strip() != current_etag:
                conn.rollback()
                return JSONResponse(
                    status_code=412,
                    content={
                        "detail": "Home settings changed on another device. Reload Home before saving.",
                        "value": current_value,
                    },
                    headers={"ETag": current_etag},
                )

        conn.execute('''
            INSERT INTO global_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value
        ''', (key, value_str))
        conn.commit()
        return JSONResponse(
            content={"message": "Saved"},
            headers={"ETag": _setting_etag(value_str)},
        )
    finally:
        conn.close()

class ScanRequest(BaseModel):
    num_clips: int = Field(default=5, ge=1, le=20)
    clip_duration: float = Field(default=2.0, ge=0.5, le=8.0)


@app.post("/api/scan")
async def trigger_scan(req: Optional[ScanRequest] = None):
    preview_options = req or ScanRequest()
    skipped = []
    for task, dedupe_key in (
        ({
            "id": str(uuid.uuid4()),
            "name": "Global Engine Scan",
            "func": run_global_scan,
            "meta": {"affects_media": True},
        }, "scan:global"),
        ({
            "id": str(uuid.uuid4()),
            "name": "Media Thumbnail Warmup",
            "func": run_generate_image_thumbnails,
            "meta": {"affects_media": True},
        }, "thumbnails:all"),
        ({
            "id": str(uuid.uuid4()),
            "name": "Video Preview Warmup",
            "func": run_generate_video_previews,
            "kwargs": {
                "num_clips": preview_options.num_clips,
                "clip_duration": preview_options.clip_duration,
            },
            "meta": {"affects_media": True},
        }, "previews:all"),
    ):
        if not _enqueue_task(task, dedupe_key=dedupe_key):
            skipped.append(task["name"])
    return {"message": "Scan and derivative warmup queued in task engine", "skipped": skipped}


@app.post("/api/tasks/scan_sources")
async def trigger_source_scan():
    """Queue the lightweight source scan without derivative generation."""
    task_id = str(uuid.uuid4())
    queued = _enqueue_task({
        "id": task_id,
        "name": "Scan Media Sources",
        "func": run_global_scan,
        "meta": {"affects_media": True},
    }, dedupe_key="scan:global")
    response = {"message": "Media source scan queued", "task_id": task_id}
    if not queued:
        response["already_queued"] = True
    return response


@app.post("/api/tasks/scan_sources/{loc_id}")
async def trigger_single_source_scan(loc_id: int):
    """Queue a lightweight scan for exactly one configured media source."""
    conn = get_db_connection()
    try:
        source = conn.execute(
            "SELECT id, path, is_active FROM scan_locations WHERE id = ?",
            (loc_id,),
        ).fetchone()
    finally:
        conn.close()

    if not source:
        raise HTTPException(status_code=404, detail="Media source not found")
    if not source["is_active"]:
        raise HTTPException(status_code=400, detail="Enable this media source before scanning it")

    task_id = str(uuid.uuid4())
    queued = _enqueue_task({
        "id": task_id,
        "name": f"Scan Media Source: {source['path']}",
        "func": run_source_scan,
        "args": [loc_id],
        "meta": {"affects_media": True},
    }, dedupe_key=f"scan:source:{loc_id}")
    response = {"message": "Media source scan queued", "task_id": task_id, "source_id": loc_id}
    if not queued:
        response["already_queued"] = True
    return response


@app.post("/api/maintenance/clean-ghosts")
async def trigger_clean_ghosts():
    """Queue removal of orphaned/missing catalog records and generated caches."""
    task_id = str(uuid.uuid4())
    queued = _enqueue_task({
        "id": task_id,
        "name": "Clean Ghost Media Records",
        "func": run_clean_ghosts,
        "meta": {"affects_media": True},
    }, dedupe_key="ghosts:clean")
    response = {"message": "Ghost cleanup queued", "task_id": task_id}
    if not queued:
        response["already_queued"] = True
    return response

# --- Heavy Task Endpoints (Separated from Scan) ---

class VideoPreviewRequest(BaseModel):
    num_clips: int = Field(default=5, ge=1, le=20)
    clip_duration: float = Field(default=2.0, ge=0.5, le=8.0)

@app.post("/api/tasks/generate_video_previews")
async def trigger_generate_video_previews(req: VideoPreviewRequest):
    """
    Triggers the heavy FFmpeg video preview generation task.
    Using hash-based caching and batching (Sema 3).
    """
    queued = _enqueue_task({
        "id": str(uuid.uuid4()),
        "name": f"Video Preview Generation ({req.num_clips} clips × {req.clip_duration}s)",
        "func": run_generate_video_previews,
        "kwargs": {"num_clips": req.num_clips, "clip_duration": req.clip_duration},
        "meta": {"affects_media": True},
    }, dedupe_key="previews:all")
    response = {"message": "Video preview generation queued"}
    if not queued:
        response["already_queued"] = True
    return response

_thumbnail_task_running = False

@app.get("/api/tasks/generate_thumbnails/status")
def get_thumbnail_task_status():
    return {
        "is_running": _thumbnail_task_running
        or global_tasks["active"] > 0
        or len(global_tasks["queue"]) > 0
    }

@app.post("/api/tasks/generate_thumbnails")
async def trigger_generate_thumbnails():
    """Triggers cached thumbnail generation for images and videos."""
    queued = _enqueue_task({
        "id": str(uuid.uuid4()),
        "name": "Media Thumbnail Generation",
        "func": run_generate_image_thumbnails,
        "meta": {"affects_media": True},
    }, dedupe_key="thumbnails:all")
    response = {"message": "Media thumbnail generation queued"}
    if not queued:
        response["already_queued"] = True
    return response


DERIVATIVE_REDIRECT_HEADERS = {"Cache-Control": "private, no-cache"}
DERIVATIVE_IMMUTABLE_HEADERS = {"Cache-Control": "private, max-age=31536000, immutable"}


def _sync_served_derivative_state(
    media_id: int,
    row,
    *,
    thumbnail_version=_DERIVATIVE_UNSET,
    preview_version=_DERIVATIVE_UNSET,
    source_available=_DERIVATIVE_UNSET,
):
    """Lazily repair persisted derivative columns when a serve route observes disk drift."""
    keys = set(row.keys()) if hasattr(row, "keys") else set()
    if "source_available" not in keys:
        return

    changed = False
    updates = {}
    if thumbnail_version is not _DERIVATIVE_UNSET:
        if "thumbnail_version" not in keys or row["thumbnail_version"] != thumbnail_version:
            changed = True
        updates["thumbnail_version"] = thumbnail_version
    if preview_version is not _DERIVATIVE_UNSET:
        if "preview_version" not in keys or row["preview_version"] != preview_version:
            changed = True
        updates["preview_version"] = preview_version
    if source_available is not _DERIVATIVE_UNSET:
        normalized_avail = None if source_available is None else int(bool(source_available))
        current_avail = None if row["source_available"] is None else int(bool(row["source_available"]))
        if current_avail != normalized_avail:
            changed = True
        updates["source_available"] = normalized_avail

    if not changed:
        return

    try:
        conn = get_db_connection()
        try:
            update_media_derivative_state(conn, media_id, **updates)
            conn.commit()
        finally:
            conn.close()
    except Exception:
        # Never break serving a valid file due to a transient write lock.
        pass


def _serve_versioned_derivative(request: Request, path: str, media_type: str, version: Optional[str] = None):
    if version is None:
        version = derivative_version(path)
    if request.query_params.get("v") != version:
        target = request.url.include_query_params(v=version)
        return RedirectResponse(str(target), status_code=307, headers=DERIVATIVE_REDIRECT_HEADERS)
    return FileResponse(path, media_type=media_type, headers=DERIVATIVE_IMMUTABLE_HEADERS)


# Endpoint to serve video previews
@app.get("/api/preview/{media_id}")
def serve_video_preview(media_id: int, request: Request):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="Media not found")

    if not row["file_path"] or not os.path.exists(row["file_path"]):
        _sync_served_derivative_state(
            media_id, row, thumbnail_version=None, preview_version=None, source_available=0
        )
        raise HTTPException(status_code=404, detail="Media not found")

    preview_path = preview_cache_path(media_id, row["file_path"])

    if cache_is_fresh(preview_path, row["file_path"]):
        version = derivative_version(preview_path)
        _sync_served_derivative_state(media_id, row, preview_version=version, source_available=1)
        return _serve_versioned_derivative(request, preview_path, "video/webm", version=version)

    _sync_served_derivative_state(media_id, row, preview_version=None, source_available=1)
    raise HTTPException(status_code=404, detail="Preview not found or stale")


@app.get("/api/thumbnail/{media_id}")
def serve_thumbnail(media_id: int, request: Request):
    """Serve a pre-generated thumbnail without doing decode/encode work on the request path."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="Media not found")

    file_path = row["file_path"]
    if not file_path or not os.path.exists(file_path):
        _sync_served_derivative_state(
            media_id, row, thumbnail_version=None, preview_version=None, source_available=0
        )
        raise HTTPException(status_code=404, detail="Media not found")

    file_type = row["file_type"]

    if file_type == "image" and os.path.splitext(file_path)[1].lower() == '.svg':
        version = derivative_version(file_path)
        _sync_served_derivative_state(media_id, row, thumbnail_version=version, source_available=1)
        return _serve_versioned_derivative(request, file_path, "image/svg+xml", version=version)

    thumb_path = thumbnail_cache_path(media_id, file_path)

    # Return the cached thumbnail only while it is at least as new as the source.
    if cache_is_fresh(thumb_path, file_path):
        version = derivative_version(thumb_path)
        _sync_served_derivative_state(media_id, row, thumbnail_version=version, source_available=1)
        return _serve_versioned_derivative(request, thumb_path, "image/webp", version=version)

    _sync_served_derivative_state(media_id, row, thumbnail_version=None, source_available=1)
    raise HTTPException(status_code=404, detail="Thumbnail not found or stale")


@app.get("/api/media/{media_id}/image")
def serve_browser_image(media_id: int):
    """Serve original browser-native images or a cached full-resolution PNG derivative."""
    return deliver_image(media_id)


@app.api_route("/api/media/{media_id}/video", methods=["GET", "HEAD"])
def serve_browser_video(media_id: int):
    """Serve a seekable browser-compatible source or cached MP4 proxy."""
    return deliver_video(media_id)


@app.get("/api/serve_by_id/{media_id}")
def serve_by_id(media_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Media not found")
    if not row["file_path"] or not os.path.exists(row["file_path"]):
        _sync_served_derivative_state(
            media_id, row, thumbnail_version=None, preview_version=None, source_available=0
        )
        raise HTTPException(status_code=404, detail="Media not found")
    _sync_served_derivative_state(media_id, row, source_available=1)
    return FileResponse(row["file_path"])


@app.get("/api/media/items")
def get_media_items(ids: str):
    """Fetch a small set of canonical media rows for precise UI invalidation."""
    try:
        requested_ids = list(dict.fromkeys(
            int(value.strip()) for value in ids.split(',') if value.strip()
        ))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ids must be comma-separated integers") from exc
    if not requested_ids:
        return {"items": [], "missing": []}
    if len(requested_ids) > 200:
        raise HTTPException(status_code=400, detail="At most 200 media IDs can be refreshed at once")

    placeholders = ",".join("?" for _ in requested_ids)
    conn = get_db_connection()
    try:
        rows = conn.execute(
            media_select_sql(f"AND m.id IN ({placeholders})"),
            requested_ids,
        ).fetchall()
        states = hydrate_rows_derivative_state(conn, rows)
    finally:
        conn.close()
    items = [serialize_media_row(row, derivative_state=states[row["id"]]) for row in rows]
    found = {item['id'] for item in items}
    return {
        "items": items,
        "missing": [media_id for media_id in requested_ids if media_id not in found],
    }


@app.get("/api/media")
def get_media(
    sort_by: str = "date_added",
    order: str = "desc",
    group_by: str = "none",
    limit: Optional[int] = None,
    offset: int = 0,
):
    # Build ORDER BY clause securely
    sort_mapping = {
        "name": "m.file_name",
        "size": "m.size",
        "date_added": "m.created_at",
        "date_modified": "m.date_modified",
        "type": "m.file_type",
        "path": "m.file_path",
        "album": "a.name",
        "studio": "s.name",
        "rating": "m.rating",
        "duration": "m.duration",
        "resolution": "m.resolution",
    }

    order_col = sort_mapping.get(sort_by, "m.created_at")
    order_dir = "ASC" if order.lower() == "asc" else "DESC"
    if offset < 0:
        raise HTTPException(status_code=400, detail="offset must be non-negative")
    page_limit = None
    if limit is not None:
        if group_by != "none":
            raise HTTPException(status_code=400, detail="Paged media requests must use group_by=none")
        page_limit = min(max(int(limit), 1), 2000)

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        page_clause = ""
        query_params = ()
        total_count = None
        if page_limit is not None:
            total_count = cursor.execute('''
                SELECT COUNT(*) AS total
                FROM media_assets m
                LEFT JOIN albums a ON m.album_id = a.id
                WHERE (a.is_active = 1 OR m.album_id IS NULL)
            ''').fetchone()["total"]
            page_clause = " LIMIT ? OFFSET ?"
            query_params = (page_limit, offset)

        cursor.execute(
            media_select_sql() + f" ORDER BY {order_col} {order_dir}, m.id DESC {page_clause}",
            query_params,
        )
        rows = cursor.fetchall()
        states = hydrate_rows_derivative_state(conn, rows)
    finally:
        conn.close()

    assets = [serialize_media_row(row, derivative_state=states[row["id"]]) for row in rows]
        
    if page_limit is not None:
        return {
            "items": assets,
            "total": int(total_count or 0),
            "offset": offset,
            "limit": page_limit,
            "has_more": offset + len(assets) < int(total_count or 0),
        }

    if group_by == "none":
        return assets
    
    # Server-side grouping
    groups = {}
    for asset in assets:
        key = "Unknown"
        if group_by == "type":
            key = (asset.get('file_type') or 'other').capitalize()
        elif group_by == "album":
            key = asset.get('album') or "No Album"
        elif group_by == "studio":
            key = asset.get('studio') or "No Studio"
        elif group_by == "folder":
            key = os.path.dirname(asset.get('file_path') or '') or "Unknown"
        elif group_by in {"date", "date_added"}:
            dt = asset.get('created_at') or ''
            key = dt[:7] if len(dt) >= 7 else "Unknown" # YYYY-MM
        elif group_by == "tags":
            asset_tags = asset.get('tags') or []
            key = ", ".join(sorted(str(tag) for tag in asset_tags)) if asset_tags else "No Tags"
        elif group_by == "rating":
            r = asset.get('rating') or 0
            key = f"{'★'*int(r)} ({r})" if r else "Unrated"
        
        if key not in groups:
            groups[key] = []
        groups[key].append(asset)
        
    return {"grouped": True, "groups": [{"label": k, "items": v} for k, v in groups.items()]}


@app.api_route("/api/serve", methods=["GET", "HEAD"])
def serve_file(filepath: str, request: Request):
    client_host = request.client.host if request.client else ""
    if not is_local_client_host(client_host) and not _remote_serve_path_is_allowed(filepath):
        raise HTTPException(status_code=403, detail="This file is not available to remote clients")
    if not os.path.exists(filepath):
        raise HTTPException(status_code=404, detail="File not found")
    
    file_size = os.path.getsize(filepath)
    # Keep generic serving useful for Home backgrounds and tool imports without
    # pretending every unknown file is MP4. In particular, GIF backgrounds used
    # to be returned as video/mp4 and failed when the source was outside the
    # catalog and therefore had to use this endpoint.
    content_type = mimetypes.guess_type(filepath)[0] or "application/octet-stream"
    if filepath.lower().endswith('.mkv'):
        content_type = "video/x-matroska"

    if request.method == "HEAD":
        return JSONResponse(
            content=None,
            headers={
                "Accept-Ranges": "bytes",
                "Content-Length": str(file_size),
                "Content-Type": content_type,
            }
        )
    
    if filepath.lower().endswith('.mkv'):
        # Live Remuxing for MKV to Fragmented MP4
        def generate_remuxed_stream():
            # Exact command for fragmented MP4 remuxing
            cmd = [
                FFMPEG_BIN, '-i', filepath,
                '-c:v', 'copy', '-c:a', 'copy',
                '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov',
                '-loglevel', 'error',
                'pipe:1'
            ]
            print(f"DEBUG: Executing FFmpeg command: {' '.join(cmd)}")
            
            process = subprocess.Popen(
                cmd, 
                stdout=subprocess.PIPE, 
                stderr=subprocess.PIPE,
                bufsize=10**6
            )
            
            # 1. Proactive Error Check: Try to read the first chunk
            # If the process fails immediately (e.g. invalid codec for copy), 
            # stdout will be empty but stderr will have the error message.
            first_chunk = process.stdout.read(64 * 1024)
            if not first_chunk:
                err = process.stderr.read().decode('utf-8')
                print(f"ERROR: FFmpeg failed at startup for {filepath}: {err}")
                process.terminate()
                return

            print(f"DEBUG: FFmpeg stream started for {filepath}")
            yield first_chunk

            try:
                while True:
                    chunk = process.stdout.read(128 * 1024) # 128KB chunks for better throughput
                    if not chunk:
                        # Check for errors on exit
                        err = process.stderr.read().decode('utf-8')
                        if err: print(f"DEBUG: FFmpeg finished with stderr for {filepath}: {err}")
                        break
                    yield chunk
            except Exception as e:
                print(f"ERROR: Streaming Exception for {filepath}: {e}")
            finally:
                process.terminate()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    process.kill()
                print(f"DEBUG: FFmpeg process terminated for {filepath}")
        
        return StreamingResponse(
            generate_remuxed_stream(),
            media_type="video/mp4",
            headers={
                "Accept-Ranges": "bytes",
                "Content-Type": "video/mp4",
                "Content-Disposition": f'inline; filename="{os.path.basename(filepath)}.mp4"'
            }
        )
    
    return FileResponse(filepath, media_type=content_type)


def _delete_media_asset_sync(asset_id: int):
    """Delete one physical media file and its catalog record.

    This sync worker is shared by the single-item route and queued bulk jobs.
    Bulk jobs run it through asyncio.to_thread so filesystem I/O does not block
    the task WebSocket/event loop.
    """
    conn = get_db_connection()
    staged_path = None
    marker_sidecars = []
    file_path = None
    try:
        cursor = conn.execute("SELECT file_path FROM media_assets WHERE id = ?", (asset_id,))
        row = cursor.fetchone()
        if not row:
            return {"status": "missing", "id": asset_id}

        file_path = row['file_path']
        if os.path.exists(file_path):
            # Stage the physical file on the same filesystem first.  If the DB
            # transaction fails, it can be restored atomically instead of leaving
            # a catalog row that points at a file already deleted from disk.
            staged_path = f"{file_path}.myspace-delete-{uuid.uuid4().hex}"
            os.replace(file_path, staged_path)

        marker_sidecars = delete_media_asset_record(conn, asset_id)
        conn.commit()
    except Exception:
        conn.rollback()
        if staged_path and os.path.exists(staged_path) and file_path and not os.path.exists(file_path):
            try:
                os.replace(staged_path, file_path)
            except OSError:
                pass
        raise
    finally:
        conn.close()

    # All remaining files are derivatives or a staged original. Their cleanup
    # happens only after the database state is durable.
    remove_media_cache(asset_id, file_path)
    remove_media_asset_sidecars(marker_sidecars)
    if staged_path and os.path.exists(staged_path):
        try:
            os.remove(staged_path)
        except OSError:
            # The catalog is already committed; leave a recoverable staged file
            # rather than reporting a false DB failure after commit.
            pass
    return {"status": "deleted", "id": asset_id, "file_path": file_path}


@app.delete("/api/media/{asset_id}")
def delete_media_asset(asset_id: int):
    try:
        result = _delete_media_asset_sync(asset_id)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"OS Delete failed: {str(exc)}") from exc

    if result["status"] == "missing":
        raise HTTPException(status_code=404, detail="Asset not found")
    return {"message": "Asset deleted", "id": asset_id}


async def bulk_delete_media_task(ids: List[int], log_callback=None, cancel_requested=None):
    """Delete a selection as one queue job with child-item progress/results."""
    unique_ids = list(dict.fromkeys(ids))
    total = len(unique_ids)
    deleted = []
    failed = []

    for index, asset_id in enumerate(unique_ids, start=1):
        if bool(cancel_requested and cancel_requested()):
            break

        try:
            result = await asyncio.to_thread(_delete_media_asset_sync, asset_id)
            if result["status"] == "deleted":
                deleted.append(asset_id)
            else:
                failed.append({"id": asset_id, "error": "Asset not found"})
        except Exception as exc:
            failed.append({"id": asset_id, "error": str(exc)})

        if log_callback:
            progress = int((index / total) * 100) if total else 100
            await log_callback(f"Deleting media {index}/{total}", progress, "running")

    if log_callback and not bool(cancel_requested and cancel_requested()):
        if failed:
            await log_callback(
                f"Deleted {len(deleted)} of {total} media files · {len(failed)} failed",
                100,
                "warning",
            )
        else:
            await log_callback(f"Deleted {len(deleted)} media files", 100, "success")

    return {"deleted": deleted, "failed": failed}


@app.post("/api/media/bulk_delete")
async def enqueue_bulk_delete(req: BulkDeleteRequest):
    unique_ids = list(dict.fromkeys(req.ids))
    if not unique_ids:
        raise HTTPException(status_code=400, detail="No media IDs provided")

    task_id = str(uuid.uuid4())
    global_tasks["interactive_queue"].append({
        "id": task_id,
        "name": f"Delete {len(unique_ids)} media files",
        "func": bulk_delete_media_task,
        "args": [unique_ids],
        "meta": {"affects_media": True, "lane": "interactive"},
    })
    return {
        "status": "enqueued",
        "task_id": task_id,
        "count": len(unique_ids),
        "message": f"Queued deletion of {len(unique_ids)} media files",
    }

@app.post("/api/tools/open_file")
def open_file(req: PathRequest, request: Request):
    _require_local_desktop_request(request)
    if not os.path.exists(req.file_path):
        raise HTTPException(status_code=404, detail="File not found")
        
    if os.name == 'nt':
        os.startfile(req.file_path)
    elif sys.platform == 'darwin':
        subprocess.call(['open', req.file_path])
    else:
        subprocess.call(['xdg-open', req.file_path])
    return {"status": "success"}

@app.post("/api/media/bulk_rename")
def bulk_rename(request: dict):
    ids = request.get("ids", [])
    options = request.get("options", {})
    if not ids: return {"status": "ok"}
    
    prefix = options.get("prefix", "")
    base_name = options.get("name", "")
    suffix = options.get("suffix", "")
    target_type = options.get("type", "name") # "name" or "ext"
    
    conn = get_db_connection()
    renamed = []
    errors = []
    
    def process_string(s, index):
        if "$00" in s:
            s = s.replace("$00", f"{index:02d}")
        if "$0" in s:
            s = s.replace("$0", f"{index}")
        return s

    for idx, asset_id in enumerate(ids):
        row = conn.execute("SELECT file_path, file_name FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
        if not row:
            errors.append({"id": asset_id, "error": "Asset not found"})
            continue
        
        old_path = row["file_path"]
        if not os.path.exists(old_path):
            errors.append({"id": asset_id, "error": "Source file not found"})
            continue
        
        dir_name = os.path.dirname(old_path)
        old_n, old_ext = os.path.splitext(row["file_name"])
        
        cur_prefix = process_string(prefix, idx)
        cur_suffix = process_string(suffix, idx)
        cur_base = process_string(base_name, idx)
        
        if target_type == "name":
            final_base = cur_base if cur_base else old_n
            new_name = f"{cur_prefix}{final_base}{cur_suffix}{old_ext}"
        else:
            new_ext = cur_base if cur_base else old_ext.replace(".", "")
            new_name = f"{old_n}.{cur_prefix}{new_ext}{cur_suffix}"

        if not new_name or os.path.basename(new_name) != new_name or new_name in ('.', '..'):
            errors.append({"id": asset_id, "error": "Invalid file name"})
            continue
            
        new_path = os.path.join(dir_name, new_name)

        if os.path.exists(new_path) and os.path.normcase(old_path) != os.path.normcase(new_path):
            errors.append({"id": asset_id, "error": "Target file already exists"})
            continue
        
        try:
            # Migrate any legacy path-hash caches before the path changes.
            thumbnail_cache_path(asset_id, old_path)
            preview_cache_path(asset_id, old_path)
            os.rename(old_path, new_path)
            try:
                conn.execute("UPDATE media_assets SET file_name = ?, file_path = ? WHERE id = ?", (new_name, new_path, asset_id))
                conn.commit()
            except Exception:
                conn.rollback()
                if (
                    os.path.normcase(old_path) != os.path.normcase(new_path)
                    and os.path.exists(new_path)
                    and not os.path.exists(old_path)
                ):
                    os.rename(new_path, old_path)
                raise
            renamed.append(asset_id)
        except Exception as e:
            conn.rollback()
            errors.append({"id": asset_id, "error": str(e)})

    conn.close()
    return {"status": "ok" if not errors else "partial", "renamed": renamed, "errors": errors}

@app.post("/api/media/bulk_move_folder")
def bulk_move_folder(request: dict):
    target_folder = request.get("target_folder")
    ids = request.get("ids", [])
    if not target_folder or not ids: return {}
    try:
        os.makedirs(target_folder, exist_ok=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid target folder: {str(e)}")
    conn = get_db_connection()
    moved = []
    errors = []
    for aid in ids:
        row = conn.execute("SELECT file_path, file_name FROM media_assets WHERE id = ?", (aid,)).fetchone()
        if not row:
            errors.append({"id": aid, "error": "Asset not found"})
            continue
        old_p = row["file_path"]
        f_name = row["file_name"]
        new_p = os.path.join(target_folder, f_name)
        if not os.path.exists(old_p):
            errors.append({"id": aid, "error": "Source file not found"})
            continue
        if os.path.exists(new_p) and os.path.normcase(old_p) != os.path.normcase(new_p):
            errors.append({"id": aid, "error": "Target file already exists"})
            continue
        try:
            thumbnail_cache_path(aid, old_p)
            preview_cache_path(aid, old_p)
            shutil.move(old_p, new_p)
            try:
                conn.execute("UPDATE media_assets SET file_path = ? WHERE id = ?", (new_p, aid))
                conn.commit()
            except Exception:
                conn.rollback()
                if (
                    os.path.normcase(old_p) != os.path.normcase(new_p)
                    and os.path.exists(new_p)
                    and not os.path.exists(old_p)
                ):
                    shutil.move(new_p, old_p)
                raise
            moved.append(aid)
        except Exception as e:
            conn.rollback()
            errors.append({"id": aid, "error": str(e)})
    conn.close()
    return {"status": "ok" if not errors else "partial", "moved": moved, "errors": errors}

@app.put("/api/media/{asset_id}/rename")
def rename_media_asset(asset_id: int, req: RenameRequest):
    conn = get_db_connection()
    cursor = conn.execute("SELECT file_path, file_name FROM media_assets WHERE id = ?", (asset_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Asset not found")
        
    old_path = row['file_path']
    dir_name = os.path.dirname(old_path)
    new_name = req.new_name.strip()
    if not new_name or os.path.basename(new_name) != new_name or new_name in ('.', '..'):
        conn.close()
        raise HTTPException(status_code=400, detail="Invalid file name.")
    if not os.path.exists(old_path):
        conn.close()
        raise HTTPException(status_code=404, detail="Source file not found")
    new_path = os.path.join(dir_name, new_name)
    
    if os.path.exists(new_path) and old_path.lower() != new_path.lower():
        conn.close()
        raise HTTPException(status_code=400, detail="File already exists with this name.")
        
    renamed_on_disk = False
    try:
        thumbnail_cache_path(asset_id, old_path)
        preview_cache_path(asset_id, old_path)
        os.rename(old_path, new_path)
        renamed_on_disk = True
        conn.execute("UPDATE media_assets SET file_name = ?, file_path = ? WHERE id = ?", (new_name, new_path, asset_id))
        conn.commit()
    except Exception as e:
        conn.rollback()
        if (
            renamed_on_disk
            and os.path.normcase(old_path) != os.path.normcase(new_path)
            and os.path.exists(new_path)
            and not os.path.exists(old_path)
        ):
            try:
                os.rename(new_path, old_path)
            except OSError as restore_error:
                conn.close()
                raise HTTPException(
                    status_code=500,
                    detail=f"Rename failed and the original path could not be restored: {restore_error}",
                ) from e
        conn.close()
        raise HTTPException(status_code=500, detail=f"Rename failed: {str(e)}")

    conn.close()
    return {"message": "Success", "new_path": new_path, "new_name": new_name}

@app.put("/api/media/{asset_id}/move_folder")
def move_folder_media_asset(asset_id: int, req: MoveFolderRequest):
    conn = get_db_connection()
    cursor = conn.execute("SELECT file_path, file_name FROM media_assets WHERE id = ?", (asset_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Asset not found")
        
    old_path = row['file_path']
    file_name = row['file_name']
    
    if req.new_folder_path:
        try:
            os.makedirs(req.new_folder_path, exist_ok=True)
        except Exception as e:
            conn.close()
            raise HTTPException(status_code=400, detail=f"Invalid target folder: {str(e)}")
        if not os.path.exists(old_path):
            conn.close()
            raise HTTPException(status_code=404, detail="Source file not found")
        new_path = os.path.join(req.new_folder_path, file_name)
        
        if os.path.exists(new_path) and old_path.lower() != new_path.lower():
            conn.close()
            raise HTTPException(status_code=400, detail="File already exists in target folder.")
            
        moved_on_disk = False
        try:
            thumbnail_cache_path(asset_id, old_path)
            preview_cache_path(asset_id, old_path)
            shutil.move(old_path, new_path)
            moved_on_disk = True
            conn.execute("UPDATE media_assets SET file_path = ? WHERE id = ?", (new_path, asset_id))
            conn.commit()
        except Exception as e:
            conn.rollback()
            if (
                moved_on_disk
                and os.path.normcase(old_path) != os.path.normcase(new_path)
                and os.path.exists(new_path)
                and not os.path.exists(old_path)
            ):
                try:
                    shutil.move(new_path, old_path)
                except OSError as restore_error:
                    conn.close()
                    raise HTTPException(
                        status_code=500,
                        detail=f"Move failed and the original path could not be restored: {restore_error}",
                    ) from e
            conn.close()
            raise HTTPException(status_code=500, detail=f"Move failed: {str(e)}")

    conn.close()
    return {"message": "Success", "new_path": new_path if req.new_folder_path else old_path}

@app.get("/api/media/albums")
def get_albums():
    conn = get_db_connection()
    cursor = conn.execute("SELECT name FROM albums WHERE is_active = 1")
    albums = [row["name"] for row in cursor.fetchall()]
    conn.close()
    return {"albums": albums}

# --- Sources Manager (Settings API) ---
class ScanLocationUpdate(BaseModel):
    path: str
    images_enabled: bool = True
    videos_enabled: bool = True
    is_active: bool = True
    include_subfolders: bool = True

@app.get("/api/manage/sources/scan_locations")
def get_scan_locations():
    conn = get_db_connection()
    cursor = conn.execute("SELECT * FROM scan_locations ORDER BY created_at DESC")
    locs = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return locs

@app.post("/api/manage/sources/scan_locations")
def add_scan_location(req: ScanLocationUpdate):
    source_path = os.path.abspath(os.path.expanduser(req.path.strip()))
    if not os.path.isdir(source_path):
        raise HTTPException(status_code=400, detail="The selected media source is not an accessible folder")
    conn = get_db_connection()
    try:
        cursor = conn.execute(
            "INSERT INTO scan_locations "
            "(path, images_enabled, videos_enabled, is_active, include_subfolders, created_at) "
            "VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
            (
                source_path,
                req.images_enabled,
                req.videos_enabled,
                req.is_active,
                req.include_subfolders,
            )
        )
        new_id = cursor.lastrowid
        conn.commit()
    except Exception as e:
        conn.close()
        raise HTTPException(status_code=400, detail=str(e))
    conn.close()
    return {"message": "Success", "id": new_id, "path": source_path}

@app.put("/api/manage/sources/scan_locations/{loc_id}")
def update_scan_location(loc_id: int, req: ScanLocationUpdate):
    conn = get_db_connection()
    try:
        current = conn.execute(
            "SELECT path FROM scan_locations WHERE id=?", (loc_id,)
        ).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="Media source not found")

        source_path = os.path.abspath(os.path.expanduser(req.path.strip()))
        current_path = os.path.abspath(os.path.expanduser(current["path"]))
        if os.path.normcase(source_path) != os.path.normcase(current_path):
            if not os.path.isdir(source_path):
                raise HTTPException(
                    status_code=400,
                    detail="The selected media source is not an accessible folder",
                )

        conn.execute(
            "UPDATE scan_locations SET path=?, images_enabled=?, videos_enabled=?, is_active=?, include_subfolders=? WHERE id=?",
            (
                source_path,
                req.images_enabled,
                req.videos_enabled,
                req.is_active,
                req.include_subfolders,
                loc_id,
            )
        )
        conn.commit()
        return {"message": "Success", "path": source_path}
    except HTTPException:
        conn.rollback()
        raise
    except sqlite3.IntegrityError as error:
        conn.rollback()
        raise HTTPException(status_code=400, detail=str(error)) from error
    finally:
        conn.close()

@app.delete("/api/manage/sources/scan_locations/{loc_id}")
def delete_scan_location(loc_id: int, remove_media: bool = False):
    conn = get_db_connection()
    cleanup_assets = []
    marker_sidecars = []
    try:
        source = conn.execute(
            "SELECT id, path FROM scan_locations WHERE id=?", (loc_id,)
        ).fetchone()
        if not source:
            raise HTTPException(status_code=404, detail="Media source not found")

        removed_media = 0
        if remove_media:
            ensure_media_source_membership_table(conn)
            assets = conn.execute(
                """
                SELECT m.id, m.file_path
                FROM media_assets AS m
                INNER JOIN media_source_membership AS membership
                    ON membership.media_id = m.id
                """
            ).fetchall()
            for asset in assets:
                if not _path_is_within(asset["file_path"], source["path"]):
                    continue
                cleanup_assets.append((asset["id"], asset["file_path"]))
                marker_sidecars.extend(delete_media_asset_record(conn, asset["id"]))
                removed_media += 1

        conn.execute("DELETE FROM scan_locations WHERE id=?", (loc_id,))
        conn.commit()
        for asset_id, file_path in cleanup_assets:
            try:
                remove_media_cache(asset_id, file_path)
            except OSError:
                pass
        remove_media_asset_sidecars(marker_sidecars)
        return {
            "message": "Deleted",
            "removed_media_records": removed_media,
            "original_files_deleted": 0,
        }
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

class SourceUpdateSchema(BaseModel):
    name: str = None
    is_active: bool = None

class TagCreateRequest(BaseModel):
    name: str
    is_active: Optional[bool] = True
    avatar_id: Optional[int] = None
    aliases: List[str] = Field(default_factory=list)
    description: str = ""
    favorite: bool = False
    parent_id: Optional[int] = None

class TagUpdateRequest(BaseModel):
    name: Optional[str] = None
    is_active: Optional[bool] = None
    avatar_id: Optional[int] = None
    aliases: Optional[List[str]] = None
    description: Optional[str] = None
    favorite: Optional[bool] = None
    parent_id: Optional[int] = None


class StudioCreateRequest(BaseModel):
    name: str
    is_active: Optional[bool] = True
    aliases: List[str] = Field(default_factory=list)
    description: str = ""
    url: str = ""
    favorite: bool = False
    image_id: Optional[int] = None
    parent_id: Optional[int] = None


class StudioUpdateRequest(BaseModel):
    name: Optional[str] = None
    is_active: Optional[bool] = None
    aliases: Optional[List[str]] = None
    description: Optional[str] = None
    url: Optional[str] = None
    favorite: Optional[bool] = None
    image_id: Optional[int] = None
    parent_id: Optional[int] = None


RESERVED_MEDIA_STATE_TAGS = {"FAV", "HIDDEN"}


def _ensure_taxonomy_tag_name(name: str):
    if name.strip().upper() in RESERVED_MEDIA_STATE_TAGS:
        raise HTTPException(
            status_code=400,
            detail="FAV and HIDDEN are reserved media states, not taxonomy tags",
        )


def _normalize_taxonomy_tag_names(tag_names):
    normalized = []
    seen = set()
    for tag_name in tag_names or []:
        name = str(tag_name).strip()
        key = name.casefold()
        if not name or key in seen:
            continue
        _ensure_taxonomy_tag_name(name)
        seen.add(key)
        normalized.append(name)
    return normalized


def _request_fields_set(req: BaseModel):
    """Return explicitly supplied Pydantic fields across v1/v2."""
    fields = getattr(req, "model_fields_set", None)
    if fields is None:
        fields = getattr(req, "__fields_set__", set())
    return set(fields)


def _validate_tag_parent(conn, tag_id: Optional[int], parent_id: Optional[int]):
    if parent_id is None:
        return

    row = conn.execute("SELECT id, parent_id FROM tags WHERE id = ?", (parent_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=400, detail="Parent tag does not exist")
    if tag_id is None:
        return
    if parent_id == tag_id:
        raise HTTPException(status_code=400, detail="A tag cannot be its own parent")

    current_id = parent_id
    visited = set()
    while current_id is not None and current_id not in visited:
        if current_id == tag_id:
            raise HTTPException(status_code=400, detail="Tag parent relationship would create a cycle")
        visited.add(current_id)
        current = conn.execute("SELECT parent_id FROM tags WHERE id = ?", (current_id,)).fetchone()
        current_id = current["parent_id"] if current else None


def _validate_studio_parent(conn, studio_id: Optional[int], parent_id: Optional[int]):
    if parent_id is None:
        return
    row = conn.execute("SELECT id, parent_id FROM studios WHERE id = ?", (parent_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=400, detail="Parent studio does not exist")
    if studio_id is None:
        return
    if parent_id == studio_id:
        raise HTTPException(status_code=400, detail="A studio cannot be its own parent")
    current_id = parent_id
    visited = set()
    while current_id is not None and current_id not in visited:
        if current_id == studio_id:
            raise HTTPException(status_code=400, detail="Studio parent relationship would create a cycle")
        visited.add(current_id)
        current = conn.execute("SELECT parent_id FROM studios WHERE id = ?", (current_id,)).fetchone()
        current_id = current["parent_id"] if current else None


def _validate_optional_media_reference(conn, field_name: str, media_id: Optional[int]):
    if media_id is None:
        return
    if not conn.execute("SELECT 1 FROM media_assets WHERE id = ?", (media_id,)).fetchone():
        raise HTTPException(status_code=400, detail=f"{field_name} media asset does not exist")

# --- Albums Management ---
@app.get("/api/manage/sources/albums")
def manage_get_albums():
    conn = get_db_connection()
    cursor = conn.execute(
        """
        SELECT
            a.id,
            a.name,
            a.is_active,
            COUNT(m.id) AS media_count
        FROM albums a
        LEFT JOIN media_assets m ON m.album_id = a.id
        GROUP BY a.id, a.name, a.is_active
        ORDER BY a.name ASC
        """
    )
    res = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return res

@app.post("/api/manage/sources/albums")
def manage_create_album(req: SourceUpdateSchema):
    name = (req.name or '').strip()
    if not name:
        raise HTTPException(status_code=400, detail="Album name cannot be empty")
    conn = get_db_connection()
    try:
        cursor = conn.execute(
            "INSERT INTO albums (name, is_active) VALUES (?, ?)",
            (name, 1 if req.is_active is not False else 0),
        )
        conn.commit()
        return {"id": cursor.lastrowid, "name": name, "is_active": req.is_active is not False}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Album name already exists") from exc
    finally:
        conn.close()

@app.put("/api/manage/sources/albums/{album_id}")
def manage_update_album(album_id: int, req: SourceUpdateSchema):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM albums WHERE id = ?", (album_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Album not found")

        assignments = []
        values = []
        if req.name is not None:
            name = req.name.strip()
            if not name:
                raise HTTPException(status_code=400, detail="Album name cannot be empty")
            assignments.append("name = ?")
            values.append(name)
        if req.is_active is not None:
            assignments.append("is_active = ?")
            values.append(1 if req.is_active else 0)

        if assignments:
            values.append(album_id)
            conn.execute(f"UPDATE albums SET {', '.join(assignments)} WHERE id = ?", values)
            conn.commit()
        return {"message": "Updated"}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Album name already exists") from exc
    finally:
        conn.close()

@app.delete("/api/manage/sources/albums/{album_id}")
def manage_delete_album(album_id: int):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM albums WHERE id = ?", (album_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Album not found")
        conn.execute("UPDATE media_assets SET album_id = NULL WHERE album_id = ?", (album_id,))
        conn.execute("DELETE FROM albums WHERE id=?", (album_id,))
        conn.commit()
        return {"message": "Deleted"}
    finally:
        conn.close()

@app.post("/api/manage/sources/albums/{album_id}/clear")
def manage_clear_album(album_id: int):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM albums WHERE id = ?", (album_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Album not found")
        conn.execute("UPDATE media_assets SET album_id = NULL WHERE album_id = ?", (album_id,))
        conn.commit()
        return {"message": "Cleared"}
    finally:
        conn.close()

# --- Tags Management ---
@app.get("/api/manage/sources/tags")
def manage_get_tags():
    conn = get_db_connection()
    cursor = conn.execute('''
        SELECT tags.id, tags.name, tags.is_active, tags.avatar_id, tags.aliases,
               tags.description, tags.favorite, tags.parent_id,
               parent.name AS parent_name,
               (SELECT COUNT(*) FROM media_tags mt WHERE mt.tag_id = tags.id) AS media_count
        FROM tags
        LEFT JOIN tags parent ON parent.id = tags.parent_id
        WHERE UPPER(tags.name) NOT IN ('FAV', 'HIDDEN')
        ORDER BY tags.name ASC
    ''')
    rows = cursor.fetchall()
    res = []
    for r in rows:
        d = dict(r)
        try:
            d['aliases'] = json.loads(d['aliases']) if d['aliases'] else []
        except: d['aliases'] = []
        res.append(d)
    conn.close()
    return res


# --- Studios Management ---
@app.get("/api/manage/sources/studios")
def manage_get_studios():
    conn = get_db_connection()
    rows = conn.execute('''
        SELECT s.id, s.name, s.is_active, s.aliases, s.description, s.url,
               s.favorite, s.image_id, s.parent_id, parent.name AS parent_name,
               (SELECT COUNT(*) FROM media_assets m WHERE m.studio_id = s.id) AS media_count
        FROM studios s
        LEFT JOIN studios parent ON parent.id = s.parent_id
        ORDER BY s.name COLLATE NOCASE ASC
    ''').fetchall()
    conn.close()
    result = []
    for row in rows:
        item = dict(row)
        try:
            item['aliases'] = json.loads(item.get('aliases') or '[]')
        except Exception:
            item['aliases'] = []
        result.append(item)
    return result


@app.post("/api/manage/sources/studios")
def manage_create_studio(req: StudioCreateRequest):
    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Studio name cannot be empty")
    conn = get_db_connection()
    try:
        _validate_studio_parent(conn, None, req.parent_id)
        _validate_optional_media_reference(conn, "image_id", req.image_id)
        cursor = conn.execute(
            "INSERT INTO studios (name, is_active, aliases, description, url, favorite, image_id, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                name,
                1 if req.is_active is not False else 0,
                json.dumps(req.aliases or []),
                (req.description or '').strip(),
                (req.url or '').strip(),
                1 if req.favorite else 0,
                req.image_id,
                req.parent_id,
            ),
        )
        conn.commit()
        return {"id": cursor.lastrowid, "name": name}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Studio name already exists") from exc
    finally:
        conn.close()


@app.put("/api/manage/sources/studios/{studio_id}")
def manage_update_studio(studio_id: int, req: StudioUpdateRequest):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM studios WHERE id = ?", (studio_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Studio not found")
        supplied = _request_fields_set(req)
        assignments = []
        values = []
        if 'name' in supplied:
            name = (req.name or '').strip()
            if not name:
                raise HTTPException(status_code=400, detail="Studio name cannot be empty")
            assignments.append('name = ?')
            values.append(name)
        if 'is_active' in supplied:
            assignments.append('is_active = ?')
            values.append(1 if req.is_active else 0)
        if 'aliases' in supplied:
            assignments.append('aliases = ?')
            values.append(json.dumps(req.aliases or []))
        if 'description' in supplied:
            assignments.append('description = ?')
            values.append((req.description or '').strip())
        if 'url' in supplied:
            assignments.append('url = ?')
            values.append((req.url or '').strip())
        if 'favorite' in supplied:
            assignments.append('favorite = ?')
            values.append(1 if req.favorite else 0)
        if 'image_id' in supplied:
            _validate_optional_media_reference(conn, "image_id", req.image_id)
            assignments.append('image_id = ?')
            values.append(req.image_id)
        if 'parent_id' in supplied:
            _validate_studio_parent(conn, studio_id, req.parent_id)
            assignments.append('parent_id = ?')
            values.append(req.parent_id)
        if assignments:
            values.append(studio_id)
            conn.execute(f"UPDATE studios SET {', '.join(assignments)} WHERE id = ?", values)
            conn.commit()
        return {"message": "Updated"}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Studio name already exists") from exc
    finally:
        conn.close()


@app.delete("/api/manage/sources/studios/{studio_id}")
def manage_delete_studio(studio_id: int):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM studios WHERE id = ?", (studio_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Studio not found")
        conn.execute("UPDATE media_assets SET studio_id = NULL WHERE studio_id = ?", (studio_id,))
        conn.execute("UPDATE studios SET parent_id = NULL WHERE parent_id = ?", (studio_id,))
        conn.execute("DELETE FROM studios WHERE id = ?", (studio_id,))
        conn.commit()
        return {"message": "Deleted"}
    finally:
        conn.close()

@app.post("/api/manage/sources/tags")
def manage_create_tag(req: TagCreateRequest):
    conn = get_db_connection()
    try:
        tag_name = req.name.strip()
        if not tag_name:
            raise HTTPException(status_code=400, detail="Tag name cannot be empty")
        _ensure_taxonomy_tag_name(tag_name)
        _validate_tag_parent(conn, None, req.parent_id)
        _validate_optional_media_reference(conn, "avatar_id", req.avatar_id)
        cursor = conn.execute(
            "INSERT INTO tags (name, is_active, avatar_id, aliases, description, favorite, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                tag_name,
                1 if req.is_active else 0,
                req.avatar_id,
                json.dumps(req.aliases),
                (req.description or '').strip(),
                1 if req.favorite else 0,
                req.parent_id,
            )
        )
        conn.commit()
        return {"status": "success", "id": cursor.lastrowid, "name": tag_name}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Tag already exists or references invalid data") from exc
    finally:
        conn.close()

@app.put("/api/manage/sources/tags/{tag_id}")
def manage_update_tag(tag_id: int, req: TagUpdateRequest):
    conn = get_db_connection()
    try:
        existing = conn.execute("SELECT id FROM tags WHERE id = ?", (tag_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Tag not found")

        supplied = _request_fields_set(req)
        assignments = []
        values = []

        if "name" in supplied:
            name = (req.name or "").strip()
            if not name:
                raise HTTPException(status_code=400, detail="Tag name cannot be empty")
            _ensure_taxonomy_tag_name(name)
            assignments.append("name = ?")
            values.append(name)
        if "is_active" in supplied:
            assignments.append("is_active = ?")
            values.append(1 if req.is_active else 0)
        if "avatar_id" in supplied:
            _validate_optional_media_reference(conn, "avatar_id", req.avatar_id)
            assignments.append("avatar_id = ?")
            values.append(req.avatar_id)
        if "aliases" in supplied:
            assignments.append("aliases = ?")
            values.append(json.dumps(req.aliases or []))
        if "description" in supplied:
            assignments.append("description = ?")
            values.append((req.description or '').strip())
        if "favorite" in supplied:
            assignments.append("favorite = ?")
            values.append(1 if req.favorite else 0)
        if "parent_id" in supplied:
            _validate_tag_parent(conn, tag_id, req.parent_id)
            assignments.append("parent_id = ?")
            values.append(req.parent_id)

        if assignments:
            values.append(tag_id)
            conn.execute(f"UPDATE tags SET {', '.join(assignments)} WHERE id = ?", values)
            conn.commit()
        return {"message": "Updated"}
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Tag name already exists or references invalid data") from exc
    finally:
        conn.close()

@app.delete("/api/manage/sources/tags/{tag_id}")
def manage_delete_tag(tag_id: int):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM tags WHERE id = ?", (tag_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Tag not found")
        # Preserve child tags when removing a parent now that FK enforcement is on.
        conn.execute("UPDATE tags SET parent_id = NULL WHERE parent_id = ?", (tag_id,))
        conn.execute("DELETE FROM media_tags WHERE tag_id = ?", (tag_id,))
        conn.execute("DELETE FROM tags WHERE id=?", (tag_id,))
        conn.commit()
        return {"message": "Deleted"}
    finally:
        conn.close()

@app.post("/api/manage/sources/tags/{tag_id}/clear")
def manage_clear_tag(tag_id: int):
    conn = get_db_connection()
    try:
        if not conn.execute("SELECT id FROM tags WHERE id = ?", (tag_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Tag not found")
        conn.execute("DELETE FROM media_tags WHERE tag_id = ?", (tag_id,))
        conn.commit()
        return {"message": "Cleared"}
    finally:
        conn.close()

@app.get("/api/media/tags")
def get_tags():
    conn = get_db_connection()
    cursor = conn.execute('''
        SELECT name
        FROM tags
        WHERE is_active = 1
          AND UPPER(name) NOT IN ('FAV', 'HIDDEN')
    ''')
    all_tags = [row["name"] for row in cursor.fetchall()]
    conn.close()
    return {"tags": all_tags}

@app.put("/api/media/{asset_id}/album")
def update_media_album(asset_id: int, req: AlbumRequest):
    conn = get_db_connection()
    cursor = conn.execute("SELECT id FROM media_assets WHERE id = ?", (asset_id,))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="Asset not found")
        
    album_name = req.album_name.strip()
    if not album_name:
        conn.execute("UPDATE media_assets SET album_id = NULL WHERE id = ?", (asset_id,))
    else:
        cursor = conn.execute("SELECT id FROM albums WHERE name = ?", (album_name,))
        res = cursor.fetchone()
        if res:
            album_id = res['id']
            # Explicitly assigning an archived album means it is in use again.
            # Reactivate it so the media does not disappear from /api/media.
            conn.execute("UPDATE albums SET is_active = 1 WHERE id = ?", (album_id,))
        else:
            cursor = conn.execute("INSERT INTO albums (name, is_active) VALUES (?, 1)", (album_name,))
            album_id = cursor.lastrowid
        conn.execute("UPDATE media_assets SET album_id = ? WHERE id = ?", (album_id, asset_id))
        
    conn.commit()
    conn.close()
    return {"message": "Success", "album": album_name}


@app.put("/api/media/{asset_id}/studio")
def update_media_studio(asset_id: int, req: StudioRequest):
    conn = get_db_connection()
    try:
        cursor = conn.execute("SELECT id FROM media_assets WHERE id = ?", (asset_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Asset not found")

        studio_name = req.studio_name.strip()
        studio_id = None
        if studio_name:
            row = conn.execute("SELECT id FROM studios WHERE name = ?", (studio_name,)).fetchone()
            if row:
                studio_id = row["id"]
                conn.execute("UPDATE studios SET is_active = 1 WHERE id = ?", (studio_id,))
            else:
                studio_id = conn.execute(
                    "INSERT INTO studios (name, is_active) VALUES (?, 1)",
                    (studio_name,),
                ).lastrowid

        conn.execute("UPDATE media_assets SET studio_id = ? WHERE id = ?", (studio_id, asset_id))
        conn.commit()
        return {"message": "Success", "studio": studio_name}
    finally:
        conn.close()


def _set_media_flag(asset_id: int, column: str, value: bool):
    if column not in {"is_favorite", "is_hidden"}:
        raise ValueError("Unsupported media flag")

    conn = get_db_connection()
    try:
        cursor = conn.execute(
            f"UPDATE media_assets SET {column} = ? WHERE id = ?",
            (1 if value else 0, asset_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Asset not found")
        conn.commit()
        return {"id": asset_id, column: bool(value)}
    finally:
        conn.close()


def _set_bulk_media_flag(ids: List[int], column: str, value: bool):
    if column not in {"is_favorite", "is_hidden"}:
        raise ValueError("Unsupported media flag")

    unique_ids = list(dict.fromkeys(ids))
    updated = []
    missing = []
    conn = get_db_connection()
    try:
        for asset_id in unique_ids:
            cursor = conn.execute(
                f"UPDATE media_assets SET {column} = ? WHERE id = ?",
                (1 if value else 0, asset_id),
            )
            (updated if cursor.rowcount else missing).append(asset_id)
        conn.commit()
        return {"updated": updated, "missing": missing, column: bool(value)}
    finally:
        conn.close()


@app.put("/api/media/bulk/favorite")
def update_bulk_media_favorite(req: BulkFavoriteStateRequest):
    return _set_bulk_media_flag(req.ids, "is_favorite", req.is_favorite)


@app.put("/api/media/bulk/hidden")
def update_bulk_media_hidden(req: BulkHiddenStateRequest):
    return _set_bulk_media_flag(req.ids, "is_hidden", req.is_hidden)


@app.put("/api/media/{asset_id}/favorite")
def update_media_favorite(asset_id: int, req: FavoriteStateRequest):
    return _set_media_flag(asset_id, "is_favorite", req.is_favorite)


@app.put("/api/media/{asset_id}/hidden")
def update_media_hidden(asset_id: int, req: HiddenStateRequest):
    return _set_media_flag(asset_id, "is_hidden", req.is_hidden)

@app.put("/api/media/{asset_id}/tags")
def update_media_tags(asset_id: int, req: TagsRequest):
    normalized_tags = _normalize_taxonomy_tag_names(req.tags)

    conn = get_db_connection()
    try:
        cursor = conn.execute("SELECT id FROM media_assets WHERE id = ?", (asset_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Asset not found")

        # The caller owns validation; persistence is shared with automation so
        # path + tag changes can commit atomically in one transaction.
        replace_media_taxonomy_tags(conn, asset_id, normalized_tags)

        conn.commit()
        return {"message": "Success", "tags": normalized_tags}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

class GalleryPerformanceRecord(BaseModel):
    session_id: str
    session_name: str
    event: str
    timestamp: str
    metrics: Optional[Dict[str, Any]] = None
    context: Optional[Dict[str, Any]] = None

GALLERY_PERFORMANCE_LOG = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "data",
    "logs",
    "gallery-performance.jsonl"
)

@app.post("/api/diagnostics/gallery-performance")
def log_gallery_performance(req: GalleryPerformanceRecord):
    if req.event not in {"session_start", "sample", "session_end"}:
        raise HTTPException(status_code=400, detail="Invalid performance log event")

    os.makedirs(os.path.dirname(GALLERY_PERFORMANCE_LOG), exist_ok=True)
    record = req.dict()
    record["received_at"] = datetime.now().isoformat(timespec="milliseconds")
    with open(GALLERY_PERFORMANCE_LOG, "a", encoding="utf-8") as log_file:
        log_file.write(json.dumps(record, ensure_ascii=False) + "\n")
    return {"message": "Performance record logged"}

class SaveFilterRequest(BaseModel):
    name: str
    filter_data: dict

FILTER_KIND_PROFILE = "filter"
FILTER_KIND_SMART_COLLECTION = "smart_collection"

def _decode_filter_data(raw_value):
    try:
        value = json.loads(raw_value or "{}")
        return value if isinstance(value, dict) else {}
    except (TypeError, json.JSONDecodeError):
        return {}

def _saved_filter_payload(row):
    return {
        "id": row["id"],
        "name": row["name"],
        "filter_data": _decode_filter_data(row["filter_data"]),
        "created_at": row["created_at"],
    }

@app.get("/api/filters")
def get_saved_filters():
    conn = get_db_connection()
    cursor = conn.execute(
        "SELECT id, name, filter_data, created_at FROM saved_filters WHERE kind = ? ORDER BY name ASC",
        (FILTER_KIND_PROFILE,),
    )
    filters = [_saved_filter_payload(row) for row in cursor.fetchall()]
    conn.close()
    return {"filters": filters}

@app.post("/api/filters")
def save_filter(req: SaveFilterRequest):
    conn = get_db_connection()
    try:
        name = req.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Filter name cannot be empty")

        existing = conn.execute("SELECT id, kind FROM saved_filters WHERE name = ?", (name,)).fetchone()
        if existing and existing["kind"] != FILTER_KIND_PROFILE:
            raise HTTPException(status_code=409, detail="Name is already used by a smart collection")
        if existing:
            conn.execute(
                "UPDATE saved_filters SET filter_data = ? WHERE id = ?",
                (json.dumps(req.filter_data), existing["id"]),
            )
        else:
            conn.execute(
                "INSERT INTO saved_filters (name, filter_data, kind) VALUES (?, ?, ?)",
                (name, json.dumps(req.filter_data), FILTER_KIND_PROFILE),
            )
        conn.commit()
    finally:
        conn.close()
    return {"message": "Filter saved", "name": name}

@app.delete("/api/filters/{filter_id}")
def delete_filter(filter_id: int):
    conn = get_db_connection()
    conn.execute(
        "DELETE FROM saved_filters WHERE id = ? AND kind = ?",
        (filter_id, FILTER_KIND_PROFILE),
    )
    conn.commit()
    conn.close()
    return {"message": "Filter deleted"}

class SmartCollectionRequest(BaseModel):
    name: str
    filter_data: dict

class SmartCollectionUpdateRequest(BaseModel):
    name: Optional[str] = None
    filter_data: Optional[dict] = None

@app.get("/api/smart-collections")
def get_smart_collections():
    conn = get_db_connection()
    cursor = conn.execute(
        "SELECT id, name, filter_data, created_at FROM saved_filters WHERE kind = ? ORDER BY name ASC",
        (FILTER_KIND_SMART_COLLECTION,),
    )
    collections = [_saved_filter_payload(row) for row in cursor.fetchall()]
    conn.close()
    return {"collections": collections}

@app.post("/api/smart-collections")
def save_smart_collection(req: SmartCollectionRequest):
    conn = get_db_connection()
    try:
        name = req.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Smart collection name cannot be empty")

        existing = conn.execute("SELECT id, kind FROM saved_filters WHERE name = ?", (name,)).fetchone()
        if existing and existing["kind"] != FILTER_KIND_SMART_COLLECTION:
            raise HTTPException(status_code=409, detail="Name is already used by a saved filter")
        if existing:
            collection_id = existing["id"]
            conn.execute(
                "UPDATE saved_filters SET filter_data = ? WHERE id = ?",
                (json.dumps(req.filter_data), collection_id),
            )
        else:
            cursor = conn.execute(
                "INSERT INTO saved_filters (name, filter_data, kind) VALUES (?, ?, ?)",
                (name, json.dumps(req.filter_data), FILTER_KIND_SMART_COLLECTION),
            )
            collection_id = cursor.lastrowid
        conn.commit()
        return {"message": "Smart collection saved", "id": collection_id, "name": name}
    finally:
        conn.close()

@app.put("/api/smart-collections/{collection_id}")
def update_smart_collection(collection_id: int, req: SmartCollectionUpdateRequest):
    conn = get_db_connection()
    try:
        existing = conn.execute(
            "SELECT id, name FROM saved_filters WHERE id = ? AND kind = ?",
            (collection_id, FILTER_KIND_SMART_COLLECTION),
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Smart collection not found")

        assignments = []
        values = []
        if req.name is not None:
            name = req.name.strip()
            if not name:
                raise HTTPException(status_code=400, detail="Smart collection name cannot be empty")
            assignments.append("name = ?")
            values.append(name)
        if req.filter_data is not None:
            assignments.append("filter_data = ?")
            values.append(json.dumps(req.filter_data))

        if assignments:
            values.append(collection_id)
            try:
                conn.execute(f"UPDATE saved_filters SET {', '.join(assignments)} WHERE id = ?", values)
                conn.commit()
            except sqlite3.IntegrityError as exc:
                conn.rollback()
                raise HTTPException(status_code=409, detail="Name is already in use") from exc

        row = conn.execute(
            "SELECT id, name, filter_data, created_at FROM saved_filters WHERE id = ?",
            (collection_id,),
        ).fetchone()
        return _saved_filter_payload(row)
    finally:
        conn.close()

@app.delete("/api/smart-collections/{collection_id}")
def delete_smart_collection(collection_id: int):
    conn = get_db_connection()
    try:
        cursor = conn.execute(
            "DELETE FROM saved_filters WHERE id = ? AND kind = ?",
            (collection_id, FILTER_KIND_SMART_COLLECTION),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Smart collection not found")
        conn.commit()
        return {"message": "Smart collection deleted"}
    finally:
        conn.close()

# --- Video Markers Endpoints ---

_MARKER_THUMBNAILS_DIR = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "data", "marker_thumbnails"
)
os.makedirs(_MARKER_THUMBNAILS_DIR, exist_ok=True)


def _validate_marker_times(marker_type: str, start_time: float,
                           end_time: Optional[float], duration: Optional[float]):
    import math

    kind = (marker_type or "point").strip().lower()
    if kind not in {"point", "range"}:
        raise HTTPException(status_code=400, detail="marker_type must be 'point' or 'range'")
    if not math.isfinite(start_time) or start_time < 0:
        raise HTTPException(status_code=400, detail="Invalid marker start time")

    normalized_end = None
    if kind == "range":
        if end_time is None or not math.isfinite(end_time) or end_time <= start_time:
            raise HTTPException(status_code=400, detail="Range marker end must be after start")
        normalized_end = end_time

    if duration and duration > 0:
        tolerance = 0.25
        if start_time > duration + tolerance:
            raise HTTPException(status_code=400, detail="Marker starts after video duration")
        if normalized_end is not None and normalized_end > duration + tolerance:
            raise HTTPException(status_code=400, detail="Marker ends after video duration")
        start_time = min(start_time, duration)
        if normalized_end is not None:
            normalized_end = min(normalized_end, duration)

    return kind, start_time, normalized_end


def _decode_marker_thumbnail(data_url: Optional[str]):
    if not data_url:
        return None
    import base64
    import binascii

    prefix = "data:image/webp;base64,"
    if not data_url.startswith(prefix):
        raise HTTPException(status_code=400, detail="Marker thumbnail must be WebP")
    try:
        image_data = base64.b64decode(data_url[len(prefix):], validate=True)
    except (ValueError, binascii.Error) as error:
        raise HTTPException(status_code=400, detail="Invalid marker thumbnail") from error
    if len(image_data) > 1024 * 1024:
        raise HTTPException(status_code=400, detail="Marker thumbnail is too large")
    if len(image_data) < 12 or image_data[:4] != b"RIFF" or image_data[8:12] != b"WEBP":
        raise HTTPException(status_code=400, detail="Invalid WebP marker thumbnail")
    return image_data


class CreateMarker(BaseModel):
    title: str = "Marker"
    start_time: float
    end_time: Optional[float] = None
    marker_type: str = "point"
    thumbnail_base64: Optional[str] = None


class UpdateMarker(BaseModel):
    title: Optional[str] = None
    start_time: Optional[float] = None
    end_time: Optional[float] = None
    marker_type: Optional[str] = None


@app.get("/api/media/{media_id}/markers")
def get_video_markers(media_id: int):
    conn = get_db_connection()
    try:
        rows = conn.execute('''
            SELECT id, media_id, title, start_time, end_time, marker_type,
                   thumbnail_path, created_at
            FROM video_markers
            WHERE media_id = ?
            ORDER BY start_time ASC, id ASC
        ''', (media_id,)).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


@app.post("/api/media/{media_id}/markers")
def create_video_marker(media_id: int, marker: CreateMarker):
    image_data = _decode_marker_thumbnail(marker.thumbnail_base64)
    conn = get_db_connection()
    try:
        media_row = conn.execute(
            "SELECT file_type, duration FROM media_assets WHERE id = ?", (media_id,)
        ).fetchone()
        if not media_row:
            raise HTTPException(status_code=404, detail="Media not found")
        if media_row["file_type"] != "video":
            raise HTTPException(status_code=400, detail="Markers are only supported for videos")

        marker_type, start_time, end_time = _validate_marker_times(
            marker.marker_type, marker.start_time, marker.end_time, media_row["duration"]
        )
        title = marker.title.strip() or "Marker"
        cursor = conn.execute('''
            INSERT INTO video_markers (media_id, title, start_time, end_time, marker_type)
            VALUES (?, ?, ?, ?, ?)
        ''', (media_id, title, start_time, end_time, marker_type))
        marker_id = cursor.lastrowid

        if image_data:
            thumbnail_path = os.path.join(_MARKER_THUMBNAILS_DIR, f"marker_{marker_id}.webp")
            try:
                with open(thumbnail_path, "wb") as handle:
                    handle.write(image_data)
                conn.execute(
                    "UPDATE video_markers SET thumbnail_path = ? WHERE id = ?",
                    (thumbnail_path, marker_id),
                )
            except OSError as error:
                print(f"Failed to save marker thumbnail: {error}")

        conn.commit()
        return {"message": "Marker created", "id": marker_id}
    finally:
        conn.close()


@app.get("/api/markers/{marker_id}/thumbnail")
def serve_marker_thumbnail(marker_id: int):
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT thumbnail_path FROM video_markers WHERE id = ?", (marker_id,)
        ).fetchone()
    finally:
        conn.close()
    if not row or not row["thumbnail_path"] or not os.path.isfile(row["thumbnail_path"]):
        raise HTTPException(status_code=404, detail="Marker thumbnail not found")
    return FileResponse(
        row["thumbnail_path"], media_type="image/webp", headers={"Cache-Control": "no-cache"}
    )


@app.put("/api/markers/{marker_id}")
def update_video_marker(marker_id: int, marker: UpdateMarker):
    conn = get_db_connection()
    try:
        row = conn.execute('''
            SELECT vm.title, vm.start_time, vm.end_time, vm.marker_type, ma.duration
            FROM video_markers vm
            JOIN media_assets ma ON ma.id = vm.media_id
            WHERE vm.id = ?
        ''', (marker_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Marker not found")

        provided = marker.model_fields_set
        title = marker.title.strip() if "title" in provided and marker.title is not None else row["title"]
        title = title or "Marker"
        start_time = marker.start_time if "start_time" in provided else row["start_time"]
        end_time = marker.end_time if "end_time" in provided else row["end_time"]
        marker_type = marker.marker_type if "marker_type" in provided and marker.marker_type is not None else row["marker_type"]
        marker_type, start_time, end_time = _validate_marker_times(
            marker_type, start_time, end_time, row["duration"]
        )

        conn.execute('''
            UPDATE video_markers
            SET title = ?, start_time = ?, end_time = ?, marker_type = ?
            WHERE id = ?
        ''', (title, start_time, end_time, marker_type, marker_id))
        conn.commit()
        return {"message": "Marker updated"}
    finally:
        conn.close()


@app.delete("/api/markers/{marker_id}")
def delete_video_marker(marker_id: int):
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT thumbnail_path FROM video_markers WHERE id = ?", (marker_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Marker not found")
        conn.execute("DELETE FROM video_markers WHERE id = ?", (marker_id,))
        conn.commit()
    finally:
        conn.close()

    if row["thumbnail_path"]:
        try:
            os.remove(row["thumbnail_path"])
        except OSError:
            pass
    return {"message": "Marker deleted"}


# ==========================================
# CHARACTERS & RELATED APIs
# ==========================================

class CustomFieldsRequest(BaseModel):
    custom_fields: dict


CUSTOM_FIELD_TYPES = {"text", "number", "boolean", "date", "url"}


def _normalize_custom_fields_payload(fields: Dict[str, Any]) -> Dict[str, Any]:
    normalized: Dict[str, Any] = {}
    for raw_key, raw_value in (fields or {}).items():
        key = str(raw_key).strip()
        if not key:
            raise HTTPException(status_code=400, detail="Custom field names cannot be blank")

        # Legacy custom fields are primitive JSON values. Keep accepting those
        # unchanged, while typed fields use {type, value} envelopes.
        if not isinstance(raw_value, dict) or not ({"type", "value"} & set(raw_value.keys())):
            normalized[key] = raw_value
            continue

        field_type = str(raw_value.get("type") or "text").strip().lower()
        if field_type not in CUSTOM_FIELD_TYPES:
            raise HTTPException(status_code=400, detail=f"Unsupported custom field type: {field_type}")

        value = raw_value.get("value")
        if field_type == "number":
            if value in (None, ""):
                value = None
            elif isinstance(value, bool):
                raise HTTPException(status_code=400, detail=f"Custom field '{key}' must be a number")
            else:
                try:
                    numeric = float(value)
                except (TypeError, ValueError) as error:
                    raise HTTPException(status_code=400, detail=f"Custom field '{key}' must be a number") from error
                value = int(numeric) if numeric.is_integer() else numeric
        elif field_type == "boolean":
            if isinstance(value, bool):
                pass
            elif isinstance(value, str) and value.strip().lower() in {"true", "false"}:
                value = value.strip().lower() == "true"
            else:
                raise HTTPException(status_code=400, detail=f"Custom field '{key}' must be true or false")
        else:
            value = "" if value is None else str(value)

        normalized[key] = {"type": field_type, "value": value}

    return normalized

@app.put("/api/media/{asset_id}/custom_fields")
def update_media_custom_fields(asset_id: int, req: CustomFieldsRequest):
    normalized_fields = _normalize_custom_fields_payload(req.custom_fields)
    conn = get_db_connection()
    cursor = conn.execute("SELECT id FROM media_assets WHERE id = ?", (asset_id,))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="Asset not found")
        
    conn.execute("UPDATE media_assets SET custom_fields = ? WHERE id = ?", (json.dumps(normalized_fields), asset_id))
    conn.commit()
    conn.close()
    return {"message": "Custom fields updated"}


@app.put("/api/media/bulk/metadata")
def update_bulk_media_metadata(req: BulkMetadataRequest):
    unique_ids = list(dict.fromkeys(req.ids))
    if not unique_ids:
        raise HTTPException(status_code=400, detail="Select at least one media item")

    tags_add = list(dict.fromkeys(tag.strip() for tag in req.tags_add if tag.strip()))
    tags_remove = list(dict.fromkeys(tag.strip() for tag in req.tags_remove if tag.strip()))
    for tag_name in [*tags_add, *tags_remove]:
        _ensure_taxonomy_tag_name(tag_name)

    custom_fields = _normalize_custom_fields_payload(req.custom_fields)
    custom_fields_remove = list(dict.fromkeys(str(key).strip() for key in req.custom_fields_remove if str(key).strip()))

    conn = get_db_connection()
    try:
        placeholders = ",".join("?" for _ in unique_ids)
        rows = conn.execute(
            f"SELECT id, custom_fields FROM media_assets WHERE id IN ({placeholders})",
            unique_ids,
        ).fetchall()
        existing = {row["id"]: row for row in rows}
        updated = [asset_id for asset_id in unique_ids if asset_id in existing]
        missing = [asset_id for asset_id in unique_ids if asset_id not in existing]

        album_id = None
        if req.album_name is not None:
            album_name = req.album_name.strip()
            if album_name:
                album_row = conn.execute("SELECT id FROM albums WHERE name = ?", (album_name,)).fetchone()
                if album_row:
                    album_id = album_row["id"]
                    conn.execute("UPDATE albums SET is_active = 1 WHERE id = ?", (album_id,))
                else:
                    album_id = conn.execute(
                        "INSERT INTO albums (name, is_active) VALUES (?, 1)",
                        (album_name,),
                    ).lastrowid

        studio_id = None
        if req.studio_name is not None:
            studio_name = req.studio_name.strip()
            if studio_name:
                studio_row = conn.execute("SELECT id FROM studios WHERE name = ?", (studio_name,)).fetchone()
                if studio_row:
                    studio_id = studio_row["id"]
                    conn.execute("UPDATE studios SET is_active = 1 WHERE id = ?", (studio_id,))
                else:
                    studio_id = conn.execute(
                        "INSERT INTO studios (name, is_active) VALUES (?, 1)",
                        (studio_name,),
                    ).lastrowid

        tag_ids_add: Dict[str, int] = {}
        for tag_name in tags_add:
            row = conn.execute("SELECT id FROM tags WHERE name = ?", (tag_name,)).fetchone()
            if row:
                tag_id = row["id"]
                conn.execute("UPDATE tags SET is_active = 1 WHERE id = ?", (tag_id,))
            else:
                tag_id = conn.execute(
                    "INSERT INTO tags (name, is_active) VALUES (?, 1)",
                    (tag_name,),
                ).lastrowid
            tag_ids_add[tag_name] = tag_id

        tag_ids_remove: Dict[str, int] = {}
        for tag_name in tags_remove:
            row = conn.execute("SELECT id FROM tags WHERE name = ?", (tag_name,)).fetchone()
            if row:
                tag_ids_remove[tag_name] = row["id"]

        for asset_id in updated:
            assignments = []
            values: List[Any] = []
            if req.album_name is not None:
                assignments.append("album_id = ?")
                values.append(album_id)
            if req.studio_name is not None:
                assignments.append("studio_id = ?")
                values.append(studio_id)
            if req.rating is not None:
                assignments.append("rating = ?")
                values.append(req.rating)
            if req.is_favorite is not None:
                assignments.append("is_favorite = ?")
                values.append(1 if req.is_favorite else 0)
            if req.is_hidden is not None:
                assignments.append("is_hidden = ?")
                values.append(1 if req.is_hidden else 0)

            if custom_fields or custom_fields_remove:
                try:
                    current_fields = json.loads(existing[asset_id]["custom_fields"] or "{}")
                    if not isinstance(current_fields, dict):
                        current_fields = {}
                except (TypeError, json.JSONDecodeError):
                    current_fields = {}
                for key in custom_fields_remove:
                    current_fields.pop(key, None)
                current_fields.update(custom_fields)
                assignments.append("custom_fields = ?")
                values.append(json.dumps(current_fields))

            if assignments:
                values.append(asset_id)
                conn.execute(
                    f"UPDATE media_assets SET {', '.join(assignments)} WHERE id = ?",
                    values,
                )

            for tag_id in tag_ids_remove.values():
                conn.execute(
                    "DELETE FROM media_tags WHERE media_id = ? AND tag_id = ?",
                    (asset_id, tag_id),
                )
            for tag_id in tag_ids_add.values():
                conn.execute(
                    "INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)",
                    (asset_id, tag_id),
                )

        conn.commit()
        return {
            "updated": updated,
            "missing": missing,
            "count": len(updated),
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.get("/api/media/{asset_id}/related")
def get_related_media(asset_id: int, include_hidden: bool = False):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # Simple recommendation scoring:
        # +5 points for shared character
        # +2 points for shared tag
        # +1 point for shared album
        #
        # SQLite does not allow HAVING on this non-aggregate SELECT, so score in
        # an inner query and filter it in the outer SELECT instead.
        hidden_filter = "" if include_hidden else """
              AND COALESCE(m.is_hidden, 0) = 0
              AND NOT EXISTS (
                  SELECT 1
                  FROM media_tags hidden_mt
                  JOIN tags hidden_t ON hidden_t.id = hidden_mt.tag_id
                  WHERE hidden_mt.media_id = m.id
                    AND hidden_t.is_active = 1
                    AND UPPER(hidden_t.name) = 'HIDDEN'
              )
        """
        query = f"""
        WITH Target_Chars AS (SELECT character_id FROM character_media WHERE media_asset_id = ?),
             Target_Tags AS (SELECT tag_id FROM media_tags WHERE media_id = ?),
             Target_Album AS (SELECT album_id FROM media_assets WHERE id = ?)
        SELECT *
        FROM (
            SELECT m.*,
                   a.name AS album_name,
                   (SELECT json_group_array(t.name)
                    FROM media_tags mt
                    JOIN tags t ON mt.tag_id = t.id
                    WHERE mt.media_id = m.id AND t.is_active = 1) AS tag_list,
                   (SELECT json_group_array(c.name)
                    FROM character_media cm_all
                    JOIN characters c ON cm_all.character_id = c.id
                    WHERE cm_all.media_asset_id = m.id) AS character_list,
                   (SELECT COUNT(*) FROM character_media cm WHERE cm.media_asset_id = m.id AND cm.character_id IN Target_Chars) * 5 +
                   (SELECT COUNT(*) FROM media_tags mt WHERE mt.media_id = m.id AND mt.tag_id IN Target_Tags) * 2 +
                   CASE WHEN m.album_id = (SELECT album_id FROM Target_Album) AND m.album_id IS NOT NULL THEN 1 ELSE 0 END AS match_score
             FROM media_assets m
             LEFT JOIN albums a ON a.id = m.album_id
             WHERE m.id != ?
              {hidden_filter}
        ) AS scored
        WHERE match_score > 0
        ORDER BY match_score DESC, created_at DESC
        LIMIT 20
        """
        cursor.execute(query, (asset_id, asset_id, asset_id, asset_id))
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()

HOME_BACKGROUND_DIR = os.path.join("data", "home_backgrounds")
HOME_BACKGROUND_MAX_BYTES = 1024 * 1024 * 1024
HOME_BACKGROUND_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".jfif", ".png", ".gif", ".webp", ".avif", ".bmp"}
HOME_BACKGROUND_VIDEO_EXTENSIONS = {".mp4", ".webm", ".mkv", ".mov", ".avi", ".m4v"}


def _home_background_type(filename: str, content_type: Optional[str] = None):
    extension = os.path.splitext(filename or "")[1].lower()
    media_type = (content_type or "").split(";", 1)[0].strip().lower()
    if extension in HOME_BACKGROUND_VIDEO_EXTENSIONS or media_type.startswith("video/"):
        return "video"
    if extension in HOME_BACKGROUND_IMAGE_EXTENSIONS or media_type.startswith("image/"):
        return "gif"
    raise HTTPException(status_code=400, detail="Background must be a supported image, GIF, or video")


def _home_background_target(filename: str, content_type: Optional[str] = None):
    extension = os.path.splitext(filename or "")[1].lower()
    if extension not in HOME_BACKGROUND_IMAGE_EXTENSIONS | HOME_BACKGROUND_VIDEO_EXTENSIONS:
        guessed = mimetypes.guess_extension((content_type or "").split(";", 1)[0].strip().lower()) or ""
        extension = guessed if guessed in HOME_BACKGROUND_IMAGE_EXTENSIONS | HOME_BACKGROUND_VIDEO_EXTENSIONS else ""
    if not extension:
        raise HTTPException(status_code=400, detail="Could not determine the background file type")
    os.makedirs(HOME_BACKGROUND_DIR, exist_ok=True)
    return os.path.join(HOME_BACKGROUND_DIR, f"{uuid.uuid4().hex}{extension}")


@app.post("/api/home/background/import-file")
async def import_home_background_file(file: UploadFile = File(...)):
    source_name = os.path.basename(file.filename or "background")
    background_type = _home_background_type(source_name, file.content_type)
    file_path = _home_background_target(source_name, file.content_type)
    size = 0
    try:
        with open(file_path, "wb") as buffer:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > HOME_BACKGROUND_MAX_BYTES:
                    raise HTTPException(status_code=413, detail="Background file is larger than 1 GB")
                buffer.write(chunk)
    except Exception:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise
    return {
        "message": "Success",
        "file_path": file_path,
        "file_name": source_name,
        "background_type": background_type,
        "size": size,
    }


class HomeBackgroundUrlRequest(BaseModel):
    url: str = Field(min_length=8, max_length=4096)


@app.post("/api/home/background/import-url")
def import_home_background_url(request: HomeBackgroundUrlRequest):
    parsed = urllib.parse.urlparse(request.url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Background URL must use http or https")

    remote_request = urllib.request.Request(
        request.url,
        headers={"User-Agent": "Mozilla/5.0 My-Space-Background/1.0", "Accept": "image/*,video/*,*/*;q=0.5"},
    )
    try:
        with urllib.request.urlopen(remote_request, timeout=30) as response:
            content_type = response.headers.get("Content-Type", "")
            declared_size = response.headers.get("Content-Length")
            if declared_size and int(declared_size) > HOME_BACKGROUND_MAX_BYTES:
                raise HTTPException(status_code=413, detail="Remote background is larger than 1 GB")
            source_name = os.path.basename(urllib.parse.unquote(parsed.path)) or "remote-background"
            background_type = _home_background_type(source_name, content_type)
            file_path = _home_background_target(source_name, content_type)
            size = 0
            try:
                with open(file_path, "wb") as buffer:
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        size += len(chunk)
                        if size > HOME_BACKGROUND_MAX_BYTES:
                            raise HTTPException(status_code=413, detail="Remote background is larger than 1 GB")
                        buffer.write(chunk)
            except Exception:
                if os.path.exists(file_path):
                    os.remove(file_path)
                raise
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to download background: {exc}") from exc

    return {
        "message": "Success",
        "file_path": file_path,
        "file_name": source_name,
        "background_type": background_type,
        "size": size,
        "source_url": request.url,
    }


@app.post("/api/upload_asset")
async def upload_asset(file: UploadFile = File(...)):
    # Specialized avatar/banner upload path. Keep the upload bounded and validate
    # the actual image bytes before adding anything to the media catalog.
    upload_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "avatars")
    os.makedirs(upload_dir, exist_ok=True)
    max_bytes = 25 * 1024 * 1024
    temp_path = os.path.join(upload_dir, f".{uuid.uuid4().hex}.upload")
    size_bytes = 0
    try:
        with open(temp_path, "wb") as buffer:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size_bytes += len(chunk)
                if size_bytes > max_bytes:
                    raise HTTPException(status_code=413, detail="Artwork is larger than 25 MB")
                buffer.write(chunk)
    except Exception:
        if os.path.exists(temp_path):
            os.remove(temp_path)
        raise

    from PIL import Image
    try:
        with Image.open(temp_path) as img:
            w, h = img.size
            image_format = (img.format or "").upper()
            img.verify()
    except Exception as exc:
        if os.path.exists(temp_path):
            os.remove(temp_path)
        raise HTTPException(status_code=400, detail="Artwork is not a supported image") from exc

    extension_by_format = {
        "JPEG": ".jpg",
        "PNG": ".png",
        "WEBP": ".webp",
        "GIF": ".gif",
        "AVIF": ".avif",
        "BMP": ".bmp",
    }
    extension = extension_by_format.get(image_format)
    if not extension:
        if os.path.exists(temp_path):
            os.remove(temp_path)
        raise HTTPException(status_code=400, detail="Artwork image format is not supported")
    file_path = os.path.join(upload_dir, f"{uuid.uuid4().hex}{extension}")
    os.replace(temp_path, file_path)

    # Register as hidden media asset
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO media_assets (file_path, file_type, file_name, is_hidden, width, height, size)
            VALUES (?, ?, ?, 1, ?, ?, ?)
        """, (file_path, "image", os.path.basename(file.filename or f"artwork{extension}"), w, h, size_bytes))
        asset_id = cursor.lastrowid
        update_media_derivative_state(conn, asset_id, source_available=1)
        conn.commit()
    except Exception:
        conn.rollback()
        try:
            os.remove(file_path)
        except OSError:
            pass
        raise
    finally:
        conn.close()
    try:
        thumb_path = thumbnail_cache_path(asset_id, file_path)
        if generate_image_thumbnail(file_path, thumb_path) and os.path.exists(thumb_path):
            tconn = get_db_connection()
            try:
                update_media_derivative_state(
                    tconn, asset_id, thumbnail_version=derivative_version(thumb_path), source_available=1
                )
                tconn.commit()
            finally:
                tconn.close()
    except Exception as exc:
        # Thumbnail generation is derivative work. The validated artwork and DB
        # row are already durable, so a cache failure must not turn the upload
        # into an apparent failed transaction for the user.
        print(f"Artwork thumbnail generation failed for asset {asset_id}: {exc}")
    
    return {"message": "Success", "asset_id": asset_id, "file_path": file_path}


class RemoteAssetImportRequest(BaseModel):
    url: str = Field(min_length=8, max_length=4096)


@app.post("/api/import_asset_url")
def import_asset_url(request: RemoteAssetImportRequest):
    parsed = urllib.parse.urlparse(request.url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Remote artwork URL must use http or https")

    max_bytes = 25 * 1024 * 1024
    remote_request = urllib.request.Request(
        request.url,
        headers={
            "User-Agent": "Mozilla/5.0 My-Space-Metadata/0.1",
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(remote_request, timeout=20) as response:
            declared_size = response.headers.get("Content-Length")
            if declared_size and int(declared_size) > max_bytes:
                raise HTTPException(status_code=413, detail="Remote artwork is larger than 25 MB")
            image_bytes = response.read(max_bytes + 1)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to download remote artwork: {exc}") from exc

    if len(image_bytes) > max_bytes:
        raise HTTPException(status_code=413, detail="Remote artwork is larger than 25 MB")

    from PIL import Image
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            width, height = image.size
            image_format = (image.format or "").upper()
            image.verify()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Remote artwork is not a supported image") from exc

    extension_by_format = {
        "JPEG": ".jpg",
        "PNG": ".png",
        "WEBP": ".webp",
        "GIF": ".gif",
        "AVIF": ".avif",
        "BMP": ".bmp",
    }
    extension = extension_by_format.get(image_format, ".img")
    source_name = os.path.basename(urllib.parse.unquote(parsed.path)) or f"scraped-portrait{extension}"
    if not os.path.splitext(source_name)[1]:
        source_name += extension

    upload_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "avatars")
    os.makedirs(upload_dir, exist_ok=True)
    file_path = os.path.join(upload_dir, f"{uuid.uuid4().hex}{extension}")
    with open(file_path, "wb") as buffer:
        buffer.write(image_bytes)

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO media_assets (file_path, file_type, file_name, is_hidden, width, height, size)
            VALUES (?, ?, ?, 1, ?, ?, ?)
        """, (file_path, "image", source_name, width, height, len(image_bytes)))
        asset_id = cursor.lastrowid
        update_media_derivative_state(conn, asset_id, source_available=1)
        conn.commit()
    finally:
        conn.close()

    thumb_path = thumbnail_cache_path(asset_id, file_path)
    if generate_image_thumbnail(file_path, thumb_path) and os.path.exists(thumb_path):
        tconn = get_db_connection()
        try:
            update_media_derivative_state(
                tconn, asset_id, thumbnail_version=derivative_version(thumb_path), source_available=1
            )
            tconn.commit()
        finally:
            tconn.close()

    return {"message": "Success", "asset_id": asset_id, "file_path": file_path}

# ==========================================


class CommunityPluginInstallRequest(BaseModel):
    package_id: str = Field(min_length=1, max_length=200)
    channel: str = "develop"


class PluginEnabledRequest(BaseModel):
    enabled: bool


class PerformerMetadataSearchRequest(BaseModel):
    provider_id: str = Field(min_length=1, max_length=240)
    query: str = Field(min_length=1, max_length=200)


class PerformerMetadataDetailsRequest(BaseModel):
    provider_id: str = Field(min_length=1, max_length=240)
    candidate: Dict[str, Any]


class PerformerMetadataImportRequest(BaseModel):
    provider_id: str = Field(min_length=1, max_length=240)
    candidate: Dict[str, Any]
    character_id: Optional[int] = None
    fields: List[str] = Field(default_factory=lambda: [
        "name", "alias", "gender", "nationality", "bio", "metadata"
    ])


def _metadata_error(exc: Exception):
    if isinstance(exc, MetadataPluginError):
        raise HTTPException(status_code=400, detail=str(exc))
    raise exc


def _metadata_scraper(provider_id: str) -> StashCommunityScraper:
    plugin = metadata_plugins.get(provider_id)
    if not plugin.get("enabled"):
        raise MetadataPluginError("Metadata provider is disabled")
    if plugin.get("category") != "metadata.scraper":
        raise MetadataPluginError("Plugin is not a metadata scraper")
    if plugin.get("provider_type") != "stash-community":
        raise MetadataPluginError("Unsupported metadata provider type")
    return StashCommunityScraper(plugin)


def _save_character_external_identity(
    conn,
    character_id: int,
    provider_id: str,
    candidate: Dict[str, Any],
):
    external_id = candidate.get("external_id")
    source_url = candidate.get("source_url")
    if external_id:
        conflict = conn.execute(
            """
            SELECT character_id FROM character_external_identities
            WHERE provider_id = ? AND external_id = ? AND character_id != ?
            """,
            (provider_id, str(external_id), character_id),
        ).fetchone()
        if conflict:
            raise HTTPException(
                status_code=409,
                detail="This provider identity is already linked to another character",
            )
    conn.execute(
        """
        INSERT INTO character_external_identities
            (character_id, provider_id, external_id, source_url, metadata_json, last_synced_at)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(character_id, provider_id) DO UPDATE SET
            external_id=excluded.external_id,
            source_url=excluded.source_url,
            metadata_json=excluded.metadata_json,
            last_synced_at=CURRENT_TIMESTAMP
        """,
        (
            character_id,
            provider_id,
            str(external_id) if external_id else None,
            str(source_url) if source_url else None,
            json.dumps(candidate, ensure_ascii=False),
        ),
    )


def _character_payload_from_metadata(
    candidate: Dict[str, Any],
    fields: List[str],
    current: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    selected = set(fields or [])
    payload: Dict[str, Any] = {}
    if "name" in selected and candidate.get("name"):
        payload["name"] = candidate["name"]
    if "alias" in selected:
        aliases = candidate.get("aliases") or []
        if aliases:
            payload["alias"] = aliases[0]
    if "gender" in selected and candidate.get("gender"):
        payload["gender"] = candidate["gender"]
    if "nationality" in selected and candidate.get("country"):
        payload["nationality"] = candidate["country"]
    if "bio" in selected and candidate.get("details"):
        payload["bio"] = candidate["details"]
    metadata_fields = metadata_custom_fields(candidate)
    selected_metadata_keys = {
        field.split(".", 1)[1]
        for field in selected
        if field.startswith("metadata.") and "." in field
    }
    if "metadata" in selected or selected_metadata_keys:
        existing: Dict[str, Any] = {}
        if current:
            try:
                existing = json.loads(current.get("custom_fields") or "{}")
            except (TypeError, json.JSONDecodeError):
                existing = {}
        if "metadata" in selected:
            existing.update(metadata_fields)
        else:
            existing.update({
                key: value for key, value in metadata_fields.items()
                if key in selected_metadata_keys
            })
        payload["custom_fields"] = json.dumps(existing, ensure_ascii=False)
    return payload


@app.get("/api/plugins")
def list_plugins():
    return metadata_plugins.list()


@app.get("/api/plugins/community/packages")
def list_community_plugin_packages(
    channel: str = "develop",
    query: str = "",
    offset: int = 0,
    limit: int = 50,
):
    try:
        page = metadata_plugins.community_catalog(
            channel=channel,
            query=query,
            offset=offset,
            limit=limit,
        )
        return {"source": COMMUNITY_SOURCES.get(channel), **page}
    except Exception as exc:
        _metadata_error(exc)


@app.post("/api/plugins/community/install")
def install_community_plugin(request: CommunityPluginInstallRequest):
    try:
        return metadata_plugins.install_community(request.package_id, request.channel)
    except Exception as exc:
        _metadata_error(exc)


@app.put("/api/plugins/{plugin_id}/enabled")
def set_plugin_enabled(plugin_id: str, request: PluginEnabledRequest):
    try:
        return metadata_plugins.set_enabled(plugin_id, request.enabled)
    except Exception as exc:
        _metadata_error(exc)


@app.get("/api/metadata/providers")
def list_metadata_providers():
    providers = []
    for plugin in metadata_plugins.list(category="metadata.scraper"):
        manifest = plugin.get("manifest") or {}
        capabilities = manifest.get("capabilities") or []
        capability_actions = manifest.get("capability_actions") or {}
        search_actions = capability_actions.get("character.metadata.search") or manifest.get("actions") or []
        providers.append({
            "id": plugin["id"],
            "name": plugin["name"],
            "version": plugin.get("version"),
            "enabled": plugin.get("enabled", False),
            "provider_type": plugin.get("provider_type"),
            "capabilities": capabilities,
            "permissions": manifest.get("permissions") or [],
            "actions": manifest.get("actions") or [],
            "content_types": manifest.get("content_types") or [],
            "compatibility": manifest.get("compatibility") or {},
            "source": manifest.get("source") or {},
            "usable_for_character_search": (
                plugin.get("enabled", False)
                and "character.metadata.search" in capabilities
                and any(action in {"scrapeJson", "scrapeXPath", "script"} for action in search_actions)
            ),
        })
    return providers


@app.get("/api/metadata/community/providers")
def list_community_metadata_providers(
    channel: str = "develop",
    query: str = "",
    offset: int = 0,
    limit: int = 300,
):
    try:
        page = metadata_plugins.community_character_providers(
            channel=channel,
            query=query,
            offset=offset,
            limit=limit,
        )
        installed_plugins = metadata_plugins.list(category="metadata.scraper")
        installed_by_package = {
            str((plugin.get("manifest") or {}).get("source", {}).get("package_id") or "").casefold(): plugin
            for plugin in installed_plugins
            if (plugin.get("manifest") or {}).get("source", {}).get("package_id")
        }
        providers = []
        for item in page["providers"]:
            installed = installed_by_package.get(item["id"].casefold())
            providers.append({
                **item,
                "package_id": item["id"],
                "provider_id": installed["id"] if installed else f"stash-community.{item['id']}",
                "installed": bool(installed),
                "enabled": bool(installed and installed.get("enabled")),
                "installed_version": installed.get("version") if installed else None,
            })
        return {**page, "providers": providers}
    except Exception as exc:
        _metadata_error(exc)


@app.post("/api/metadata/performers/search")
def search_performer_metadata(request: PerformerMetadataSearchRequest):
    try:
        scraper = _metadata_scraper(request.provider_id)
        return {"results": scraper.search(request.query)}
    except Exception as exc:
        _metadata_error(exc)


@app.post("/api/metadata/performers/details")
def get_performer_metadata_details(request: PerformerMetadataDetailsRequest):
    try:
        scraper = _metadata_scraper(request.provider_id)
        return scraper.details(request.candidate)
    except Exception as exc:
        _metadata_error(exc)


@app.post("/api/metadata/performers/import")
def import_performer_metadata(request: PerformerMetadataImportRequest):
    candidate = dict(request.candidate or {})
    if candidate.get("provider_id") and candidate.get("provider_id") != request.provider_id:
        raise HTTPException(status_code=400, detail="Candidate provider does not match the selected provider")

    try:
        _metadata_scraper(request.provider_id)
    except Exception as exc:
        _metadata_error(exc)

    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if request.character_id is None:
            payload = _character_payload_from_metadata(candidate, request.fields)
            if not payload.get("name"):
                raise HTTPException(status_code=400, detail="A scraped name is required to create a character")
            payload.setdefault("tags", "[]")
            payload.setdefault("custom_fields", "{}")
            character_id = _create_character_record(conn, CharacterCreate(**payload))
            action = "created"
        else:
            current = _get_character_record(conn, request.character_id)
            payload = _character_payload_from_metadata(candidate, request.fields, current=current)
            if payload:
                _update_character_record(conn, request.character_id, payload)
            character_id = request.character_id
            action = "updated"

        _save_character_external_identity(conn, character_id, request.provider_id, candidate)
        character = _get_character_record(conn, character_id)
        conn.commit()
        return {
            "message": f"Character {action} from metadata provider",
            "action": action,
            "character_id": character_id,
            "character": character,
        }
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Metadata import could not be persisted") from exc
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/external_identities")
def get_character_external_identities(char_id: int):
    conn = get_db_connection()
    try:
        _get_character_record(conn, char_id)
        rows = conn.execute(
            """
            SELECT provider_id, external_id, source_url, last_synced_at
            FROM character_external_identities
            WHERE character_id = ?
            ORDER BY last_synced_at DESC
            """,
            (char_id,),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


# ==========================================

CHARACTER_MUTABLE_FIELDS = {
    'name', 'alias', 'bio', 'age', 'nationality', 'gender', 'race',
    'avatar_id', 'banner_id', 'rating', 'tags', 'custom_fields', 'root_folder',
    'favorite', 'hidden', 'archived'
}


class CharacterCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    alias: Optional[str] = None
    bio: Optional[str] = None
    age: Optional[int] = Field(default=None, ge=0)
    nationality: Optional[str] = None
    gender: Optional[str] = None
    race: Optional[str] = None
    avatar_id: Optional[int] = None
    banner_id: Optional[int] = None
    rating: int = Field(default=0, ge=0, le=5)
    tags: str = '[]'
    custom_fields: str = '{}'
    root_folder: Optional[str] = None
    favorite: bool = False
    hidden: bool = False
    archived: bool = False


def _normalize_character_name(name: Any) -> str:
    normalized = str(name or '').strip()
    if not normalized:
        raise HTTPException(status_code=400, detail="Character name is required")
    if len(normalized) > 200:
        raise HTTPException(status_code=400, detail="Character name is too long")
    return normalized


def _ensure_unique_character_name(cursor, name: str, exclude_id: Optional[int] = None):
    if exclude_id is None:
        cursor.execute("SELECT id FROM characters WHERE name = ? COLLATE NOCASE", (name,))
    else:
        cursor.execute("SELECT id FROM characters WHERE name = ? COLLATE NOCASE AND id != ?", (name, exclude_id))
    if cursor.fetchone():
        raise HTTPException(status_code=409, detail="A character with this name already exists")


def _validate_character_media_reference(cursor, field_name: str, media_id: Optional[int]):
    if media_id is None:
        return
    cursor.execute("SELECT file_type FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=400, detail=f"{field_name} media asset does not exist")
    if row['file_type'] != 'image':
        raise HTTPException(status_code=400, detail=f"{field_name} must reference an image")


def _validate_character_json(field_name: str, value: Any, expected_type):
    if value is None:
        return
    try:
        parsed = json.loads(value) if isinstance(value, str) else value
    except (TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail=f"{field_name} must be valid JSON")
    if not isinstance(parsed, expected_type):
        expected_name = 'array' if expected_type is list else 'object'
        raise HTTPException(status_code=400, detail=f"{field_name} must be a JSON {expected_name}")


def _get_character_record(conn, char_id: int) -> Dict[str, Any]:
    row = conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Character not found")
    return dict(row)


def _create_character_record(conn, char: CharacterCreate) -> int:
    cursor = conn.cursor()
    name = _normalize_character_name(char.name)
    _ensure_unique_character_name(cursor, name)
    _validate_character_media_reference(cursor, 'avatar_id', char.avatar_id)
    _validate_character_media_reference(cursor, 'banner_id', char.banner_id)
    _validate_character_json('tags', char.tags, list)
    _validate_character_json('custom_fields', char.custom_fields, dict)

    cursor.execute("""
        INSERT INTO characters (
            name, alias, bio, age, nationality, gender, race,
            avatar_id, banner_id, rating, tags, custom_fields, root_folder,
            favorite, hidden, archived, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    """, (
        name, char.alias, char.bio, char.age, char.nationality, char.gender, char.race,
        char.avatar_id, char.banner_id, char.rating, char.tags, char.custom_fields, char.root_folder,
        int(char.favorite), int(char.hidden), int(char.archived)
    ))
    return int(cursor.lastrowid)


def _update_character_record(conn, char_id: int, updates: Dict[str, Any]) -> Dict[str, str]:
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
    if not cursor.fetchone():
        raise HTTPException(status_code=404, detail="Character not found")

    unknown_fields = sorted(set(updates) - CHARACTER_MUTABLE_FIELDS)
    if unknown_fields:
        raise HTTPException(status_code=400, detail=f"Unsupported character fields: {', '.join(unknown_fields)}")
    if not updates:
        return {"message": "No changes"}

    normalized = dict(updates)
    if 'name' in normalized:
        normalized['name'] = _normalize_character_name(normalized['name'])
        _ensure_unique_character_name(cursor, normalized['name'], exclude_id=char_id)
    if 'rating' in normalized:
        try:
            normalized['rating'] = int(normalized['rating'])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="rating must be an integer from 0 to 5")
        if not 0 <= normalized['rating'] <= 5:
            raise HTTPException(status_code=400, detail="rating must be between 0 and 5")
    if 'age' in normalized and normalized['age'] is not None:
        try:
            normalized['age'] = int(normalized['age'])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="age must be a non-negative integer")
        if normalized['age'] < 0:
            raise HTTPException(status_code=400, detail="age must be a non-negative integer")

    for field_name in ('avatar_id', 'banner_id'):
        if field_name in normalized:
            _validate_character_media_reference(cursor, field_name, normalized[field_name])
    if 'tags' in normalized:
        _validate_character_json('tags', normalized['tags'], list)
    if 'custom_fields' in normalized:
        _validate_character_json('custom_fields', normalized['custom_fields'], dict)

    for field_name in ('favorite', 'hidden', 'archived'):
        if field_name in normalized:
            normalized[field_name] = int(bool(normalized[field_name]))

    fields = [f"{key} = ?" for key in normalized]
    values = list(normalized.values()) + [char_id]
    fields.append("updated_at = CURRENT_TIMESTAMP")
    cursor.execute(f"UPDATE characters SET {', '.join(fields)} WHERE id = ?", values)
    return {"message": "Character updated"}

@app.get("/api/characters")
def get_characters():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        WITH media_stats AS (
            SELECT cm.character_id,
                   COUNT(*) AS media_count,
                   SUM(CASE WHEN m.file_type = 'video' THEN 1 ELSE 0 END) AS video_count,
                   SUM(CASE WHEN m.file_type = 'image' THEN 1 ELSE 0 END) AS image_count,
                   COUNT(DISTINCT CASE WHEN m.album_id IS NOT NULL THEN m.album_id END) AS album_count
            FROM character_media cm
            JOIN media_assets m ON m.id = cm.media_asset_id
            GROUP BY cm.character_id
        ),
        tag_stats AS (
            SELECT cm.character_id, COUNT(DISTINCT mt.tag_id) AS media_tag_count
            FROM character_media cm
            JOIN media_tags mt ON mt.media_id = cm.media_asset_id
            GROUP BY cm.character_id
        ),
        detail_stats AS (
            SELECT character_id, COUNT(*) AS visual_detail_count
            FROM character_visual_details
            GROUP BY character_id
        )
        SELECT c.*,
               COALESCE(ms.media_count, 0) AS media_count,
               COALESCE(ms.video_count, 0) AS video_count,
               COALESCE(ms.image_count, 0) AS image_count,
               COALESCE(ms.album_count, 0) AS album_count,
               COALESCE(ts.media_tag_count, 0) AS media_tag_count,
               COALESCE(ds.visual_detail_count, 0) AS visual_detail_count,
               (SELECT m.id FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.file_type = 'image' ORDER BY m.created_at DESC LIMIT 1) as fallback_avatar_id,
               (SELECT m.id FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.file_type = 'image' AND m.width > m.height ORDER BY m.created_at DESC LIMIT 1) as fallback_banner_id
        FROM characters c
        LEFT JOIN media_stats ms ON ms.character_id = c.id
        LEFT JOIN tag_stats ts ON ts.character_id = c.id
        LEFT JOIN detail_stats ds ON ds.character_id = c.id
        ORDER BY c.name ASC
    """)
    chars = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return chars

@app.post("/api/characters")
def create_character(char: CharacterCreate):
    conn = get_db_connection()
    try:
        char_id = _create_character_record(conn, char)
        conn.commit()
        return {"message": "Character created", "id": char_id}
    except sqlite3.IntegrityError:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Invalid character media reference")
    finally:
        conn.close()

@app.get("/api/characters/search")
def search_characters(name: str = ""):
    conn = get_db_connection()
    cursor = conn.cursor()
    # Search by name or alias
    cursor.execute("SELECT id, name FROM characters WHERE name LIKE ? OR alias LIKE ?", (f"%{name}%", f"%{name}%"))
    rows = cursor.fetchall()
    conn.close()
    return [dict(row) for row in rows]

@app.get("/api/characters/{char_id}")
def get_character(char_id: int):
    conn = get_db_connection()
    try:
        return _get_character_record(conn, char_id)
    finally:
        conn.close()

@app.put("/api/characters/{char_id}")
def update_character(char_id: int, updates: Dict[str, Any]):
    conn = get_db_connection()
    try:
        result = _update_character_record(conn, char_id, updates)
        conn.commit()
        return result
    except sqlite3.IntegrityError:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Invalid character media reference")
    finally:
        conn.close()

@app.delete("/api/characters/{char_id}")
def delete_character(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    visual_detail_ids = []
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        visual_detail_ids = [
            row["id"]
            for row in cursor.execute(
                "SELECT id FROM character_visual_details WHERE character_id = ?", (char_id,)
            ).fetchall()
        ]
        cursor.execute("DELETE FROM character_featured_media WHERE character_id = ?", (char_id,))
        cursor.execute("DELETE FROM character_notes WHERE character_id = ?", (char_id,))
        cursor.execute("DELETE FROM character_relations WHERE character_id = ? OR related_character_id = ?", (char_id, char_id))
        cursor.execute("DELETE FROM character_collection_members WHERE character_id = ?", (char_id,))
        cursor.execute("DELETE FROM character_external_identities WHERE character_id = ?", (char_id,))
        cursor.execute("DELETE FROM character_visual_details WHERE character_id = ?", (char_id,))
        cursor.execute("DELETE FROM character_media WHERE character_id = ?", (char_id,))
        cursor.execute("DELETE FROM characters WHERE id = ?", (char_id,))
        conn.commit()
        for detail_id in visual_detail_ids:
            _remove_visual_detail_png(detail_id)
        return {"message": "Character deleted"}
    finally:
        conn.close()

@app.get("/api/characters/{char_id}/media")
def get_character_media(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("""
            SELECT m.*,
                   a.name AS album_name,
                   cm.linked_at,
                   (SELECT json_group_array(t.name)
                    FROM media_tags mt
                    JOIN tags t ON mt.tag_id = t.id
                    WHERE mt.media_id = m.id AND t.is_active = 1) AS tag_list,
                   (SELECT json_group_array(c.name)
                    FROM character_media all_cm
                    JOIN characters c ON all_cm.character_id = c.id
                    WHERE all_cm.media_asset_id = m.id) AS character_list
            FROM media_assets m
            JOIN character_media cm ON m.id = cm.media_asset_id
            LEFT JOIN albums a ON m.album_id = a.id
            WHERE cm.character_id = ?
            ORDER BY COALESCE(cm.linked_at, m.created_at) DESC, m.id DESC
        """, (char_id,))
        rows = cursor.fetchall()
        states = hydrate_rows_derivative_state(conn, rows)
        items = []
        for row in rows:
            data = dict(row)
            thumbnail_version, preview_version, source_available = states[data["id"]]
            data["thumbnail_version"] = thumbnail_version
            data["preview_version"] = preview_version
            data["source_available"] = source_available
            items.append(data)
        return items
    finally:
        conn.close()

class AddMediaRequest(BaseModel):
    media_ids: List[int]


class CharacterVisualDetailCreate(BaseModel):
    media_id: int
    label: str = Field(min_length=1, max_length=120)
    group_id: int = Field(default=1, ge=1)
    shape: str = Field(default='rect', min_length=4, max_length=12)
    crop_x: float = Field(ge=0, le=1)
    crop_y: float = Field(ge=0, le=1)
    crop_width: float = Field(gt=0, le=1)
    crop_height: float = Field(gt=0, le=1)
    note: Optional[str] = Field(default=None, max_length=1000)


class CharacterVisualDetailGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class FeaturedMediaRequest(BaseModel):
    media_ids: List[int]


class CharacterNoteCreate(BaseModel):
    body: str = Field(min_length=1, max_length=10000)


class CharacterRelationCreate(BaseModel):
    related_character_id: int
    relation_type: str = Field(default='Related', min_length=1, max_length=80)
    note: Optional[str] = Field(default=None, max_length=1000)


class CharacterCollectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: Optional[str] = Field(default=None, max_length=40)


def _validate_visual_detail_crop(request: CharacterVisualDetailCreate):
    if request.shape not in {'rect', 'square', 'circle'}:
        raise HTTPException(status_code=400, detail="Visual detail shape must be rect, square, or circle")
    values = (
        request.crop_x,
        request.crop_y,
        request.crop_width,
        request.crop_height,
    )
    if not all(math.isfinite(value) for value in values):
        raise HTTPException(status_code=400, detail="Crop values must be finite numbers")
    epsilon = 1e-6
    if request.crop_x + request.crop_width > 1 + epsilon:
        raise HTTPException(status_code=400, detail="Crop extends beyond the image width")
    if request.crop_y + request.crop_height > 1 + epsilon:
        raise HTTPException(status_code=400, detail="Crop extends beyond the image height")


VISUAL_DETAIL_PNG_DIR = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "data", "visual_details"
)


def _visual_detail_png_path(detail_id: int):
    return os.path.join(VISUAL_DETAIL_PNG_DIR, f"{detail_id}.png")


def _render_visual_detail_png(source_path: str, request: CharacterVisualDetailCreate, target_path: str):
    from PIL import Image, ImageDraw, ImageOps

    os.makedirs(os.path.dirname(target_path), exist_ok=True)
    try:
        with Image.open(source_path) as source_image:
            source_image.seek(0)
            normalized = ImageOps.exif_transpose(source_image).convert("RGBA")
            source_width, source_height = normalized.size
            left = max(0, min(source_width - 1, int(round(request.crop_x * source_width))))
            top = max(0, min(source_height - 1, int(round(request.crop_y * source_height))))
            right = max(left + 1, min(source_width, int(round((request.crop_x + request.crop_width) * source_width))))
            bottom = max(top + 1, min(source_height, int(round((request.crop_y + request.crop_height) * source_height))))
            cropped = normalized.crop((left, top, right, bottom))

            if request.shape == 'circle':
                mask = Image.new("L", cropped.size, 0)
                ImageDraw.Draw(mask).ellipse((0, 0, cropped.width - 1, cropped.height - 1), fill=255)
                cropped.putalpha(mask)

            cropped.save(target_path, format="PNG")
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=500, detail="Could not create the visual-detail PNG") from error


def _remove_visual_detail_png(detail_id: int):
    try:
        os.remove(_visual_detail_png_path(detail_id))
    except FileNotFoundError:
        pass


def _get_visual_detail_row(cursor, char_id: int, detail_id: int):
    cursor.execute("""
        SELECT cvd.*,
               COALESCE(vdg.name, 'General') AS group_name,
               m.file_name,
               m.file_type,
               m.file_path AS _source_file_path,
               m.width AS media_width,
               m.height AS media_height
        FROM character_visual_details cvd
        JOIN media_assets m ON m.id = cvd.media_asset_id
        LEFT JOIN character_visual_detail_groups vdg ON vdg.id = cvd.group_id
        WHERE cvd.character_id = ? AND cvd.id = ?
    """, (char_id, detail_id))
    return cursor.fetchone()


def _visual_detail_to_dict(row):
    if not row:
        return None
    item = dict(row)
    source_path = item.pop("_source_file_path", None)
    item["source_available"] = bool(source_path and os.path.isfile(source_path))
    return item


def _require_visual_detail_group(cursor, group_id: int):
    cursor.execute("SELECT id, name FROM character_visual_detail_groups WHERE id = ?", (group_id,))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=400, detail="Visual detail group does not exist")
    return row


@app.get("/api/character-visual-detail-groups")
def get_character_visual_detail_groups():
    conn = get_db_connection()
    try:
        rows = conn.execute("""
            SELECT g.*,
                   (SELECT COUNT(*) FROM character_visual_details cvd WHERE cvd.group_id = g.id) AS usage_count
            FROM character_visual_detail_groups g
            ORDER BY g.is_system DESC, LOWER(g.name), g.id
        """).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


@app.post("/api/character-visual-detail-groups")
def create_character_visual_detail_group(request: CharacterVisualDetailGroupCreate):
    name = request.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Group name is required")
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM character_visual_detail_groups WHERE LOWER(name) = LOWER(?)", (name,))
        if cursor.fetchone():
            raise HTTPException(status_code=409, detail="A visual detail group with this name already exists")
        cursor.execute(
            "INSERT INTO character_visual_detail_groups (name, is_system) VALUES (?, 0)",
            (name,),
        )
        group_id = cursor.lastrowid
        conn.commit()
        return dict(conn.execute("SELECT * FROM character_visual_detail_groups WHERE id = ?", (group_id,)).fetchone())
    finally:
        conn.close()


@app.put("/api/character-visual-detail-groups/{group_id}")
def update_character_visual_detail_group(group_id: int, request: CharacterVisualDetailGroupCreate):
    name = request.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Group name is required")
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, is_system FROM character_visual_detail_groups WHERE id = ?", (group_id,))
        existing = cursor.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Visual detail group not found")
        if existing['is_system']:
            raise HTTPException(status_code=400, detail="The General group is fixed and cannot be renamed")
        cursor.execute(
            "SELECT id FROM character_visual_detail_groups WHERE LOWER(name) = LOWER(?) AND id != ?",
            (name, group_id),
        )
        if cursor.fetchone():
            raise HTTPException(status_code=409, detail="A visual detail group with this name already exists")
        cursor.execute(
            "UPDATE character_visual_detail_groups SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (name, group_id),
        )
        conn.commit()
        return dict(conn.execute("SELECT * FROM character_visual_detail_groups WHERE id = ?", (group_id,)).fetchone())
    finally:
        conn.close()


@app.delete("/api/character-visual-detail-groups/{group_id}")
def delete_character_visual_detail_group(group_id: int):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, is_system FROM character_visual_detail_groups WHERE id = ?", (group_id,))
        existing = cursor.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Visual detail group not found")
        if existing['is_system']:
            raise HTTPException(status_code=400, detail="The General group cannot be deleted")
        cursor.execute("UPDATE character_visual_details SET group_id = 1 WHERE group_id = ?", (group_id,))
        cursor.execute("DELETE FROM character_visual_detail_groups WHERE id = ?", (group_id,))
        conn.commit()
        return {"message": "Visual detail group deleted; references moved to General"}
    finally:
        conn.close()


@app.get("/api/media/{media_id}/characters")
def get_media_characters(media_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM media_assets WHERE id = ?", (media_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Media not found")
        cursor.execute("""
            SELECT c.id, c.name, c.alias, c.avatar_id
            FROM character_media cm
            JOIN characters c ON c.id = cm.character_id
            WHERE cm.media_asset_id = ?
            ORDER BY c.name COLLATE NOCASE ASC
        """, (media_id,))
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/visual-details")
def get_character_visual_details(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("""
            SELECT cvd.*,
                   COALESCE(vdg.name, 'General') AS group_name,
                   m.file_name,
                   m.file_type,
                   m.file_path AS _source_file_path,
                   m.width AS media_width,
                   m.height AS media_height
            FROM character_visual_details cvd
            JOIN media_assets m ON m.id = cvd.media_asset_id
            LEFT JOIN character_visual_detail_groups vdg ON vdg.id = cvd.group_id
            WHERE cvd.character_id = ?
            ORDER BY LOWER(COALESCE(vdg.name, 'General')), LOWER(cvd.label), cvd.created_at DESC, cvd.id DESC
        """, (char_id,))
        return [_visual_detail_to_dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/visual-details/{detail_id}/image")
def serve_character_visual_detail_png(char_id: int, detail_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        row = _get_visual_detail_row(cursor, char_id, detail_id)
        if not row:
            raise HTTPException(status_code=404, detail="Visual detail not found")
        source_path = row['_source_file_path']
        if not source_path or not os.path.isfile(source_path):
            raise HTTPException(status_code=404, detail="Visual detail source image is unavailable")

        png_path = _visual_detail_png_path(detail_id)
        if not os.path.isfile(png_path):
            request = CharacterVisualDetailCreate(
                media_id=row['media_asset_id'],
                label=row['label'],
                group_id=row['group_id'] or 1,
                shape=row['shape'] or 'rect',
                crop_x=row['crop_x'],
                crop_y=row['crop_y'],
                crop_width=row['crop_width'],
                crop_height=row['crop_height'],
                note=row['note'],
            )
            temporary_path = f"{png_path}.{uuid.uuid4().hex}.tmp.png"
            try:
                _render_visual_detail_png(source_path, request, temporary_path)
                os.replace(temporary_path, png_path)
            finally:
                try:
                    os.remove(temporary_path)
                except FileNotFoundError:
                    pass
        return FileResponse(png_path, media_type="image/png", headers={"Cache-Control": "no-cache"})
    finally:
        conn.close()


@app.post("/api/characters/{char_id}/visual-details")
def create_character_visual_detail(char_id: int, request: CharacterVisualDetailCreate):
    _validate_visual_detail_crop(request)
    label = request.label.strip()
    if not label:
        raise HTTPException(status_code=400, detail="Visual detail label is required")

    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("SELECT id, file_type, file_path FROM media_assets WHERE id = ?", (request.media_id,))
        media_row = cursor.fetchone()
        if not media_row:
            raise HTTPException(status_code=404, detail="Media not found")
        if media_row['file_type'] != 'image':
            raise HTTPException(status_code=400, detail="Visual details require an image")
        if not media_row['file_path'] or not os.path.isfile(media_row['file_path']):
            raise HTTPException(
                status_code=409,
                detail="Source image file is unavailable. Rescan the library or choose another image.",
            )
        _require_visual_detail_group(cursor, request.group_id)

        cursor.execute(
            "INSERT OR IGNORE INTO character_media "
            "(character_id, media_asset_id, linked_at) VALUES (?, ?, CURRENT_TIMESTAMP)",
            (char_id, request.media_id),
        )
        cursor.execute("""
            INSERT INTO character_visual_details (
                character_id, media_asset_id, label, group_id, shape,
                crop_x, crop_y, crop_width, crop_height, note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            char_id, request.media_id, label, request.group_id, request.shape,
            request.crop_x, request.crop_y, request.crop_width, request.crop_height,
            request.note.strip() if request.note else None,
        ))
        detail_id = cursor.lastrowid
        png_path = _visual_detail_png_path(detail_id)
        temporary_path = f"{png_path}.{uuid.uuid4().hex}.tmp.png"
        _render_visual_detail_png(media_row['file_path'], request, temporary_path)
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        try:
            conn.commit()
            os.makedirs(os.path.dirname(png_path), exist_ok=True)
            os.replace(temporary_path, png_path)
        finally:
            try:
                os.remove(temporary_path)
            except FileNotFoundError:
                pass
        row = _get_visual_detail_row(cursor, char_id, detail_id)
        return _visual_detail_to_dict(row)
    finally:
        conn.close()


@app.put("/api/characters/{char_id}/visual-details/{detail_id}")
def update_character_visual_detail(char_id: int, detail_id: int, request: CharacterVisualDetailCreate):
    _validate_visual_detail_crop(request)
    label = request.label.strip()
    if not label:
        raise HTTPException(status_code=400, detail="Visual detail label is required")

    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        existing = _get_visual_detail_row(cursor, char_id, detail_id)
        if not existing:
            raise HTTPException(status_code=404, detail="Visual detail not found")
        cursor.execute("SELECT id, file_type, file_path FROM media_assets WHERE id = ?", (request.media_id,))
        media_row = cursor.fetchone()
        if not media_row:
            raise HTTPException(status_code=404, detail="Media not found")
        if media_row['file_type'] != 'image':
            raise HTTPException(status_code=400, detail="Visual details require an image")
        if not media_row['file_path'] or not os.path.isfile(media_row['file_path']):
            raise HTTPException(
                status_code=409,
                detail="Source image file is unavailable. Rescan the library or choose another image.",
            )
        _require_visual_detail_group(cursor, request.group_id)

        cursor.execute(
            "INSERT OR IGNORE INTO character_media "
            "(character_id, media_asset_id, linked_at) VALUES (?, ?, CURRENT_TIMESTAMP)",
            (char_id, request.media_id),
        )
        png_path = _visual_detail_png_path(detail_id)
        temporary_path = f"{png_path}.{uuid.uuid4().hex}.tmp.png"
        _render_visual_detail_png(media_row['file_path'], request, temporary_path)
        cursor.execute("""
            UPDATE character_visual_details
            SET media_asset_id = ?, label = ?, group_id = ?, shape = ?, crop_x = ?, crop_y = ?,
                crop_width = ?, crop_height = ?, note = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND character_id = ?
        """, (
            request.media_id, label, request.group_id, request.shape, request.crop_x, request.crop_y,
            request.crop_width, request.crop_height,
            request.note.strip() if request.note else None,
            detail_id, char_id,
        ))
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        try:
            conn.commit()
            os.makedirs(os.path.dirname(png_path), exist_ok=True)
            os.replace(temporary_path, png_path)
        finally:
            try:
                os.remove(temporary_path)
            except FileNotFoundError:
                pass
        row = _get_visual_detail_row(cursor, char_id, detail_id)
        return _visual_detail_to_dict(row)
    finally:
        conn.close()


@app.delete("/api/characters/{char_id}/visual-details/{detail_id}")
def delete_character_visual_detail(char_id: int, detail_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            "DELETE FROM character_visual_details WHERE id = ? AND character_id = ?",
            (detail_id, char_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Visual detail not found")
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        _remove_visual_detail_png(detail_id)
        return {"message": "Visual detail deleted"}
    finally:
        conn.close()

@app.post("/api/characters/{char_id}/media")
def add_character_media(char_id: int, request: AddMediaRequest):
    media_ids = list(dict.fromkeys(request.media_ids))
    if not media_ids:
        raise HTTPException(status_code=400, detail="No media_ids provided")

    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT name FROM characters WHERE id = ?", (char_id,))
        c_row = cursor.fetchone()
        if not c_row:
            raise HTTPException(status_code=404, detail="Character not found")

        placeholders = ','.join('?' for _ in media_ids)
        cursor.execute(f"SELECT id FROM media_assets WHERE id IN ({placeholders})", media_ids)
        existing_media_ids = {row['id'] for row in cursor.fetchall()}
        missing_media_ids = [media_id for media_id in media_ids if media_id not in existing_media_ids]
        if missing_media_ids:
            missing = ', '.join(str(media_id) for media_id in missing_media_ids)
            raise HTTPException(status_code=404, detail=f"Media assets not found: {missing}")

        added = 0
        for media_id in media_ids:
            cursor.execute(
                "INSERT OR IGNORE INTO character_media "
                "(character_id, media_asset_id, linked_at) VALUES (?, ?, CURRENT_TIMESTAMP)",
                (char_id, media_id),
            )
            added += cursor.rowcount

        if added:
            cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": f"Added {added} media assets to character", "added": added}
    finally:
        conn.close()

@app.delete("/api/characters/{char_id}/media/{media_id}")
def remove_character_media(char_id: int, media_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("DELETE FROM character_media WHERE character_id = ? AND media_asset_id = ?", (char_id, media_id))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Media is not linked to this character")
        cursor.execute("DELETE FROM character_featured_media WHERE character_id = ? AND media_asset_id = ?", (char_id, media_id))
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Media removed from character"}
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/featured-media")
def get_character_featured_media(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("""
            SELECT m.*, cfm.position, cfm.created_at AS featured_at,
                   a.name AS album_name,
                   (SELECT json_group_array(t.name)
                    FROM media_tags mt
                    JOIN tags t ON mt.tag_id = t.id
                    WHERE mt.media_id = m.id AND t.is_active = 1) AS tag_list
            FROM character_featured_media cfm
            JOIN media_assets m ON m.id = cfm.media_asset_id
            LEFT JOIN albums a ON m.album_id = a.id
            WHERE cfm.character_id = ?
            ORDER BY cfm.position ASC, cfm.created_at ASC
        """, (char_id,))
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


@app.put("/api/characters/{char_id}/featured-media")
def set_character_featured_media(char_id: int, request: FeaturedMediaRequest):
    media_ids = list(dict.fromkeys(request.media_ids))
    if len(media_ids) > 6:
        raise HTTPException(status_code=400, detail="A character can have at most 6 featured media items")

    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")

        if media_ids:
            placeholders = ','.join('?' for _ in media_ids)
            cursor.execute(
                f"SELECT media_asset_id FROM character_media WHERE character_id = ? AND media_asset_id IN ({placeholders})",
                [char_id, *media_ids],
            )
            linked_ids = {row['media_asset_id'] for row in cursor.fetchall()}
            missing = [media_id for media_id in media_ids if media_id not in linked_ids]
            if missing:
                raise HTTPException(status_code=400, detail="Featured media must already be linked to the character")

        cursor.execute("DELETE FROM character_featured_media WHERE character_id = ?", (char_id,))
        for position, media_id in enumerate(media_ids):
            cursor.execute(
                "INSERT INTO character_featured_media (character_id, media_asset_id, position) VALUES (?, ?, ?)",
                (char_id, media_id, position),
            )
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Featured media updated", "media_ids": media_ids}
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/notes")
def get_character_notes(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute(
            "SELECT * FROM character_notes WHERE character_id = ? ORDER BY updated_at DESC, id DESC",
            (char_id,),
        )
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


@app.post("/api/characters/{char_id}/notes")
def create_character_note(char_id: int, note: CharacterNoteCreate):
    body = note.body.strip()
    if not body:
        raise HTTPException(status_code=400, detail="Note cannot be empty")
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("INSERT INTO character_notes (character_id, body) VALUES (?, ?)", (char_id, body))
        note_id = cursor.lastrowid
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Note created", "id": note_id}
    finally:
        conn.close()


@app.put("/api/characters/{char_id}/notes/{note_id}")
def update_character_note(char_id: int, note_id: int, note: CharacterNoteCreate):
    body = note.body.strip()
    if not body:
        raise HTTPException(status_code=400, detail="Note cannot be empty")
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            "UPDATE character_notes SET body = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND character_id = ?",
            (body, note_id, char_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Note not found")
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Note updated"}
    finally:
        conn.close()


@app.delete("/api/characters/{char_id}/notes/{note_id}")
def delete_character_note(char_id: int, note_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("DELETE FROM character_notes WHERE id = ? AND character_id = ?", (note_id, char_id))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Note not found")
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Note deleted"}
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/relations")
def get_character_relations(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute("""
            SELECT cr.*,
                   CASE WHEN cr.character_id = ? THEN cr.related_character_id ELSE cr.character_id END AS other_character_id,
                   c.name AS other_character_name,
                   c.alias AS other_character_alias,
                   c.avatar_id AS other_character_avatar_id
            FROM character_relations cr
            JOIN characters c ON c.id = CASE
                WHEN cr.character_id = ? THEN cr.related_character_id ELSE cr.character_id
            END
            WHERE cr.character_id = ? OR cr.related_character_id = ?
            ORDER BY cr.created_at DESC, cr.id DESC
        """, (char_id, char_id, char_id, char_id))
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


@app.post("/api/characters/{char_id}/relations")
def create_character_relation(char_id: int, relation: CharacterRelationCreate):
    if char_id == relation.related_character_id:
        raise HTTPException(status_code=400, detail="A character cannot be related to itself")
    relation_type = relation.relation_type.strip()
    if not relation_type:
        raise HTTPException(status_code=400, detail="Relation type is required")

    first_id, second_id = sorted((char_id, relation.related_character_id))
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM characters WHERE id IN (?, ?)", (first_id, second_id))
        if len(cursor.fetchall()) != 2:
            raise HTTPException(status_code=404, detail="Character not found")
        try:
            cursor.execute(
                "INSERT INTO character_relations (character_id, related_character_id, relation_type, note) VALUES (?, ?, ?, ?)",
                (first_id, second_id, relation_type, relation.note),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="This relation already exists")
        relation_id = cursor.lastrowid
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id IN (?, ?)", (first_id, second_id))
        conn.commit()
        return {"message": "Relation created", "id": relation_id}
    finally:
        conn.close()


@app.delete("/api/characters/{char_id}/relations/{relation_id}")
def delete_character_relation(char_id: int, relation_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            "SELECT character_id, related_character_id FROM character_relations WHERE id = ? AND (character_id = ? OR related_character_id = ?)",
            (relation_id, char_id, char_id),
        )
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Relation not found")
        cursor.execute("DELETE FROM character_relations WHERE id = ?", (relation_id,))
        cursor.execute(
            "UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id IN (?, ?)",
            (row['character_id'], row['related_character_id']),
        )
        conn.commit()
        return {"message": "Relation deleted"}
    finally:
        conn.close()


@app.get("/api/characters/{char_id}/activity")
def get_character_activity(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id, created_at, updated_at FROM characters WHERE id = ?", (char_id,))
        character = cursor.fetchone()
        if not character:
            raise HTTPException(status_code=404, detail="Character not found")

        events = []
        if character['created_at']:
            events.append({"type": "created", "timestamp": character['created_at'], "label": "Character created"})
        if character['updated_at'] and character['updated_at'] != character['created_at']:
            events.append({"type": "updated", "timestamp": character['updated_at'], "label": "Profile updated"})

        cursor.execute("""
            SELECT cm.media_asset_id, cm.linked_at, m.file_name
            FROM character_media cm
            JOIN media_assets m ON m.id = cm.media_asset_id
            WHERE cm.character_id = ? AND cm.linked_at IS NOT NULL
        """, (char_id,))
        events.extend({
            "type": "media_linked",
            "timestamp": row['linked_at'],
            "label": "Media linked",
            "detail": row['file_name'],
            "entity_id": row['media_asset_id'],
        } for row in cursor.fetchall())

        cursor.execute("SELECT id, body, created_at, updated_at FROM character_notes WHERE character_id = ?", (char_id,))
        for row in cursor.fetchall():
            events.append({
                "type": "note",
                "timestamp": row['updated_at'] or row['created_at'],
                "label": "Note updated" if row['updated_at'] != row['created_at'] else "Note added",
                "detail": row['body'][:120],
                "entity_id": row['id'],
            })

        cursor.execute("""
            SELECT cr.id, cr.relation_type, cr.created_at,
                   CASE WHEN cr.character_id = ? THEN rc.name ELSE c.name END AS other_name
            FROM character_relations cr
            JOIN characters c ON c.id = cr.character_id
            JOIN characters rc ON rc.id = cr.related_character_id
            WHERE cr.character_id = ? OR cr.related_character_id = ?
        """, (char_id, char_id, char_id))
        events.extend({
            "type": "relation",
            "timestamp": row['created_at'],
            "label": f"Relation added: {row['relation_type']}",
            "detail": row['other_name'],
            "entity_id": row['id'],
        } for row in cursor.fetchall())

        cursor.execute("""
            SELECT provider_id, last_synced_at
            FROM character_external_identities
            WHERE character_id = ? AND last_synced_at IS NOT NULL
        """, (char_id,))
        events.extend({
            "type": "metadata_sync",
            "timestamp": row['last_synced_at'],
            "label": "Metadata synced",
            "detail": row['provider_id'],
        } for row in cursor.fetchall())

        return sorted(events, key=lambda item: str(item.get('timestamp') or ''), reverse=True)
    finally:
        conn.close()


@app.get("/api/character-collections")
def get_character_collections():
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("""
            SELECT cc.*,
                   COUNT(ccm.character_id) AS member_count
            FROM character_collections cc
            LEFT JOIN character_collection_members ccm ON ccm.collection_id = cc.id
            GROUP BY cc.id
            ORDER BY cc.name COLLATE NOCASE ASC
        """)
        collections = [dict(row) for row in cursor.fetchall()]
        memberships = cursor.execute("""
            SELECT collection_id, character_id
            FROM character_collection_members
            ORDER BY collection_id ASC, created_at ASC, character_id ASC
        """).fetchall()
        member_ids_by_collection = {}
        for membership in memberships:
            member_ids_by_collection.setdefault(membership['collection_id'], []).append(membership['character_id'])
        for collection in collections:
            collection['character_ids'] = member_ids_by_collection.get(collection['id'], [])
        return collections
    finally:
        conn.close()


@app.post("/api/character-collections")
def create_character_collection(collection: CharacterCollectionCreate):
    name = collection.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Collection name is required")
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        try:
            cursor.execute("INSERT INTO character_collections (name, color) VALUES (?, ?)", (name, collection.color))
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="A collection with this name already exists")
        collection_id = cursor.lastrowid
        conn.commit()
        return {"message": "Collection created", "id": collection_id}
    finally:
        conn.close()


@app.delete("/api/character-collections/{collection_id}")
def delete_character_collection(collection_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("DELETE FROM character_collection_members WHERE collection_id = ?", (collection_id,))
        cursor.execute("DELETE FROM character_collections WHERE id = ?", (collection_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Collection not found")
        conn.commit()
        return {"message": "Collection deleted"}
    finally:
        conn.close()


@app.post("/api/character-collections/{collection_id}/characters/{char_id}")
def add_character_to_collection(collection_id: int, char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT id FROM character_collections WHERE id = ?", (collection_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Collection not found")
        cursor.execute("SELECT id FROM characters WHERE id = ?", (char_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Character not found")
        cursor.execute(
            "INSERT OR IGNORE INTO character_collection_members (collection_id, character_id) VALUES (?, ?)",
            (collection_id, char_id),
        )
        added = cursor.rowcount
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Character added to collection", "added": added}
    finally:
        conn.close()


@app.delete("/api/character-collections/{collection_id}/characters/{char_id}")
def remove_character_from_collection(collection_id: int, char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(
            "DELETE FROM character_collection_members WHERE collection_id = ? AND character_id = ?",
            (collection_id, char_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Character is not in this collection")
        cursor.execute("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (char_id,))
        conn.commit()
        return {"message": "Character removed from collection"}
    finally:
        conn.close()

@app.post("/api/media/{media_id}/open_native")
def open_native(media_id: int, request: Request):
    _require_local_desktop_request(request)
    conn = get_db_connection()
    cursor = conn.execute("SELECT file_path FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()
    if row and os.path.exists(row["file_path"]):
        try:
            os.startfile(row["file_path"])
            return {"message": "Opened successfully"}
        except Exception as e:
            raise HTTPException(status_code=500, detail=str(e))
    raise HTTPException(status_code=404, detail="File not found")

class OpenLocationRequest(BaseModel):
    path: str
    execute: Optional[bool] = False

@app.post("/api/tools/open_location")
def open_location(req: OpenLocationRequest, request: Request):
    _require_local_desktop_request(request)
    if os.path.exists(req.path):
        try:
            if req.execute:
                os.startfile(req.path)
            else:
                # Open folder and select file via Explorer
                subprocess.Popen(f'explorer /select,"{os.path.abspath(req.path)}"')
            return {"message": "Opened successfully"}
        except Exception as e:
            raise HTTPException(status_code=500, detail=str(e))
    raise HTTPException(status_code=404, detail="Path not found")

@app.post("/api/maintenance/clear-derived-cache")
def clear_derived_media_cache():
    cache_dirs = {
        "thumbnails": THUMBNAILS_DIR,
        "previews": PREVIEWS_DIR,
        "browser_images": str(DEFAULT_CACHE_DIR),
        "browser_videos": str(DEFAULT_VIDEO_CACHE_DIR),
    }
    removed = {}
    errors = []

    for label, directory in cache_dirs.items():
        count = 0
        os.makedirs(directory, exist_ok=True)
        for entry in os.scandir(directory):
            try:
                if entry.is_dir(follow_symlinks=False):
                    shutil.rmtree(entry.path)
                else:
                    os.remove(entry.path)
                count += 1
            except OSError as error:
                errors.append({"path": entry.path, "error": str(error)})
        removed[label] = count

    conn = get_db_connection()
    try:
        clear_all_derivative_versions(conn)
        conn.commit()
    finally:
        conn.close()

    return {
        "message": "Derived media cache cleared.",
        "removed": removed,
        "errors": errors,
    }


@app.get("/api/maintenance/missing-dimensions")
def get_missing_dimensions():
    conn = get_db_connection()
    cursor = conn.cursor()
    query = """
    SELECT id, file_path, file_name, file_type, size, created_at, tags 
    FROM media_assets 
    WHERE width IS NULL OR height IS NULL OR width = 0 OR height = 0
    """
    cursor.execute(query)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

class FixDimensionsRequest(BaseModel):
    ids: Optional[List[int]] = None

async def fix_dimensions_task(ids, log_callback=None):
    total = len(ids)
    fixed_count = 0
    error_count = 0
    
    chunk_size = 50
    for i in range(0, total, chunk_size):
        if global_tasks["kill_current"]:
            if log_callback:
                await log_callback("Task interrupted by user.", None, "error")
            break
            
        chunk_ids = ids[i:i + chunk_size]
        conn = get_db_connection()
        cursor = conn.cursor()
        updates = []
        chunk_errors = 0
        
        try:
            placeholders = ",".join("?" for _ in chunk_ids)
            cursor.execute(f"SELECT id, file_path, file_type FROM media_assets WHERE id IN ({placeholders})", chunk_ids)
            rows = cursor.fetchall()
            for r in rows:
                if global_tasks["kill_current"]:
                    break
                    
                path = r["file_path"]
                ftype = r["file_type"]
                
                if not os.path.exists(path):
                    chunk_errors += 1
                    continue
                    
                try:
                    _size, _modified, resolution, _duration = _get_file_metadata(path, ftype)
                    w, h = _parse_resolution(resolution)
                    
                    if w and h and w > 0 and h > 0:
                        updates.append((w, h, resolution, r["id"]))
                    else:
                        chunk_errors += 1
                except Exception as e:
                    print(f"Error processing {path}: {e}")
                    chunk_errors += 1

            # All filesystem/ffprobe work above happens before the first UPDATE,
            # keeping the SQLite writer lock to this short batch only.
            cursor.executemany(
                "UPDATE media_assets SET width = ?, height = ?, resolution = ? WHERE id = ?",
                updates,
            )
            conn.commit()
            fixed_count += len(updates)
            error_count += chunk_errors
        except Exception as e:
            print(f"Batch commit error: {e}")
            conn.rollback()
            error_count += len(updates) + chunk_errors
        finally:
            conn.close()
        
        if log_callback:
            progress = int(((i + len(chunk_ids)) / total) * 100)
            await log_callback(f"Processing... {i + len(chunk_ids)}/{total} (Fixed: {fixed_count}, Errors: {error_count})", progress)
            
        # Give SQLite and Event Loop time to breathe
        await asyncio.sleep(0.1)
        
    if log_callback and not global_tasks["kill_current"]:
        await log_callback(f"Finished! Fixed {fixed_count} files, {error_count} errors.", 100, "success")

@app.post("/api/maintenance/fix-dimensions")
async def fix_dimensions(req: FixDimensionsRequest):
    if not req.ids:
        return {"message": "No files selected."}
    
    task_id = str(uuid.uuid4())
    global_tasks["queue"].append({
        "id": task_id,
        "name": f"Repairing Dimensions ({len(req.ids)} files)",
        "func": fix_dimensions_task,
        "args": [req.ids],
        "meta": {"affects_media": True},
    })
    
    return {
        "message": f"Task enqueued: Repairing {len(req.ids)} files.",
        "task_id": task_id
    }

@app.post("/api/maintenance/repair_metadata")
async def repair_metadata():
    from scanner import run_metadata_backfill
    task_id = str(uuid.uuid4())
    global_tasks["queue"].append({
        "id": task_id,
        "name": "Repairing Dimensions & Metadata",
        "func": run_metadata_backfill,
        "args": [],
        "meta": {"affects_media": True},
    })
    return {"message": "Metadata repair task enqueued.", "task_id": task_id}

@app.post("/api/maintenance/remove-missing-dimensions")
def remove_missing_dimensions(req: FixDimensionsRequest = None):
    conn = get_db_connection()
    cursor = conn.cursor()
    if req and req.ids and len(req.ids) > 0:
        placeholders = ",".join("?" for _ in req.ids)
        cursor.execute(f"SELECT id, file_path FROM media_assets WHERE id IN ({placeholders})", req.ids)
        rows = cursor.fetchall()
    else:
        cursor.execute("SELECT id, file_path FROM media_assets WHERE width IS NULL OR height IS NULL OR width = 0 OR height = 0")
        rows = cursor.fetchall()

    marker_sidecars = []
    for row in rows:
        marker_sidecars.extend(delete_media_asset_record(conn, row["id"]))
        
    deleted_paths = [r["file_path"] for r in rows]
    conn.commit()
    conn.close()
    for row in rows:
        try:
            remove_media_cache(row["id"], row["file_path"])
        except OSError:
            pass
    remove_media_asset_sidecars(marker_sidecars)
    
    data_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
    os.makedirs(data_dir, exist_ok=True)
    log_path = os.path.join(data_dir, "deleted_dimensions_log.json")
    with open(log_path, "w", encoding="utf-8") as f:
        json.dump(deleted_paths, f, ensure_ascii=False, indent=2)
        
    return {"message": f"Removed {len(deleted_paths)} records from DB. Log saved to {log_path}", "count": len(deleted_paths)}

@app.post("/api/maintenance/isolate-invalid-media")
def isolate_invalid_media(req: FixDimensionsRequest = None):
    conn = get_db_connection()
    cursor = conn.cursor()
    if req and req.ids and len(req.ids) > 0:
        placeholders = ",".join("?" for _ in req.ids)
        cursor.execute(f"SELECT id, file_path FROM media_assets WHERE id IN ({placeholders})", req.ids)
    else:
        cursor.execute("SELECT id, file_path FROM media_assets WHERE width IS NULL OR height IS NULL OR width = 0 OR height = 0")
    rows = cursor.fetchall()
    
    data_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
    isolate_dir = os.path.join(data_dir, "invalid_media")
    os.makedirs(isolate_dir, exist_ok=True)
    
    moved_count = 0
    errors_count = 0
    for r in rows:
        original_path = r["file_path"]
        if os.path.exists(original_path):
            target_path = None
            moved_on_disk = False
            try:
                # remove drive letter (C:\) or leading slashes to append to isolate_dir
                path_without_drive = os.path.splitdrive(original_path)[1].lstrip("\\/")
                target_path = os.path.join(isolate_dir, path_without_drive)
                os.makedirs(os.path.dirname(target_path), exist_ok=True)
                shutil.move(original_path, target_path)
                moved_on_disk = True
                marker_sidecars = delete_media_asset_record(conn, r["id"])
                conn.commit()
                try:
                    remove_media_cache(r["id"], original_path)
                except OSError:
                    pass
                remove_media_asset_sidecars(marker_sidecars)
                moved_count += 1
            except Exception as e:
                conn.rollback()
                if moved_on_disk and target_path and os.path.exists(target_path) and not os.path.exists(original_path):
                    try:
                        os.makedirs(os.path.dirname(original_path), exist_ok=True)
                        shutil.move(target_path, original_path)
                    except OSError as restore_error:
                        print(f"Failed to restore {original_path}: {restore_error}")
                print(f"Failed to move {original_path}: {e}")
                errors_count += 1

    conn.close()
    return {
        "message": f"Moved {moved_count} invalid files to {isolate_dir}. Errors: {errors_count}",
        "moved": moved_count,
        "errors": errors_count
    }

def handle_sigterm(*args):
    sys.exit(0)

signal.signal(signal.SIGTERM, handle_sigterm)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("MY_SPACE_API_PORT", "18472")))
