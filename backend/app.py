from fastapi import FastAPI, BackgroundTasks, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import uvicorn
import signal
import sys
import os
import json
import shutil
import subprocess
import tkinter as tk
from tkinter import filedialog
import sqlite3
from database import delete_media_asset_record, init_db, get_db_connection
from image_delivery import deliver_image, DEFAULT_CACHE_DIR
from video_delivery import deliver_video, DEFAULT_VIDEO_CACHE_DIR
from scanner import (
    run_global_scan, run_generate_image_thumbnails, run_generate_video_previews,
    _get_file_metadata, _parse_resolution, generate_image_thumbnail,
    thumbnail_cache_path, preview_cache_path, remove_media_cache, cache_is_fresh,
    THUMBNAILS_DIR, PREVIEWS_DIR, FFMPEG_BIN, FFPROBE_BIN
)
from mod_engine import load_rules, process_mod_file
from tools_engine import save_perchance_session, get_sessions, get_session_details
from rule_engine import apply_rules
from rule_definitions import RULE_SCHEMA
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
    "kill_current": False  # Set to True to interrupt the running task
}

async def ws_log(msg: str, progress: int = None, status: str = "running"):
    payload = {
        "timestamp": datetime.now().strftime("%H:%M:%S"),
        "message": msg,
        "status": status
    }
    if progress is not None:
        payload["progress"] = progress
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
            
            # Fire and forget wrapper to release loop
            asyncio.create_task(run_queued_task(task))
        await asyncio.sleep(1)

async def run_queued_task(task: dict):
    try:
        func = task["func"]
        args = task.get("args", [])
        kwargs = task.get("kwargs", {})
        if "log_callback" in func.__code__.co_varnames:
            kwargs["log_callback"] = ws_log
        
        # Wrap in a Future so we can cancel it
        loop = asyncio.get_event_loop()
        future = loop.run_in_executor(None, lambda: None)  # placeholder
        task["_cancel_flag"] = lambda: None  # placeholder
            
        await func(*args, **kwargs)
    except asyncio.CancelledError:
        await ws_log(f"Task Killed: {task.get('name', 'Unknown')}", None, "error")
    except Exception as e:
        await ws_log(f"Task Failed: {str(e)}", None, "error")
    finally:
        global_tasks["kill_current"] = False
        global_tasks["active"] -= 1
        global_tasks["current_task"] = None
        if global_tasks["active"] == 0 and not global_tasks["queue"]:
            await ws_log("All background tasks completed.", 100, "idle")


# Initialize Database
init_db()

def run_dimension_migration():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, resolution FROM media_assets WHERE resolution IS NOT NULL AND resolution != '' AND (width IS NULL OR height IS NULL)")
    rows = cursor.fetchall()
    count = 0
    for r in rows:
        res = r['resolution']
        if 'x' in res:
            try:
                w, h = map(int, res.split('x'))
                cursor.execute("UPDATE media_assets SET width = ?, height = ? WHERE id = ?", (w, h, r['id']))
                count += 1
            except ValueError:
                pass
    if count > 0:
        conn.commit()
        print(f"Migrated dimensions for {count} media assets.")
    conn.close()

run_dimension_migration()

app = FastAPI()

# --- Task Control Endpoints ---
@app.get("/api/tasks")
def get_task_queue():
    return {
        "is_paused": global_tasks["is_paused"],
        "max_concurrent": global_tasks["max_concurrent"],
        "active": global_tasks["active"],
        "current_task": {"id": global_tasks["current_task"]["id"], "name": global_tasks["current_task"]["name"]} if global_tasks["current_task"] else None,
        "queue": [{"id": t["id"], "name": t["name"]} for t in global_tasks["queue"]]
    }

@app.post("/api/tasks/concurrency")
async def update_concurrency(request: Request):
    data = await request.json()
    new_limit = data.get("max_concurrent", 1)
    if isinstance(new_limit, int) and new_limit > 0:
        global_tasks["max_concurrent"] = new_limit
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
def cancel_all_tasks():
    global_tasks["queue"].clear()
    return {"message": "All pending tasks cancelled"}

@app.post("/api/tasks/kill_current")
async def kill_current_task():
    """Marks the kill flag so the running task can detect it and stop."""
    if not global_tasks["current_task"]:
        return {"message": "No task running"}
    global_tasks["kill_current"] = True
    await ws_log(f"[KILL] Terminating task: {global_tasks['current_task']['name']}", None, "error")
    return {"message": "Kill signal sent to current task"}

@app.delete("/api/tasks/{task_id}")
def cancel_task(task_id: str):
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

from video_eater import download_segment_task

@app.post("/api/tools/video_eater/eat")
async def video_eater_eat(payload: VideoEaterPayload):
    for seg in payload.segments:
        tag_to_use = seg.tag if seg.tag else payload.global_tag
        global_tasks["queue"].append({
            "id": str(uuid.uuid4()),
            "name": f"Video Eater: Extract {seg.start} - {seg.end}",
            "func": download_segment_task,
            "args": [payload.url, seg.start, seg.end, tag_to_use]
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

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # Allow all for local desktop app and extensions
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/")
def read_root():
    return {"message": "My Space Backend is Running", "docs": "/docs"}

@app.websocket("/api/ws/tasks")
async def websocket_task_endpoint(websocket: WebSocket):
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
def api_browse_folder():
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    folder_path = filedialog.askdirectory()
    root.destroy()
    return {"path": folder_path}

class InstallModRequest(BaseModel):
    file_path: str
    game: str

class RenameRequest(BaseModel):
    new_name: str

class MoveFolderRequest(BaseModel):
    new_folder_path: str

class AlbumRequest(BaseModel):
    album_name: str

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

def install_mod_wrapper(file_path: str, game: str):
    """Wrapper to run installation then apply rules."""
    try:
        # 1. Process/Install Mod
        process_mod_file(file_path, game)
        
        # 2. Apply Rules
        # Construct an item context. 
        item = {
            "filename": os.path.basename(file_path),
            "extension": os.path.splitext(file_path)[1],
            "file_path": file_path, 
            "domain": "ModManager"
        }
        apply_rules(item, scope="Mods")
        print(f"Rules applied for {file_path}")
        
    except Exception as e:
        print(f"Error in install_mod_wrapper: {e}")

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
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO automation_rules (name, scope, conditions, actions, active) VALUES (?, ?, ?, ?, ?)",
        (rule.name, rule.scope, json.dumps(rule.conditions), json.dumps(rule.actions), rule.active)
    )
    conn.commit()
    conn.close()
    return {"message": "Rule created"}

@app.put("/api/rules/{rule_id}")
def update_rule(rule_id: int, rule: RuleCreate):
    conn = get_db_connection()
    # Check existence
    cursor = conn.execute("SELECT id FROM automation_rules WHERE id = ?", (rule_id,))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="Rule not found")

    conn.execute(
        "UPDATE automation_rules SET name=?, scope=?, conditions=?, actions=?, active=? WHERE id=?",
        (rule.name, rule.scope, json.dumps(rule.conditions), json.dumps(rule.actions), rule.active, rule_id)
    )
    conn.commit()
    conn.close()
    return {"message": "Rule updated"}

@app.patch("/api/rules/{rule_id}/toggle")
def toggle_rule(rule_id: int):
    conn = get_db_connection()
    # Toggle active status
    cursor = conn.execute("SELECT active FROM automation_rules WHERE id = ?", (rule_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Rule not found")
    
    new_status = not row['active']
    conn.execute("UPDATE automation_rules SET active = ? WHERE id = ?", (new_status, rule_id))
    conn.commit()
    conn.close()
    return {"message": "Rule toggled", "active": new_status}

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

@app.post("/api/rules/execute_all")
def execute_rules_retroactive(req: ExecuteRulesRequest, background_tasks: BackgroundTasks):
    """
    Fetches items based on scope and applies rules retroactively.
    """
    scope = req.scope
    
    # We need a way to fetch items. For now we only have 'media_assets' in DB easily accessible.
    items_to_process = []
    conn = get_db_connection()
    
    if scope in ["Global", "Knowledge"]:
         # Fetch from media_assets
         cursor = conn.execute("SELECT * FROM media_assets")
         rows = cursor.fetchall()
         for r in rows:
             # Normalize for Rule Engine
             fpath = r['file_path']
             if os.path.exists(fpath):
                 size_mb = os.path.getsize(fpath) / (1024 * 1024)
                 items_to_process.append({
                     "filename": r['file_name'],
                     "file_path": fpath,
                     "extension": os.path.splitext(fpath)[1].lower(),
                     "size_mb": round(size_mb, 2),
                     "domain": "LocalLibrary",
                     "id": r['id'] # Keep ID for updates if needed
                 })
    elif scope == "Mods":
         cursor = conn.execute("SELECT * FROM installed_mods")
         rows = cursor.fetchall()
         # Reconstruct item dict for mods
         for r in rows:
             if r['install_path'] and os.path.exists(r['install_path']):
                 fpath = r['install_path']
                 size_mb = os.path.getsize(fpath) / (1024 * 1024)
                 items_to_process.append({
                     "filename": r['mod_name'], 
                     "file_path": fpath,
                     "extension": os.path.splitext(fpath)[1].lower(),
                     "size_mb": round(size_mb, 2),
                     "domain": "ModManager"
                 })
    conn.close()
    
    def _bg_process(items, sc):
        print(f"Processing {len(items)} items for scope {sc}...")
        for item in items:
            apply_rules(item, scope=sc)
            
    background_tasks.add_task(_bg_process, items_to_process, scope)
    
    return {"message": f"Execution started for {len(items_to_process)} items in scope {scope}"}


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

@app.post("/api/mods/install")
def install_mod(request: InstallModRequest, background_tasks: BackgroundTasks):
    try:
        # Update to use wrapper
        background_tasks.add_task(install_mod_wrapper, request.file_path, request.game)
        return {"message": f"Installation started for {request.file_path} ({request.game})"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        print(f"Install error: {e}")
        raise HTTPException(status_code=500, detail="Internal Server Error during mod installation")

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
        result = save_perchance_session(metadata, files)
        return result
    except Exception as e:
        import traceback
        print(f"Tool Save Error: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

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

class ScanRequest(BaseModel):
    path: str

@app.get("/api/status")
def get_status():
    return {"status": "alive", "message": "Python Engine is Ready"}

@app.get("/api/settings/{key}")
def get_setting(key: str):
    conn = get_db_connection()
    cursor = conn.execute("SELECT value FROM global_settings WHERE key = ?", (key,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return {"value": None}
    return {"value": row['value']}

@app.put("/api/settings/{key}")
async def update_setting(key: str, req: Request):
    data = await req.json()
    value_str = data.get("value") if isinstance(data, dict) and "value" in data else json.dumps(data)
    conn = get_db_connection()
    conn.execute('''
        INSERT INTO global_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value
    ''', (key, str(value_str)))
    conn.commit()
    conn.close()
    return {"message": "Saved"}

@app.post("/api/scan")
async def trigger_scan(background_tasks: BackgroundTasks):
    global_tasks["queue"].append({
        "id": str(uuid.uuid4()),
        "name": "Global Engine Scan",
        "func": run_global_scan
    })
    return {"message": "Global scanning queued in task engine"}

# --- Heavy Task Endpoints (Separated from Scan) ---

class VideoPreviewRequest(BaseModel):
    num_clips: int = 5
    clip_duration: float = 2.0

@app.post("/api/tasks/generate_video_previews")
async def trigger_generate_video_previews(req: VideoPreviewRequest):
    """
    Triggers the heavy FFmpeg video preview generation task.
    Using hash-based caching and batching (Sema 3).
    """
    global_tasks["queue"].append({
        "id": str(uuid.uuid4()),
        "name": f"Video Preview Generation ({req.num_clips} clips × {req.clip_duration}s)",
        "func": run_generate_video_previews,
        "kwargs": {"num_clips": req.num_clips, "clip_duration": req.clip_duration}
    })
    return {"message": "Video preview generation queued"}

_thumbnail_task_running = False

@app.get("/api/tasks/generate_thumbnails/status")
def get_thumbnail_task_status():
    return {"is_running": _thumbnail_task_running or global_tasks["active"] > 0}

@app.post("/api/tasks/generate_thumbnails")
async def trigger_generate_thumbnails():
    """Triggers thumbnail generation for images (heavy task, batched)."""
    global_tasks["queue"].append({
        "id": str(uuid.uuid4()),
        "name": "Image Thumbnail Generation",
        "func": run_generate_image_thumbnails
    })
    return {"message": "Image thumbnail generation queued"}

# Endpoint to serve video previews
@app.get("/api/preview/{media_id}")
def serve_video_preview(media_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT file_path FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        raise HTTPException(status_code=404, detail="Media not found")
        
    preview_path = preview_cache_path(media_id, row["file_path"])
    
    if cache_is_fresh(preview_path, row["file_path"]):
        return FileResponse(
            preview_path,
            media_type="video/webm",
            headers={"Cache-Control": "no-cache"},
        )
    raise HTTPException(status_code=404, detail="Preview not found or stale")


@app.get("/api/thumbnail/{media_id}")
def serve_thumbnail(media_id: int):
    """Serve a stable ID-based thumbnail, generating it on demand when needed."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT file_path, file_type FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()

    if not row or not os.path.exists(row["file_path"]):
        raise HTTPException(status_code=404, detail="Media not found")

    file_path = row["file_path"]
    file_type = row["file_type"]

    if file_type == "image" and os.path.splitext(file_path)[1].lower() == '.svg':
        return FileResponse(file_path, media_type="image/svg+xml",
                            headers={"Cache-Control": "no-cache"})

    thumb_path = thumbnail_cache_path(media_id, file_path)

    # Return the cached thumbnail only while it is at least as new as the source.
    if cache_is_fresh(thumb_path, file_path):
        return FileResponse(thumb_path, media_type="image/webp",
                            headers={"Cache-Control": "no-cache"})

    # On-the-fly generation
    import cv2
    from PIL import Image as PilImage
    THUMB_SIZE = (400, 400)  # max dimension
    try:
        if file_type == "video":
            cap = cv2.VideoCapture(file_path)
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, total // 3))
            ret, frame = cap.read()
            cap.release()
            if not ret:
                raise HTTPException(status_code=404, detail="Could not extract video frame")
            h, w = frame.shape[:2]
            scale = min(THUMB_SIZE[0] / w, THUMB_SIZE[1] / h)
            new_w, new_h = int(w * scale), int(h * scale)
            resized = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)
            img = PilImage.fromarray(rgb)
        else:
            if not generate_image_thumbnail(file_path, thumb_path, max_size=THUMB_SIZE[0]):
                raise HTTPException(status_code=500, detail="Could not generate image thumbnail")
            return FileResponse(thumb_path, media_type="image/webp",
                                headers={"Cache-Control": "no-cache"})

        # WebP requires RGB or RGBA
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")

        img.save(thumb_path, "WebP", quality=82, method=4)
        return FileResponse(thumb_path, media_type="image/webp",
                            headers={"Cache-Control": "no-cache"})
    except HTTPException:
        raise
    except Exception as e:
        print(f"[Thumbnail ERR] id={media_id} path={file_path} err={e}")
        raise HTTPException(status_code=500, detail=f"Thumbnail generation failed: {e}")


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
    cursor.execute("SELECT file_path FROM media_assets WHERE id = ?", (media_id,))
    row = cursor.fetchone()
    conn.close()
    if not row or not os.path.exists(row["file_path"]):
        raise HTTPException(status_code=404, detail="Media not found")
    return FileResponse(row["file_path"])


@app.get("/api/media")
def get_media(sort_by: str = "date_added", order: str = "desc", group_by: str = "none"):
    # Build ORDER BY clause securely
    sort_mapping = {
        "name": "m.file_name",
        "size": "m.size",
        "date_added": "m.created_at",
        "date_modified": "m.date_modified",
        "type": "m.file_type",
        "path": "m.file_path",
        "album": "a.name",
        "rating": "m.rating",
        "duration": "m.duration",
        "resolution": "m.resolution",
    }
    
    order_col = sort_mapping.get(sort_by, "m.created_at")
    order_dir = "ASC" if order.lower() == "asc" else "DESC"

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(f'''
        SELECT m.*, a.name as album_name,
               (SELECT json_group_array(t.name) 
                FROM media_tags mt 
                JOIN tags t ON mt.tag_id = t.id 
                WHERE mt.media_id = m.id
                  AND t.is_active = 1
                  AND UPPER(t.name) NOT IN ('FAV', 'HIDDEN')) as tag_list,
               (SELECT json_group_array(c.name)
                FROM character_media cm
                JOIN characters c ON cm.character_id = c.id
                WHERE cm.media_asset_id = m.id) as character_list
        FROM media_assets m
        LEFT JOIN albums a ON m.album_id = a.id
        WHERE (a.is_active = 1 OR m.album_id IS NULL)
        ORDER BY {order_col} {order_dir}, m.id DESC
    ''')
    rows = cursor.fetchall()
    conn.close()
    
    # Convert rows to dicts
    assets = []
    for row in rows:
        d = dict(row)
        d['album'] = d.get('album_name') or ""
        d['is_favorite'] = bool(d.get('is_favorite'))
        d['is_hidden'] = bool(d.get('is_hidden'))
        tags_raw = d.get('tag_list', "[]")
        try:
            d['tags'] = json.loads(tags_raw) if tags_raw else []
        except Exception:
            d['tags'] = []
            
        try:
            d['characters'] = json.loads(d.get('character_list', "[]"))
        except Exception:
            d['characters'] = []
            
        d.pop('album_name', None)
        d.pop('tag_list', None)
        d.pop('character_list', None)
        assets.append(d)
        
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
    if not os.path.exists(filepath):
        raise HTTPException(status_code=404, detail="File not found")
    
    file_size = os.path.getsize(filepath)
    content_type = "video/mp4" # Default for streaming compatibility
    if filepath.lower().endswith('.webm'): content_type = "video/webm"
    elif filepath.lower().endswith('.mkv'): content_type = "video/x-matroska"
    elif filepath.lower().endswith(('.jpg', '.jpeg')): content_type = "image/jpeg"
    elif filepath.lower().endswith('.png'): content_type = "image/png"
    elif filepath.lower().endswith('.webp'): content_type = "image/webp"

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
    try:
        cursor = conn.execute("SELECT file_path FROM media_assets WHERE id = ?", (asset_id,))
        row = cursor.fetchone()
        if not row:
            return {"status": "missing", "id": asset_id}

        file_path = row['file_path']
        if os.path.exists(file_path):
            os.remove(file_path)

        remove_media_cache(asset_id, file_path)
        delete_media_asset_record(conn, asset_id)
        conn.commit()
        return {"status": "deleted", "id": asset_id, "file_path": file_path}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.delete("/api/media/{asset_id}")
def delete_media_asset(asset_id: int):
    try:
        result = _delete_media_asset_sync(asset_id)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"OS Delete failed: {str(exc)}") from exc

    if result["status"] == "missing":
        raise HTTPException(status_code=404, detail="Asset not found")
    return {"message": "Asset deleted", "id": asset_id}


async def bulk_delete_media_task(ids: List[int], log_callback=None):
    """Delete a selection as one queue job with child-item progress/results."""
    unique_ids = list(dict.fromkeys(ids))
    total = len(unique_ids)
    deleted = []
    failed = []

    for index, asset_id in enumerate(unique_ids, start=1):
        if global_tasks["kill_current"]:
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

    if log_callback and not global_tasks["kill_current"]:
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
    global_tasks["queue"].append({
        "id": task_id,
        "name": f"Delete {len(unique_ids)} media files",
        "func": bulk_delete_media_task,
        "args": [unique_ids],
    })
    return {
        "status": "enqueued",
        "task_id": task_id,
        "count": len(unique_ids),
        "message": f"Queued deletion of {len(unique_ids)} media files",
    }

@app.post("/api/tools/open_file")
def open_file(req: PathRequest):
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
            conn.execute("UPDATE media_assets SET file_name = ?, file_path = ? WHERE id = ?", (new_name, new_path, asset_id))
            renamed.append(asset_id)
        except Exception as e:
            errors.append({"id": asset_id, "error": str(e)})
            
    conn.commit()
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
            conn.execute("UPDATE media_assets SET file_path = ? WHERE id = ?", (new_p, aid))
            moved.append(aid)
        except Exception as e:
            errors.append({"id": aid, "error": str(e)})
    conn.commit()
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
        
    try:
        thumbnail_cache_path(asset_id, old_path)
        preview_cache_path(asset_id, old_path)
        os.rename(old_path, new_path)
    except Exception as e:
        conn.close()
        raise HTTPException(status_code=500, detail=f"OS Rename failed: {str(e)}")
        
    conn.execute("UPDATE media_assets SET file_name = ?, file_path = ? WHERE id = ?", (new_name, new_path, asset_id))
    conn.commit()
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
            
        try:
            thumbnail_cache_path(asset_id, old_path)
            preview_cache_path(asset_id, old_path)
            import shutil
            shutil.move(old_path, new_path)
        except Exception as e:
            conn.close()
            raise HTTPException(status_code=500, detail=f"OS Move failed: {str(e)}")
            
        conn.execute("UPDATE media_assets SET file_path = ? WHERE id = ?", (new_path, asset_id))
    
    conn.commit()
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

@app.get("/api/manage/sources/scan_locations")
def get_scan_locations():
    conn = get_db_connection()
    cursor = conn.execute("SELECT * FROM scan_locations ORDER BY created_at DESC")
    locs = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return locs

@app.post("/api/manage/sources/scan_locations")
def add_scan_location(req: ScanLocationUpdate):
    conn = get_db_connection()
    try:
        cursor = conn.execute(
            "INSERT INTO scan_locations (path, images_enabled, videos_enabled, is_active) VALUES (?, ?, ?, ?)",
            (req.path, req.images_enabled, req.videos_enabled, req.is_active)
        )
        new_id = cursor.lastrowid
        conn.commit()
    except Exception as e:
        conn.close()
        raise HTTPException(status_code=400, detail=str(e))
    conn.close()
    return {"message": "Success", "id": new_id}

@app.put("/api/manage/sources/scan_locations/{loc_id}")
def update_scan_location(loc_id: int, req: ScanLocationUpdate):
    conn = get_db_connection()
    conn.execute(
        "UPDATE scan_locations SET path=?, images_enabled=?, videos_enabled=?, is_active=? WHERE id=?",
        (req.path, req.images_enabled, req.videos_enabled, req.is_active, loc_id)
    )
    conn.commit()
    conn.close()
    return {"message": "Success"}

@app.delete("/api/manage/sources/scan_locations/{loc_id}")
def delete_scan_location(loc_id: int):
    conn = get_db_connection()
    conn.execute("DELETE FROM scan_locations WHERE id=?", (loc_id,))
    conn.commit()
    conn.close()
    return {"message": "Deleted"}

class SourceUpdateSchema(BaseModel):
    name: str = None
    is_active: bool = None

class TagCreateRequest(BaseModel):
    name: str
    is_active: Optional[bool] = True
    avatar_id: Optional[int] = None
    aliases: List[str] = Field(default_factory=list)
    parent_id: Optional[int] = None

class TagUpdateRequest(BaseModel):
    name: Optional[str] = None
    is_active: Optional[bool] = None
    avatar_id: Optional[int] = None
    aliases: Optional[List[str]] = None
    parent_id: Optional[int] = None


RESERVED_MEDIA_STATE_TAGS = {"FAV", "HIDDEN"}


def _ensure_taxonomy_tag_name(name: str):
    if name.strip().upper() in RESERVED_MEDIA_STATE_TAGS:
        raise HTTPException(
            status_code=400,
            detail="FAV and HIDDEN are reserved media states, not taxonomy tags",
        )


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

# --- Albums Management ---
@app.get("/api/manage/sources/albums")
def manage_get_albums():
    conn = get_db_connection()
    cursor = conn.execute("SELECT id, name, is_active FROM albums ORDER BY name ASC")
    res = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return res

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
        SELECT id, name, is_active, avatar_id, aliases, parent_id
        FROM tags
        WHERE UPPER(name) NOT IN ('FAV', 'HIDDEN')
        ORDER BY name ASC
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

@app.post("/api/manage/sources/tags")
def manage_create_tag(req: TagCreateRequest):
    conn = get_db_connection()
    try:
        tag_name = req.name.strip()
        if not tag_name:
            raise HTTPException(status_code=400, detail="Tag name cannot be empty")
        _ensure_taxonomy_tag_name(tag_name)
        _validate_tag_parent(conn, None, req.parent_id)
        cursor = conn.execute(
            "INSERT INTO tags (name, is_active, avatar_id, aliases, parent_id) VALUES (?, ?, ?, ?, ?)",
            (tag_name, 1 if req.is_active else 0, req.avatar_id, json.dumps(req.aliases), req.parent_id)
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
            assignments.append("avatar_id = ?")
            values.append(req.avatar_id)
        if "aliases" in supplied:
            assignments.append("aliases = ?")
            values.append(json.dumps(req.aliases or []))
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
    normalized_tags = []
    for tag_name in req.tags:
        t_name = tag_name.strip()
        if not t_name:
            continue
        _ensure_taxonomy_tag_name(t_name)
        normalized_tags.append(t_name)

    conn = get_db_connection()
    try:
        cursor = conn.execute("SELECT id FROM media_assets WHERE id = ?", (asset_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Asset not found")

        # Clear existing mapping for this asset only after the complete request
        # has been validated so a reserved legacy state cannot erase taxonomy.
        conn.execute("DELETE FROM media_tags WHERE media_id = ?", (asset_id,))

        for t_name in normalized_tags:
            cursor = conn.execute("SELECT id FROM tags WHERE name = ?", (t_name,))
            res = cursor.fetchone()
            if res:
                tag_id = res['id']
                # A tag selected for an asset is active taxonomy again. Without
                # this, the relationship is saved but immediately hidden by the
                # media serializer's active-tag filter.
                conn.execute("UPDATE tags SET is_active = 1 WHERE id = ?", (tag_id,))
            else:
                cursor = conn.execute("INSERT INTO tags (name, is_active) VALUES (?, 1)", (t_name,))
                tag_id = cursor.lastrowid

            try:
                conn.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (?, ?)", (asset_id, tag_id))
            except sqlite3.IntegrityError:
                pass # Skip duplicates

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

@app.put("/api/media/{asset_id}/custom_fields")
def update_media_custom_fields(asset_id: int, req: CustomFieldsRequest):
    conn = get_db_connection()
    cursor = conn.execute("SELECT id FROM media_assets WHERE id = ?", (asset_id,))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="Asset not found")
        
    conn.execute("UPDATE media_assets SET custom_fields = ? WHERE id = ?", (json.dumps(req.custom_fields), asset_id))
    conn.commit()
    conn.close()
    return {"message": "Custom fields updated"}

@app.get("/api/media/{asset_id}/related")
def get_related_media(asset_id: int):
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
        query = """
        WITH Target_Chars AS (SELECT character_id FROM character_media WHERE media_asset_id = ?),
             Target_Tags AS (SELECT tag_id FROM media_tags WHERE media_id = ?),
             Target_Album AS (SELECT album_id FROM media_assets WHERE id = ?)
        SELECT *
        FROM (
            SELECT m.*,
                   (SELECT COUNT(*) FROM character_media cm WHERE cm.media_asset_id = m.id AND cm.character_id IN Target_Chars) * 5 +
                   (SELECT COUNT(*) FROM media_tags mt WHERE mt.media_id = m.id AND mt.tag_id IN Target_Tags) * 2 +
                   CASE WHEN m.album_id = (SELECT album_id FROM Target_Album) AND m.album_id IS NOT NULL THEN 1 ELSE 0 END AS match_score
            FROM media_assets m
            WHERE m.id != ?
              AND COALESCE(m.is_hidden, 0) = 0
              AND NOT EXISTS (
                  SELECT 1
                  FROM media_tags hidden_mt
                  JOIN tags hidden_t ON hidden_t.id = hidden_mt.tag_id
                  WHERE hidden_mt.media_id = m.id
                    AND hidden_t.is_active = 1
                    AND UPPER(hidden_t.name) = 'HIDDEN'
              )
        ) AS scored
        WHERE match_score > 0
        ORDER BY match_score DESC, created_at DESC
        LIMIT 20
        """
        cursor.execute(query, (asset_id, asset_id, asset_id, asset_id))
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()

@app.post("/api/upload_asset")
async def upload_asset(file: UploadFile = File(...)):
    # specialized avatar/banner upload path
    upload_dir = os.path.join("data", "avatars")
    os.makedirs(upload_dir, exist_ok=True)
    
    import uuid
    ext = os.path.splitext(file.filename)[1]
    new_filename = f"{uuid.uuid4().hex}{ext}"
    file_path = os.path.join(upload_dir, new_filename)
    
    # Save file
    with open(file_path, "wb") as buffer:
        buffer.write(await file.read())
        
    # Get dimensions if it's an image
    w, h, size_bytes = 0, 0, os.path.getsize(file_path)
    from PIL import Image
    try:
        with Image.open(file_path) as img:
            w, h = img.size
    except Exception:
        pass
        
    # Register as hidden media asset
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO media_assets (file_path, file_type, file_name, is_hidden, width, height, size)
        VALUES (?, ?, ?, 1, ?, ?, ?)
    """, (file_path, "image", file.filename, w, h, size_bytes))
    asset_id = cursor.lastrowid
    conn.commit()
    conn.close()
    
    return {"message": "Success", "asset_id": asset_id, "file_path": file_path}

# ==========================================

class CharacterCreate(BaseModel):
    name: str
    alias: Optional[str] = None
    bio: Optional[str] = None
    age: Optional[int] = None
    nationality: Optional[str] = None
    gender: Optional[str] = None
    race: Optional[str] = None
    avatar_id: Optional[int] = None
    banner_id: Optional[int] = None
    rating: Optional[int] = 0
    tags: Optional[str] = '[]'
    custom_fields: Optional[str] = '{}'
    root_folder: Optional[str] = None

@app.get("/api/characters")
def get_characters():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT c.*, 
               (SELECT COUNT(*) FROM character_media cm WHERE cm.character_id = c.id) as media_count,
               (SELECT COUNT(*) FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.file_type = 'video') as video_count,
               (SELECT COUNT(*) FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.file_type = 'image') as image_count,
               (SELECT COUNT(DISTINCT m.album_id) FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.album_id IS NOT NULL) as album_count,
               (SELECT COUNT(DISTINCT mt.tag_id) FROM character_media cm JOIN media_tags mt ON cm.media_asset_id = mt.media_id WHERE cm.character_id = c.id) as media_tag_count,
               (SELECT m.id FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.file_type = 'image' ORDER BY m.created_at DESC LIMIT 1) as fallback_avatar_id,
               (SELECT m.id FROM character_media cm JOIN media_assets m ON cm.media_asset_id = m.id WHERE cm.character_id = c.id AND m.file_type = 'image' AND m.width > m.height ORDER BY m.created_at DESC LIMIT 1) as fallback_banner_id
        FROM characters c
        ORDER BY c.name ASC
    """)
    chars = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return chars

@app.post("/api/characters")
def create_character(char: CharacterCreate):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("""
            INSERT INTO characters (name, alias, bio, age, nationality, gender, race, avatar_id, banner_id, rating, tags, custom_fields, root_folder)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (char.name, char.alias, char.bio, char.age, char.nationality, char.gender, char.race, char.avatar_id, char.banner_id, char.rating, char.tags, char.custom_fields, char.root_folder))
        conn.commit()
        char_id = cursor.lastrowid
        return {"message": "Character created", "id": char_id}
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=400, detail="Character name might already exist")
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
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM characters WHERE id = ?", (char_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Character not found")
    return dict(row)

@app.put("/api/characters/{char_id}")
def update_character(char_id: int, updates: Dict[str, Any]):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    # Exclude id and created_at from updates
    fields = []
    values = []
    for k, v in updates.items():
        if k not in ['id', 'created_at', 'media_count']:
            fields.append(f"{k} = ?")
            values.append(v)
            
    if not fields:
        return {"message": "No changes"}
        
    values.append(char_id)
    cursor.execute(f"UPDATE characters SET {', '.join(fields)} WHERE id = ?", values)
    conn.commit()
    conn.close()
    return {"message": "Character updated"}

@app.delete("/api/characters/{char_id}")
def delete_character(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM character_media WHERE character_id = ?", (char_id,))
    cursor.execute("DELETE FROM characters WHERE id = ?", (char_id,))
    conn.commit()
    conn.close()
    return {"message": "Character deleted"}

@app.get("/api/characters/{char_id}/media")
def get_character_media(char_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT m.* 
        FROM media_assets m
        JOIN character_media cm ON m.id = cm.media_asset_id
        WHERE cm.character_id = ?
    """, (char_id,))
    media = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return media

class AddMediaRequest(BaseModel):
    media_ids: List[int]

@app.post("/api/characters/{char_id}/media")
def add_character_media(char_id: int, request: AddMediaRequest):
    if not request.media_ids:
        raise HTTPException(status_code=400, detail="No media_ids provided")
        
    conn = get_db_connection()
    cursor = conn.cursor()
    added = 0
    for m_id in request.media_ids:
        try:
            cursor.execute("INSERT INTO character_media (character_id, media_asset_id) VALUES (?, ?)", (char_id, m_id))
            # Also add character name as a tag for legacy compatibility and visual filtering
            cursor.execute("SELECT name FROM characters WHERE id = ?", (char_id,))
            c_row = cursor.fetchone()
            if c_row:
                char_name = c_row['name']
                cursor.execute("SELECT id FROM tags WHERE name = ?", (char_name,))
                t_row = cursor.fetchone()
                if t_row:
                    tag_id = t_row['id']
                else:
                    cursor.execute("INSERT INTO tags (name, is_active) VALUES (?, 1)", (char_name,))
                    tag_id = cursor.lastrowid
                try:
                    cursor.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (?, ?)", (m_id, tag_id))
                except sqlite3.IntegrityError:
                    pass
            added += 1
        except sqlite3.IntegrityError:
            pass # Already linked
    conn.commit()
    conn.close()
    return {"message": f"Added {added} media assets to character"}

@app.delete("/api/characters/{char_id}/media/{media_id}")
def remove_character_media(char_id: int, media_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM character_media WHERE character_id = ? AND media_asset_id = ?", (char_id, media_id))
    conn.commit()
    conn.close()
    return {"message": "Media removed from character"}

@app.post("/api/media/{media_id}/open_native")
def open_native(media_id: int):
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
def open_location(req: OpenLocationRequest):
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
                    error_count += 1
                    continue
                    
                try:
                    _size, _modified, resolution, _duration = _get_file_metadata(path, ftype)
                    w, h = _parse_resolution(resolution)
                    
                    if w and h and w > 0 and h > 0:
                        cursor.execute(
                            "UPDATE media_assets SET width = ?, height = ?, resolution = ? WHERE id = ?",
                            (w, h, resolution, r["id"])
                        )
                        fixed_count += 1
                    else:
                        error_count += 1
                except Exception as e:
                    print(f"Error processing {path}: {e}")
                    error_count += 1
            
            conn.commit()
        except Exception as e:
            print(f"Batch commit error: {e}")
            conn.rollback()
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
def fix_dimensions(req: FixDimensionsRequest):
    if not req.ids:
        return {"message": "No files selected."}
    
    task_id = str(uuid.uuid4())
    global_tasks["queue"].append({
        "id": task_id,
        "name": f"Repairing Dimensions ({len(req.ids)} files)",
        "func": fix_dimensions_task,
        "args": [req.ids]
    })
    
    return {
        "message": f"Task enqueued: Repairing {len(req.ids)} files.",
        "task_id": task_id
    }

@app.post("/api/maintenance/repair_metadata")
def repair_metadata():
    from scanner import run_metadata_backfill
    task_id = str(uuid.uuid4())
    global_tasks["queue"].append({
        "id": task_id,
        "name": "Repairing Dimensions & Metadata",
        "func": run_metadata_backfill,
        "args": []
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

    for row in rows:
        remove_media_cache(row["id"], row["file_path"])
        delete_media_asset_record(conn, row["id"])
        
    deleted_paths = [r["file_path"] for r in rows]
    conn.commit()
    conn.close()
    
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
            try:
                # remove drive letter (C:\) or leading slashes to append to isolate_dir
                path_without_drive = os.path.splitdrive(original_path)[1].lstrip("\\/")
                target_path = os.path.join(isolate_dir, path_without_drive)
                os.makedirs(os.path.dirname(target_path), exist_ok=True)
                shutil.move(original_path, target_path)
                remove_media_cache(r["id"], original_path)
                delete_media_asset_record(conn, r["id"])
                moved_count += 1
            except Exception as e:
                print(f"Failed to move {original_path}: {e}")
                errors_count += 1
                
    conn.commit()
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
    uvicorn.run(app, host="0.0.0.0", port=8000)
