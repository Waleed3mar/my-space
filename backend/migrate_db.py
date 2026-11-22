import sqlite3
import json
import os
from database import DB_NAME, get_db_connection

def migrate():
    if not os.path.exists(DB_NAME):
        print("Database not found! Migration cancelled.")
        return

    conn = get_db_connection()
    cursor = conn.cursor()

    print("Starting database migration to Relational Structure...")

    # Fetch all media
    cursor.execute("SELECT id, album, tags FROM media_assets")
    media_records = cursor.fetchall()
    
    albums_cache = {}
    tags_cache = {}

    for row in media_records:
        m_id = row['id']
        m_album_str = row['album']
        m_tags_str = row['tags']
        
        # Process Album
        if m_album_str and m_album_str.strip():
            album_name = m_album_str.strip()
            if album_name not in albums_cache:
                cursor.execute("SELECT id FROM albums WHERE name = ?", (album_name,))
                res = cursor.fetchone()
                if res:
                    albums_cache[album_name] = res['id']
                else:
                    cursor.execute("INSERT INTO albums (name, is_active) VALUES (?, 1)", (album_name,))
                    albums_cache[album_name] = cursor.lastrowid
                    print(f"  + Created Album: {album_name}")
            
            # Update media_assets with album_id
            cursor.execute("UPDATE media_assets SET album_id = ? WHERE id = ?", (albums_cache[album_name], m_id))

        # Process Tags
        if m_tags_str and m_tags_str.strip():
            try:
                tags_list = json.loads(m_tags_str)
                if isinstance(tags_list, list):
                    for tag in tags_list:
                        if not isinstance(tag, str): continue
                        tag_name = tag.strip()
                        if not tag_name: continue
                        
                        if tag_name not in tags_cache:
                            cursor.execute("SELECT id FROM tags WHERE name = ?", (tag_name,))
                            res = cursor.fetchone()
                            if res:
                                tags_cache[tag_name] = res['id']
                            else:
                                cursor.execute("INSERT INTO tags (name, is_active) VALUES (?, 1)", (tag_name,))
                                tags_cache[tag_name] = cursor.lastrowid
                                print(f"  + Created Tag: {tag_name}")
                                
                        # Insert into media_tags (IGNORE duplicate conflicts)
                        try:
                            cursor.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (?, ?)", (m_id, tags_cache[tag_name]))
                        except sqlite3.IntegrityError:
                            pass # Already mapped
            except json.JSONDecodeError:
                pass

    print("Migrating Scan Locations from Settings...")
    try:
        cursor.execute("SELECT value FROM settings WHERE key = 'scan_locations'")
        settings_res = cursor.fetchone()
        if settings_res and settings_res['value']:
            try:
                locations = json.loads(settings_res['value'])
                if isinstance(locations, list):
                    for loc in locations:
                        path = loc.get('path')
                        if not path: continue
                        is_active = 1 if loc.get('enabled', True) else 0
                        images_e = 1 if loc.get('images', True) else 0
                        videos_e = 1 if loc.get('videos', True) else 0
                        
                        try:
                            cursor.execute("INSERT INTO scan_locations (path, is_active, images_enabled, videos_enabled, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)",
                                           (path, is_active, images_e, videos_e))
                        except sqlite3.IntegrityError:
                            pass
            except json.JSONDecodeError:
                pass
    except sqlite3.OperationalError:
        print("Settings table or scan_locations key not found. Skipping settings migration.")

    conn.commit()
    conn.close()
    print("Migration completed successfully!")

if __name__ == "__main__":
    migrate()
