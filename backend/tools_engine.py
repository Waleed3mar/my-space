import os
import json
import shutil
import hashlib
from typing import List
from database import get_db_connection

TOOLS_DATA_DIR = "tools_data/perchance"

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
        # Calculate Hash for Deduplication
        file_bytes = file.file.read()
        file.file.seek(0)
        file_hash = hashlib.sha256(file_bytes).hexdigest()
        
        # Check if this exact image exists in the DB
        cursor.execute("SELECT id FROM ai_session_images WHERE file_hash = ?", (file_hash,))
        if cursor.fetchone():
            continue # Skip duplicates
            
        filename = file.filename
        file_path = os.path.join(session_dir, filename)
        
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
        
        try:
            cursor.execute('''
                INSERT OR IGNORE INTO media_assets (file_path, file_type, file_name, source_domain, tags)
                VALUES (?, ?, ?, ?, ?)
            ''', (os.path.abspath(file_path), file_type, safe_filename, domain, json.dumps([title])))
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
    
    # Get all sessions ordered by date
    cursor.execute('''
        SELECT * FROM ai_sessions ORDER BY created_at DESC
    ''')
    sessions = [dict(row) for row in cursor.fetchall()]
    
    # Attaching the first image as thumbnail for each session
    # Doing this in python to avoid complex group by logic for now, or could do a join
    for session in sessions:
        cursor.execute('''
            SELECT file_path FROM ai_session_images WHERE session_id = ? LIMIT 1
        ''', (session['id'],))
        row = cursor.fetchone()
        session['thumbnail'] = row['file_path'] if row else None
        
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
    
    # 1. Get images to check paths (optional, but good for verification)
    # 2. Delete from DB
    cursor.execute('DELETE FROM ai_session_images WHERE session_id = ?', (session_id,))
    cursor.execute('DELETE FROM ai_sessions WHERE id = ?', (session_id,))
    conn.commit()
    conn.close()
    
    # 3. Delete Folder
    session_dir = os.path.join(TOOLS_DATA_DIR, str(session_id))
    if os.path.exists(session_dir):
        shutil.rmtree(session_dir)
        
    return {"message": "Session deleted"}
