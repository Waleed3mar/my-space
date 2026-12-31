import os
import asyncio
import hashlib
import json
from urllib.parse import urlparse, parse_qs, unquote
import yt_dlp
import datetime
import time
from database import get_db_connection, sync_media_taxonomy_tags
from scanner import _get_video_duration, _get_video_resolution

# Lazy import to avoid circular — loaded at call time
def _get_kill_flag():
    try:
        import app as _app
        return _app.global_tasks.get("kill_current", False)
    except Exception:
        return False

EATER_OUTPUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'eater_downloads')
os.makedirs(EATER_OUTPUT_DIR, exist_ok=True)

def get_seconds(hms_str):
    try:
        h, m, s = str(hms_str).split(':')
        return int(h) * 3600 + int(m) * 60 + float(s)
    except Exception:
        return 0

def parse_smart_time(time_str):
    try:
        if not time_str:
            return None

        raw = str(time_str).strip().replace(',', '.')
        h, m, s = 0, 0, 0.0

        if ':' in raw:
            parts = raw.split(':')
            if len(parts) == 2:
                m, s = int(parts[0]), float(parts[1])
            elif len(parts) == 3:
                h, m, s = int(parts[0]), int(parts[1]), float(parts[2])
            else:
                return None
        else:
            # Backward-compatible dotted syntax: m.ss or h.mm.ss.
            parts = raw.split('.')
            if any(not part.isdigit() for part in parts):
                return None
            numbers = [int(part) for part in parts]
            if len(numbers) == 1:
                s = numbers[0]
            elif len(numbers) == 2:
                m, s = numbers
            elif len(numbers) == 3:
                h, m, s = numbers
            else:
                return None

        total_seconds = h * 3600 + m * 60 + s
        if total_seconds < 0:
            return None

        h = int(total_seconds // 3600)
        m = int((total_seconds % 3600) // 60)
        s = total_seconds % 60
        if abs(s - round(s)) < 0.0005:
            second_text = f"{int(round(s)):02d}"
        else:
            second_text = f"{s:06.3f}".rstrip('0').rstrip('.')

        return f"{h:02d}:{m:02d}:{second_text}"
    except (TypeError, ValueError):
        return None

def get_clean_domain(url):
    try:
        netloc = urlparse(url).netloc
        if ':' in netloc: netloc = netloc.split(':')[0]
        parts = netloc.split('.')
        if len(parts) >= 2: return parts[-2]
        return parts[0]
    except: return "Unknown"

def extract_smart_filename(url):
    try:
        parsed = urlparse(url)
        params = parse_qs(parsed.query)
        candidate = ""
        if 'dload' in params: candidate = params['dload'][0]
        elif 'filename' in params: candidate = params['filename'][0]
        else: candidate = os.path.basename(parsed.path)
        
        candidate = unquote(candidate)
        if "]" in candidate:
            parts = candidate.rsplit(']', 1)
            if len(parts) > 1: clean_name = parts[1].strip()
            else: clean_name = candidate
        else: clean_name = candidate

        clean_name = os.path.splitext(clean_name)[0]
        return "".join(x for x in clean_name if x.isalnum() or x in " -_().&").strip()
    except: return "Video_File"

# Async Wrapper
async def download_segment_task(url: str, start_raw: str, end_raw: str, tags, log_callback):
    loop = asyncio.get_running_loop()
    await loop.run_in_executor(None, _execute_download, url, start_raw, end_raw, tags, log_callback, loop)

def _execute_download(url: str, start_raw: str, end_raw: str, tags, log_callback, loop):
    if isinstance(tags, str):
        tags = [tags]
    normalized_tags = []
    seen_tags = set()
    for tag in tags or []:
        value = str(tag).strip()
        key = value.casefold()
        if value and key not in seen_tags:
            normalized_tags.append(value)
            seen_tags.add(key)
    tags = normalized_tags
    tag_text = " ".join(tags)
    start_hms = parse_smart_time(start_raw)
    end_hms = parse_smart_time(end_raw)
    
    if not start_hms or not end_hms:
        asyncio.run_coroutine_threadsafe(log_callback(f"[Error] Invalid time parse for {start_raw}-{end_raw}", None, "error"), loop)
        raise ValueError(f"Invalid segment time: {start_raw}-{end_raw}")

    hash_str = hashlib.md5(f"{url}{start_hms}{end_hms}".encode('utf-8')).hexdigest()
    
    # Check if already completed
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT status FROM download_history WHERE hash_id = ?", (hash_str,))
    row = c.fetchone()
    if row and row['status'] == 'completed':
        conn.close()
        return
        
    c.execute("""
        INSERT OR REPLACE INTO download_history (hash_id, url, start_time, end_time, tag, status)
        VALUES (?, ?, ?, ?, ?, 'downloading')
    """, (hash_str, url, start_hms, end_hms, tag_text))
    conn.commit()

    try:
        # Check kill flag before starting
        if _get_kill_flag():
            c.execute("UPDATE download_history SET status = 'error' WHERE hash_id = ?", (hash_str,))
            conn.commit()
            conn.close()
            return

        domain = get_clean_domain(url)
        fname = extract_smart_filename(url)
        s_clean = start_hms.replace(':', '.')
        e_clean = end_hms.replace(':', '.')
        
        q_guess = "UNK"
        if "1080" in fname or "1080" in url: q_guess = "1080p"
        elif "720" in fname or "720" in url: q_guess = "720p"
        elif "480" in fname: q_guess = "480p"
        elif "2k" in fname.lower(): q_guess = "2K"
        elif "4k" in fname.lower(): q_guess = "4K"

        name_parts = [fname, f"{s_clean}-{e_clean}", domain]
        name_parts.extend(tags)
        name_parts.append(q_guess)
        final_name = " - ".join(name_parts)
        out_template = os.path.join(EATER_OUTPUT_DIR, f"{final_name}.%(ext)s")
        
        # Try to calculate total seconds for progress fallback
        try:
            total_sec = get_seconds(end_hms) - get_seconds(start_hms)
        except:
            total_sec = 0

        # We need a progress hook to update UI and listen for Kill signal
        def my_hook(d):
            if _get_kill_flag():
                raise Exception("Task abruptly killed by user")
                
            if d['status'] == 'downloading':
                p_val = 0
                if 'downloaded_bytes' in d and 'total_bytes' in d and d['total_bytes'] > 0:
                    p_val = round((d['downloaded_bytes'] / d['total_bytes']) * 100, 1)
                else:
                    p_str = d.get('_percent_str', '').replace('%', '').strip()
                    try: p_val = float(p_str)
                    except: pass
                asyncio.run_coroutine_threadsafe(log_callback(f"[Video Eater] Downloading segment... {p_val}%", p_val, "running"), loop)

        ydl_opts = {
            'format': 'bestvideo+bestaudio/best',
            'outtmpl': out_template,
            'download_sections': [{'start_time': None, 'end_time': None, 'section_ranges': []}],
            'download_ranges': lambda info, ydl: [{
                'start_time': get_seconds(start_hms),
                'end_time': get_seconds(end_hms)
            }],
            'force_keyframes_at_cuts': True,
            'noplaylist': True,
            'quiet': False,
            'concurrent_fragment_downloads': 5,
            'progress_hooks': [my_hook]
        }
        project_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        bin_dir = os.path.join(project_dir, 'bin')
        if os.path.exists(os.path.join(bin_dir, 'ffmpeg.exe')):
            ydl_opts['ffmpeg_location'] = bin_dir

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
            
            # Anti-Lock Measure for WinError 32
            time.sleep(1)
            
            # Find the actual downloaded file by matching the prefix
            import glob
            search_pattern = os.path.join(EATER_OUTPUT_DIR, f"{final_name}.*")
            matching_files = glob.glob(search_pattern)
            
            actual_file = matching_files[0] if matching_files else None
            if not actual_file or not os.path.exists(actual_file):
                raise RuntimeError("Video Eater finished without producing an output file")

            # Movies Registration
            title = fname
            c.execute("INSERT OR IGNORE INTO movies (url, domain, title) VALUES (?, ?, ?)", (url, domain, title))
            c.execute("SELECT id FROM movies WHERE url = ?", (url,))
            movie_id = c.fetchone()['id']

            # Make sure Media Asset is inserted
            dur = _get_video_duration(actual_file)
            res = _get_video_resolution(actual_file)
            fsize = os.path.getsize(actual_file)
            date_modified = datetime.datetime.fromtimestamp(os.path.getmtime(actual_file)).isoformat()
            width, height = None, None
            if res and 'x' in res:
                try:
                    width_text, height_text = res.lower().split('x', 1)
                    width, height = int(width_text), int(height_text)
                except (TypeError, ValueError):
                    width, height = None, None
            c.execute("""
                INSERT INTO media_assets
                (file_path, file_name, file_type, source_domain, tags,
                 size, date_modified, resolution, width, height, duration)
                VALUES (?, ?, 'video', ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(file_path) DO UPDATE SET
                    file_name = excluded.file_name,
                    file_type = excluded.file_type,
                    source_domain = excluded.source_domain,
                    tags = excluded.tags,
                    size = excluded.size,
                    date_modified = excluded.date_modified,
                    resolution = excluded.resolution,
                    width = excluded.width,
                    height = excluded.height,
                    duration = excluded.duration
            """, (
                actual_file, os.path.basename(actual_file), domain, json.dumps(tags),
                fsize, date_modified, res, width, height, dur
            ))
            media_row = c.execute(
                "SELECT id FROM media_assets WHERE file_path = ?",
                (actual_file,),
            ).fetchone()
            if media_row:
                cols = {row[1] for row in c.execute('PRAGMA table_info("media_assets")').fetchall()}
                if {"thumbnail_version", "preview_version", "source_available"}.issubset(cols):
                    c.execute(
                        "UPDATE media_assets SET thumbnail_version = NULL, preview_version = NULL, source_available = 1 WHERE id = ?",
                        (media_row["id"],),
                    )
            if not media_row:
                raise RuntimeError("Video Eater could not register the downloaded media")
            media_id = media_row['id']
            sync_media_taxonomy_tags(conn, media_id, tags)

            c.execute("INSERT OR IGNORE INTO media_movies (media_id, movie_id) VALUES (?, ?)", (media_id, movie_id))
            c.execute("UPDATE download_history SET status = 'completed' WHERE hash_id = ?", (hash_str,))

        conn.commit()
        asyncio.run_coroutine_threadsafe(log_callback(f"[Video Eater] Downloaded {start_hms} - {end_hms} successfully.", 100, "running"), loop)
    except Exception as e:
        import traceback
        traceback.print_exc()
        c.execute("UPDATE download_history SET status = 'error' WHERE hash_id = ?", (hash_str,))
        conn.commit()
        asyncio.run_coroutine_threadsafe(log_callback(f"[Video Eater Error] {str(e)}", None, "error"), loop)
        raise
    finally:
        conn.close()
