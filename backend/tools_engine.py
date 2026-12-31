import os
import json
import shutil
import hashlib
from typing import List
from database import delete_media_asset_record, get_db_connection, remove_media_asset_sidecars, sync_media_taxonomy_tags
from scanner import _get_file_metadata, _parse_resolution

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TOOLS_DATA_DIR = os.path.join(_BASE_DIR, "tools_data", "perchance")
MAX_PERCHANCE_FILE_BYTES = 25 * 1024 * 1024

def ensure_tools_dir():
    os.makedirs(TOOLS_DATA_DIR, exist_ok=True)

def save_perchance_session(metadata_json: str, image_files: List):
    ensure_tools_dir()
    
    # Parse metadata
    try:
        metadata = json.loads(metadata_json)
    except json.JSONDecodeError:
        metadata = {}

    title = str(metadata.get("title", "Untitled Session")).strip()
    prompt = metadata.get("prompt", "")
    negative_prompt = metadata.get("negative_prompt", "")
    seed = metadata.get("seed", "")
    generator_url = metadata.get("generator_url", "")
    notes = metadata.get("notes", "")

    conn = get_db_connection()
    cursor = conn.cursor()
    
    # Check if session exists
    cursor.execute('SELECT id FROM ai_sessions WHERE title = ?', (title,))
    existing = cursor.fetchone()
    
    if existing:
        session_id = existing['id']
    else:
        # Insert session
        cursor.execute('''
            INSERT INTO ai_sessions (title, prompt, negative_prompt, seed, generator_url, notes)
            VALUES (?, ?, ?, ?, ?, ?)
        ''', (title, prompt, negative_prompt, seed, generator_url, notes))
        session_id = cursor.lastrowid
    
    # Create session folder
    session_dir = os.path.join(TOOLS_DATA_DIR, str(session_id))
    os.makedirs(session_dir, exist_ok=True)
    
    saved_images = []
    
    # Metadata for images might be passed as "image_meta" in the main metadata dict
    # Expected format: {"image_meta": {"0": {...}, "1": {...}}} mapping index to meta
    image_meta_map = metadata.get("image_meta", {})
    
    # Save images
    for idx, file in enumerate(image_files):
        file.file.seek(0, os.SEEK_END)
        file_size_on_upload = file.file.tell()
        file.file.seek(0)
        if file_size_on_upload > MAX_PERCHANCE_FILE_BYTES:
            raise ValueError("Perchance files must be 25 MB or smaller")

        # Calculate Hash for Deduplication
        file_bytes = file.file.read()
        file.file.seek(0)
        file_hash = hashlib.sha256(file_bytes).hexdigest()
        
        # Check if this exact image exists in the DB
        cursor.execute("SELECT id FROM ai_session_images WHERE file_hash = ?", (file_hash,))
        if cursor.fetchone():
            continue # Skip duplicates
            
        filename = os.path.basename(file.filename or f"image-{idx}") or f"image-{idx}"
        
        # If the file exists on disk with the same name, we can append a random str or just use the hash!
        # Since hash is unique, let's prefix it to guarantee safely avoiding overwrites if name collides
        safe_filename = f"{file_hash[:8]}_{filename}"
        file_path = os.path.join(session_dir, safe_filename)
        
        with open(file_path, "wb") as f:
            f.write(file_bytes)
            
        # Get specific metadata for this image index
        img_meta_json = json.dumps(image_meta_map.get(str(idx), {}))
        
        cursor.execute('''
            INSERT INTO ai_session_images (session_id, file_path, metadata, file_hash)
            VALUES (?, ?, ?, ?)
        ''', (session_id, os.path.abspath(file_path), img_meta_json, file_hash))
        
        # Integrate into Global Media Gallery with Domain Tracking
        import urllib.parse
        domain = urllib.parse.urlparse(generator_url).netloc if generator_url else "Unknown"
        ext = os.path.splitext(filename)[1].lower()
        file_type = "video" if ext in ['.mp4', '.webm', '.avi', '.mov'] else "image"
        file_size, date_modified, resolution, duration = _get_file_metadata(file_path, file_type)
        width, height = _parse_resolution(resolution)
        
        try:
            absolute_path = os.path.abspath(file_path)
            cursor.execute('''
                INSERT OR IGNORE INTO media_assets
                (file_path, file_type, file_name, source_domain, tags,
                 size, date_modified, resolution, width, height, duration)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                absolute_path, file_type, safe_filename, domain, json.dumps([title]),
                file_size, date_modified, resolution, width, height, duration
            ))
            media_row = cursor.execute(
                "SELECT id FROM media_assets WHERE file_path = ?",
                (absolute_path,),
            ).fetchone()
            if media_row:
                sync_media_taxonomy_tags(conn, media_row['id'], [title])
                cols = {row[1] for row in cursor.execute('PRAGMA table_info("media_assets")').fetchall()}
                if "source_available" in cols:
                    thumb_v = None
                    if file_type == "image" and ext == ".svg" and "thumbnail_version" in cols:
                        st = os.stat(absolute_path)
                        thumb_v = f"{st.st_mtime_ns:x}-{st.st_size:x}"
                    if "thumbnail_version" in cols and thumb_v is not None:
                        cursor.execute(
                            "UPDATE media_assets SET source_available = 1, thumbnail_version = ? WHERE id = ?",
                            (thumb_v, media_row['id']),
                        )
                    else:
                        cursor.execute(
                            "UPDATE media_assets SET source_available = 1 WHERE id = ?",
                            (media_row['id'],),
                        )
        except Exception as db_e:
            print("Failed to add to media_assets:", db_e)
            
        saved_images.append(file_path)

    conn.commit()
    conn.close()
    
    return {
        "session_id": session_id,
        "message": f"Saved {len(saved_images)} images to session {session_id}",
        "images": saved_images
    }

def get_sessions():
    conn = get_db_connection()
    cursor = conn.cursor()
    
    # Fetch the thumbnail in the same query; the previous per-session SELECT made
    # this endpoint progressively slower as session history grew.
    cursor.execute('''
        SELECT s.*,
               (
                   SELECT i.file_path
                   FROM ai_session_images i
                   WHERE i.session_id = s.id
                   ORDER BY i.id ASC
                   LIMIT 1
               ) AS thumbnail
        FROM ai_sessions s
        ORDER BY s.created_at DESC
    ''')
    sessions = [dict(row) for row in cursor.fetchall()]

    conn.close()
    return sessions

def get_session_details(session_id):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    cursor.execute('SELECT * FROM ai_sessions WHERE id = ?', (session_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None
        
    session = dict(row)
    
    cursor.execute('SELECT * FROM ai_session_images WHERE session_id = ?', (session_id,))
    images = [dict(r) for r in cursor.fetchall()]
    
    session['images'] = images
    conn.close()
    return session

def delete_perchance_session(session_id):
    conn = get_db_connection()
    cursor = conn.cursor()
    removed_media = 0
    media_rows = []
    marker_sidecars = []

    try:
        # Perchance images are also registered in the shared Gallery.  Capture
        # those paths before deleting the session rows so the Gallery records
        # do not survive as broken/offline cards after the session is removed.
        cursor.execute(
            'SELECT file_path FROM ai_session_images WHERE session_id = ?',
            (session_id,),
        )
        image_paths = [row['file_path'] for row in cursor.fetchall() if row['file_path']]

        for file_path in image_paths:
            cursor.execute(
                'SELECT id, file_path FROM media_assets WHERE file_path = ?',
                (file_path,),
            )
            media_rows.extend(cursor.fetchall())

        for media_row in media_rows:
            marker_sidecars.extend(delete_media_asset_record(conn, media_row['id']))
            removed_media += 1

        cursor.execute('DELETE FROM ai_session_images WHERE session_id = ?', (session_id,))
        cursor.execute('DELETE FROM ai_sessions WHERE id = ?', (session_id,))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    # Derived caches are disposable; remove them after the DB transaction so
    # a cache cleanup failure can never leave the database half-deleted.
    try:
        from scanner import remove_media_cache
        for media_row in media_rows:
            remove_media_cache(media_row['id'], media_row['file_path'])
        remove_media_asset_sidecars(marker_sidecars)
    except Exception:
        pass

    session_dir = os.path.join(TOOLS_DATA_DIR, str(session_id))
    if os.path.exists(session_dir):
        shutil.rmtree(session_dir)

    return {"message": "Session deleted", "gallery_media_removed": removed_media}
