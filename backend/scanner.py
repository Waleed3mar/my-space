import os
import asyncio
import subprocess
import shutil
import hashlib
import datetime
import json
import re
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from database import (
    RESERVED_MEDIA_STATE_TAGS,
    delete_media_asset_record,
    ensure_media_source_membership_table,
    get_db_connection,
    mark_media_source_managed,
    remove_media_asset_sidecars,
)
from image_delivery import build_composed_png

# ─── Extensions ───────────────────────────────────────────────────────────────
IMAGE_EXTENSIONS = {
    '.jpg', '.jpeg', '.jfif', '.png', '.gif', '.webp', '.bmp', '.tif', '.tiff',
    '.avif', '.ico', '.svg', '.heic', '.heif', '.jxl'
}
VIDEO_EXTENSIONS = {'.mp4', '.mkv', '.webm', '.avi', '.mov', '.wmv', '.flv'}

# ─── Paths ────────────────────────────────────────────────────────────────────
_BASE_DIR      = os.path.dirname(os.path.abspath(__file__))
_PROJECT_DIR   = os.path.dirname(_BASE_DIR)
THUMBNAILS_DIR = os.path.join(_BASE_DIR, 'data', 'thumbnails')
PREVIEWS_DIR   = os.path.join(_BASE_DIR, 'data', 'previews')

# Local FFmpeg portable binaries (project/bin/)
_BIN_DIR    = os.path.join(_PROJECT_DIR, 'bin')
FFMPEG_BIN  = os.path.join(_BIN_DIR, 'ffmpeg.exe')
FFPROBE_BIN = os.path.join(_BIN_DIR, 'ffprobe.exe')

# Worktrees live under <project>/.worktrees/<name>, while portable binaries
# remain in the main project root.
if not os.path.exists(FFMPEG_BIN) and os.path.basename(os.path.dirname(_PROJECT_DIR)) == '.worktrees':
    _MAIN_PROJECT_DIR = os.path.dirname(os.path.dirname(_PROJECT_DIR))
    _MAIN_BIN_DIR = os.path.join(_MAIN_PROJECT_DIR, 'bin')
    FFMPEG_BIN = os.path.join(_MAIN_BIN_DIR, 'ffmpeg.exe')
    FFPROBE_BIN = os.path.join(_MAIN_BIN_DIR, 'ffprobe.exe')

# Fall back to system PATH if local binaries are not found.
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN  = 'ffmpeg'
    FFPROBE_BIN = 'ffprobe'

os.makedirs(THUMBNAILS_DIR, exist_ok=True)
os.makedirs(PREVIEWS_DIR,   exist_ok=True)

# ─── Helpers ──────────────────────────────────────────────────────────────────
def _file_hash(file_path: str) -> str:
    """Legacy path hash kept only to migrate caches created by older builds."""
    return hashlib.md5(file_path.encode('utf-8')).hexdigest()


def _stable_cache_path(cache_dir: str, media_id: int, extension: str) -> str:
    return os.path.join(cache_dir, f"{media_id}{extension}")


def _resolve_cache_path(cache_dir: str, media_id: int, file_path: str,
                        extension: str) -> str:
    """Return the ID-based cache path and migrate the legacy path-hash cache."""
    stable = _stable_cache_path(cache_dir, media_id, extension)
    if os.path.exists(stable):
        return stable

    if file_path:
        legacy = os.path.join(cache_dir, f"{_file_hash(file_path)}{extension}")
        if os.path.exists(legacy):
            try:
                os.replace(legacy, stable)
            except OSError:
                shutil.copy2(legacy, stable)
                try:
                    os.remove(legacy)
                except OSError:
                    pass
    return stable


def thumbnail_cache_path(media_id: int, file_path: str = None) -> str:
    return _resolve_cache_path(THUMBNAILS_DIR, media_id, file_path, '.webp')


def preview_cache_path(media_id: int, file_path: str = None) -> str:
    return _resolve_cache_path(PREVIEWS_DIR, media_id, file_path, '.webm')


def _preview_metadata_path(media_id: int) -> str:
    return _stable_cache_path(PREVIEWS_DIR, media_id, '.json')


def cache_is_fresh(cache_path: str, file_path: str) -> bool:
    """Return True when a derivative exists and is at least as new as its source."""
    try:
        return os.path.getmtime(cache_path) >= os.path.getmtime(file_path)
    except OSError:
        return False


def preview_cache_is_current(media_id: int, file_path: str,
                             num_clips: int, clip_duration: float) -> bool:
    preview_path = preview_cache_path(media_id, file_path)
    if not cache_is_fresh(preview_path, file_path):
        return False
    try:
        with open(_preview_metadata_path(media_id), 'r', encoding='utf-8') as handle:
            metadata = json.load(handle)
        return (
            int(metadata.get('num_clips')) == int(num_clips)
            and float(metadata.get('clip_duration')) == float(clip_duration)
        )
    except (OSError, TypeError, ValueError, json.JSONDecodeError):
        return False


def _write_preview_metadata(media_id: int, num_clips: int, clip_duration: float):
    metadata_path = _preview_metadata_path(media_id)
    temp_path = metadata_path + '.tmp'
    with open(temp_path, 'w', encoding='utf-8') as handle:
        json.dump({
            'num_clips': int(num_clips),
            'clip_duration': float(clip_duration),
        }, handle)
    os.replace(temp_path, metadata_path)


def remove_media_cache(media_id: int, file_path: str = None):
    """Remove generated thumbnail, preview, and browser-video cache for one asset."""
    candidates = [
        _stable_cache_path(THUMBNAILS_DIR, media_id, '.webp'),
        _stable_cache_path(PREVIEWS_DIR, media_id, '.webm'),
        _preview_metadata_path(media_id),
    ]
    if file_path:
        candidates.extend([
            os.path.join(THUMBNAILS_DIR, f"{_file_hash(file_path)}.webp"),
            os.path.join(PREVIEWS_DIR, f"{_file_hash(file_path)}.webm"),
        ])
    for path in candidates:
        try:
            if os.path.exists(path):
                os.remove(path)
        except OSError:
            pass

    # Lazy import avoids a module cycle: video_delivery reuses scanner FFmpeg paths.
    try:
        from video_delivery import remove_browser_video_cache
        remove_browser_video_cache(media_id)
    except ImportError:
        pass


def _get_video_duration(file_path: str) -> float:
    try:
        result = subprocess.run(
            [FFPROBE_BIN, '-v', 'error', '-show_entries', 'format=duration',
             '-of', 'default=noprint_wrappers=1:nokey=1', file_path],
            capture_output=True, text=True, timeout=15
        )
        return float(result.stdout.strip())
    except Exception:
        return 0.0


def _get_video_resolution(file_path: str) -> str:
    """Returns 'WxH' string for the first video stream, or None."""
    try:
        result = subprocess.run(
            [FFPROBE_BIN, '-v', 'error',
             '-probesize', '32k', '-analyzeduration', '0',
             '-select_streams', 'v:0',
             '-show_entries', 'stream=width,height',
             '-of', 'csv=p=0', file_path],
            capture_output=True, text=True, timeout=10
        )
        parts = result.stdout.strip().split(',')
        if len(parts) >= 2 and parts[0].strip().isdigit() and parts[1].strip().isdigit():
            width, height = int(parts[0].strip()), int(parts[1].strip())
            if width > 0 and height > 0:
                return f"{width}x{height}"
    except Exception:
        pass
    return None


def _get_heif_grid_resolution(file_path: str) -> str:
    """Return the primary composed HEIF/HEIC grid dimensions instead of one tile."""
    try:
        result = subprocess.run(
            [FFPROBE_BIN, '-v', 'error', '-show_stream_groups', '-of', 'json', file_path],
            capture_output=True, text=True, timeout=15
        )
        if result.returncode != 0:
            return None
        data = json.loads(result.stdout or '{}')
        for group in data.get('stream_groups', []):
            if group.get('type') != 'Tile Grid':
                continue
            for component in group.get('components', []):
                width = component.get('width')
                height = component.get('height')
                if isinstance(width, int) and isinstance(height, int) and width > 0 and height > 0:
                    return f"{width}x{height}"
    except Exception:
        pass
    return None


def _get_svg_resolution(file_path: str):
    """Read SVG width/height or viewBox without needing a raster SVG decoder."""
    try:
        root = ET.parse(file_path).getroot()

        def number(value):
            if value is None:
                return None
            match = re.match(r"\s*([0-9]+(?:\.[0-9]+)?)", str(value))
            return float(match.group(1)) if match else None

        width = number(root.attrib.get('width'))
        height = number(root.attrib.get('height'))
        if width and height and width > 0 and height > 0:
            return f"{int(round(width))}x{int(round(height))}"

        view_box = root.attrib.get('viewBox') or root.attrib.get('viewbox')
        if view_box:
            parts = re.split(r"[\s,]+", view_box.strip())
            if len(parts) == 4:
                width, height = float(parts[2]), float(parts[3])
                if width > 0 and height > 0:
                    return f"{int(round(width))}x{int(round(height))}"
    except Exception:
        pass
    return None


def _get_image_resolution(file_path: str):
    ext = os.path.splitext(file_path)[1].lower()
    if ext == '.svg':
        svg_resolution = _get_svg_resolution(file_path)
        if svg_resolution:
            return svg_resolution

    if ext in {'.heic', '.heif'}:
        grid_resolution = _get_heif_grid_resolution(file_path)
        if grid_resolution:
            return grid_resolution

    try:
        from PIL import Image as _Pil
        with _Pil.open(file_path) as _img:
            width, height = _img.size
            if width > 0 and height > 0:
                return f"{width}x{height}"
    except Exception:
        pass

    # FFmpeg supports several formats Pillow/Chromium may not decode directly,
    # including HEIF/HEIC and JPEG XL in the bundled build.
    return _get_video_resolution(file_path)


def _get_file_metadata(file_path: str, file_type: str):
    """Returns (file_size, date_modified, resolution, duration)."""
    file_size  = 0
    date_mod   = None
    resolution = None
    duration   = 0.0
    try:
        stat = os.stat(file_path)
        file_size = stat.st_size
        date_mod  = datetime.datetime.fromtimestamp(stat.st_mtime).isoformat()
    except Exception:
        pass

    if file_type == 'image':
        resolution = _get_image_resolution(file_path)
    elif file_type == 'video':
        duration   = _get_video_duration(file_path)
        resolution = _get_video_resolution(file_path)

    return file_size, date_mod, resolution, duration


def _parse_resolution(resolution):
    """Return numeric width/height from a scanner resolution string."""
    if not resolution or 'x' not in resolution:
        return None, None
    try:
        width, height = resolution.lower().split('x', 1)
        return int(width), int(height)
    except (TypeError, ValueError):
        return None, None


def _path_is_within(path: str, root: str) -> bool:
    """Return True when path belongs to root, handling Windows drive/case rules."""
    try:
        path_abs = os.path.normcase(os.path.abspath(path))
        root_abs = os.path.normcase(os.path.abspath(root))
        return os.path.commonpath([path_abs, root_abs]) == root_abs
    except (TypeError, ValueError):
        return False


def _task_cancel_requested(cancel_requested=None) -> bool:
    """Read a caller-supplied cooperative cancellation predicate.

    Scanner used to import ``app`` dynamically at every checkpoint, creating a
    hidden module cycle and treating any import/runtime failure as "not
    cancelled". Task orchestration now injects the predicate explicitly.
    """
    return bool(cancel_requested()) if callable(cancel_requested) else False


async def run_clean_ghosts(log_callback=None, cancel_requested=None):
    """Remove catalog/cache entries that are no longer managed by a source.

    Only records previously observed by the folder-source scanner are eligible.
    A source-managed record is considered a ghost when either:
    - its path is no longer under any folder in Sources Manager; or
    - it belongs to a currently reachable source, but the file no longer exists.

    Records under temporarily unreachable sources are preserved so disconnecting
    an external/network drive cannot wipe library metadata. Original media files
    are never deleted here.
    """
    if log_callback:
        await log_callback("Checking media records for ghosts...", 0)

    conn = get_db_connection()
    cursor = conn.cursor()
    cleanup_assets = []
    marker_sidecars = []
    try:
        ensure_media_source_membership_table(conn)
        roots = [
            row["path"]
            for row in cursor.execute("SELECT path FROM scan_locations").fetchall()
            if row["path"]
        ]
        reachable_roots = [root for root in roots if os.path.exists(root)]
        assets = cursor.execute(
            """
            SELECT m.id, m.file_path
            FROM media_assets AS m
            INNER JOIN media_source_membership AS membership
                ON membership.media_id = m.id
            """
        ).fetchall()

        removed_unmanaged = 0
        removed_missing = 0
        total = len(assets)

        for index, asset in enumerate(assets):
            if _task_cancel_requested(cancel_requested):
                if log_callback:
                    await log_callback("Ghost cleanup cancelled before changes were committed.", None, "warning")
                conn.rollback()
                return {"removed": 0, "unmanaged": 0, "missing": 0, "cancelled": True}
            file_path = asset["file_path"]
            managed_roots = [root for root in roots if _path_is_within(file_path, root)]
            should_remove = False

            if not managed_roots:
                removed_unmanaged += 1
                should_remove = True
            else:
                has_reachable_owner = any(root in reachable_roots for root in managed_roots)
                if has_reachable_owner and not os.path.exists(file_path):
                    removed_missing += 1
                    should_remove = True

            if should_remove:
                cleanup_assets.append((asset["id"], file_path))

            if log_callback and index % 200 == 0:
                await log_callback(
                    f"Ghost cleanup... ({index}/{total})",
                    int(95 * index / max(1, total)),
                )

        # Keep the SQLite write transaction short. Filesystem probing above can
        # take a long time on network/removable roots and must not hold the single
        # SQLite writer lock while it runs.
        for asset_id, _file_path in cleanup_assets:
            marker_sidecars.extend(delete_media_asset_record(conn, asset_id))
        conn.commit()

        for asset_id, file_path in cleanup_assets:
            try:
                remove_media_cache(asset_id, file_path)
            except OSError:
                pass
        remove_media_asset_sidecars(marker_sidecars)
        removed_total = removed_unmanaged + removed_missing
        if log_callback:
            await log_callback(
                f"Ghost cleanup complete. Removed {removed_total} records "
                f"({removed_unmanaged} unmanaged, {removed_missing} missing files).",
                100,
                "success",
            )
        return {
            "removed": removed_total,
            "unmanaged": removed_unmanaged,
            "missing": removed_missing,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def generate_image_thumbnail(file_path: str, output_path: str,
                             max_size: int = 400) -> bool:
    """Create a WebP thumbnail using Pillow first and FFmpeg as a fallback."""
    if os.path.splitext(file_path)[1].lower() == '.svg':
        # Chromium renders SVG natively; the thumbnail endpoint serves it direct.
        return False

    try:
        from PIL import Image as PilImage
        with PilImage.open(file_path) as img:
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            img.thumbnail((max_size, max_size), PilImage.LANCZOS)
            img.save(output_path, 'WebP', quality=85, method=4)
        return os.path.exists(output_path)
    except Exception:
        pass

    decoded_path = None
    try:
        from PIL import Image as PilImage
        output_dir = os.path.dirname(os.path.abspath(output_path))
        os.makedirs(output_dir, exist_ok=True)
        fd, decoded_path = tempfile.mkstemp(prefix='myspace-thumb-', suffix='.png', dir=output_dir)
        os.close(fd)
        build_composed_png(Path(file_path), Path(decoded_path), Path(FFMPEG_BIN))
        with PilImage.open(decoded_path) as img:
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            img.thumbnail((max_size, max_size), PilImage.LANCZOS)
            img.save(output_path, 'WebP', quality=85, method=4)
        return os.path.exists(output_path)
    except Exception:
        return False
    finally:
        if decoded_path:
            try:
                os.remove(decoded_path)
            except OSError:
                pass


def generate_video_thumbnail(file_path: str, output_path: str,
                             max_size: int = 400) -> bool:
    """Create a WebP thumbnail from roughly one third into a video."""
    try:
        import cv2
        from PIL import Image as PilImage

        cap = cv2.VideoCapture(file_path)
        try:
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            if total > 0:
                cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, total // 3))
            ret, frame = cap.read()
        finally:
            cap.release()

        if not ret or frame is None:
            return False

        h, w = frame.shape[:2]
        if w <= 0 or h <= 0:
            return False

        scale = min(1.0, max_size / max(w, h))
        new_w = max(1, int(w * scale))
        new_h = max(1, int(h * scale))
        if new_w != w or new_h != h:
            frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)

        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        img = PilImage.fromarray(rgb)
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")
        img.save(output_path, "WebP", quality=82, method=4)
        return os.path.exists(output_path)
    except Exception:
        return False


# ─── Video Preview (FFmpeg clip concat) ───────────────────────────────────────
def generate_video_preview(file_path: str, output_path: str,
                            num_clips: int = 5, clip_duration: float = 2.0) -> bool:
    """
    Extracts `num_clips` short .webm clips from evenly-spaced points and
    concatenates them — YouTube / Stash hover-preview style.
    Uses local FFmpeg binary from project/bin/ if available.
    """
    duration = _get_video_duration(file_path)
    if duration < 1.0:
        return False

    # Guard: can't extract more than fits
    if num_clips * clip_duration >= duration:
        num_clips = max(1, int(duration // clip_duration))

    step = (duration - clip_duration) / max(1, num_clips - 1) if num_clips > 1 else 0
    start_times = [i * step for i in range(num_clips)]

    temp_dir = output_path + '_tmp'
    os.makedirs(temp_dir, exist_ok=True)
    clip_files = []

    try:
        for idx, start in enumerate(start_times):
            clip_path = os.path.join(temp_dir, f'clip_{idx:03d}.webm')
            cmd = [
                FFMPEG_BIN, '-y',
                '-ss', str(start),
                '-i', file_path,
                '-t', str(clip_duration),
                '-vf', 'scale=480:-2',
                '-c:v', 'libvpx-vp9',
                '-b:v', '400k',
                '-an',
                '-deadline', 'realtime',
                '-cpu-used', '5',
                clip_path
            ]
            result = subprocess.run(cmd, capture_output=True, timeout=60)
            if result.returncode == 0 and os.path.exists(clip_path):
                clip_files.append(clip_path)

        if not clip_files:
            return False

        if len(clip_files) == 1:
            shutil.move(clip_files[0], output_path)
            return True

        concat_list = os.path.join(temp_dir, 'concat.txt')
        with open(concat_list, 'w') as f:
            for cf in clip_files:
                f.write(f"file '{cf}'\n")

        concat_cmd = [
            FFMPEG_BIN, '-y',
            '-f', 'concat', '-safe', '0',
            '-i', concat_list,
            '-c', 'copy',
            output_path
        ]
        result = subprocess.run(concat_cmd, capture_output=True, timeout=120)
        return result.returncode == 0 and os.path.exists(output_path)

    except Exception:
        return False
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


# ─── Batch helper ─────────────────────────────────────────────────────────────
async def _batch(items, batch_size: int, process_fn,
                 log_callback=None, progress_base=0, progress_range=95,
                 cancel_requested=None):
    total = len(items)
    sem = asyncio.Semaphore(batch_size)

    async def _run(item):
        async with sem:
            if _task_cancel_requested(cancel_requested):
                return False
            loop = asyncio.get_running_loop()
            return await loop.run_in_executor(None, process_fn, item)

    tasks  = [_run(item) for item in items]
    done   = 0
    results = []
    for coro in asyncio.as_completed(tasks):
        results.append(await coro)
        done += 1
        if log_callback and done % max(1, total // 20) == 0:
            pct = progress_base + int(progress_range * done / max(1, total))
            await log_callback(f"Processing {done}/{total}...", pct)
    return results


def _safe_derivative_version(path: str):
    try:
        st = os.stat(path)
        return f"{st.st_mtime_ns:x}-{st.st_size:x}"
    except OSError:
        return None


def _has_derivative_columns(conn) -> bool:
    try:
        cols = {row[1] for row in conn.execute('PRAGMA table_info("media_assets")').fetchall()}
    except Exception:
        return False
    return {"thumbnail_version", "preview_version", "source_available"}.issubset(cols)


# ─── Heavy Task: Video Previews ───────────────────────────────────────────────
async def run_generate_video_previews(
    log_callback=None,
    num_clips=5,
    clip_duration=2.0,
    cancel_requested=None,
):
    conn = get_db_connection()
    cursor = conn.cursor()
    track_derivatives = _has_derivative_columns(conn)
    if track_derivatives:
        cursor.execute(
            "SELECT id, file_path, preview_version, source_available FROM media_assets WHERE file_type = 'video'"
        )
    else:
        cursor.execute("SELECT id, file_path FROM media_assets WHERE file_type = 'video'")
    videos = cursor.fetchall()
    conn.close()

    total = len(videos)
    if log_callback:
        await log_callback(f"Checking {total} videos for missing previews...", 0)

    pending = []
    pre_updates = []
    for row in videos:
        if _task_cancel_requested(cancel_requested):
            if log_callback:
                await log_callback("Video preview generation cancelled.", None, "warning")
            return
        media_id = row['id']
        fpath = row['file_path']
        if not os.path.exists(fpath):
            if track_derivatives and (row['source_available'] != 0 or row['preview_version'] is not None):
                pre_updates.append((None, 0, media_id))
            continue
        out = preview_cache_path(media_id, fpath)
        if not preview_cache_is_current(media_id, fpath, num_clips, clip_duration):
            pending.append((media_id, fpath, out))
        elif track_derivatives:
            ver = _safe_derivative_version(out)
            if row['preview_version'] != ver or row['source_available'] != 1:
                pre_updates.append((ver, 1, media_id))

    if pre_updates:
        uconn = get_db_connection()
        try:
            uconn.executemany(
                "UPDATE media_assets SET preview_version = ?, source_available = ? WHERE id = ?",
                pre_updates,
            )
            uconn.commit()
        finally:
            uconn.close()

    if not pending:
        if log_callback:
            await log_callback("All video previews are already up to date.", 100, "idle")
        return

    if log_callback:
        await log_callback(f"{total - len(pending)} already cached. Generating {len(pending)} new previews...", 5)

    def _do_one(item):
        media_id, fpath, out = item
        out_root, out_ext = os.path.splitext(out)
        staged_out = f"{out_root}.next{out_ext}"
        try:
            if os.path.exists(staged_out):
                os.remove(staged_out)
            ok = generate_video_preview(
                fpath, staged_out, num_clips=num_clips, clip_duration=clip_duration
            )
            if not ok:
                return (False, media_id, None)
            os.replace(staged_out, out)
            _write_preview_metadata(media_id, num_clips, clip_duration)
            return (True, media_id, _safe_derivative_version(out))
        finally:
            try:
                if os.path.exists(staged_out):
                    os.remove(staged_out)
            except OSError:
                pass

    results = await _batch(
        pending,
        batch_size=3,
        process_fn=_do_one,
        log_callback=log_callback,
        progress_base=5,
        progress_range=93,
        cancel_requested=cancel_requested,
    )
    if track_derivatives:
        post_updates = [(ver, 1, media_id) for ok, media_id, ver in results if ok]
        if post_updates:
            uconn = get_db_connection()
            try:
                uconn.executemany(
                    "UPDATE media_assets SET preview_version = ?, source_available = ? WHERE id = ?",
                    post_updates,
                )
                uconn.commit()
            finally:
                uconn.close()

    succeeded = sum(1 for ok, _, _ in results if ok)
    failed = len(results) - succeeded

    if log_callback:
        status = "idle" if failed == 0 else "error"
        await log_callback(
            f"Video preview generation complete. {succeeded} generated, {failed} failed.",
            100, status
        )


# ─── Heavy Task: Media Thumbnails ─────────────────────────────────────────────
async def run_generate_image_thumbnails(log_callback=None, cancel_requested=None):
    """Generate cached WebP thumbnails for both images and videos."""
    try:
        from PIL import Image as _PilImage  # noqa: F401
    except ImportError:
        if log_callback:
            await log_callback("Pillow not installed. Run: pip install Pillow", 100, "error")
        return

    conn = get_db_connection()
    cursor = conn.cursor()
    track_derivatives = _has_derivative_columns(conn)
    if track_derivatives:
        cursor.execute(
            "SELECT id, file_path, file_type, thumbnail_version, source_available "
            "FROM media_assets WHERE file_type IN ('image', 'video')"
        )
    else:
        cursor.execute("SELECT id, file_path, file_type FROM media_assets WHERE file_type IN ('image', 'video')")
    media = cursor.fetchall()
    conn.close()

    total = len(media)
    if log_callback:
        await log_callback(f"Starting media thumbnail generation for {total} items...", 0)

    pending = []
    pre_updates = []
    missing_updates = []
    eligible = 0
    for row in media:
        if _task_cancel_requested(cancel_requested):
            if log_callback:
                await log_callback("Thumbnail generation cancelled.", None, "warning")
            return
        media_id = row['id']
        fpath = row['file_path']
        file_type = row['file_type']
        if not os.path.exists(fpath):
            if track_derivatives and (row['source_available'] != 0 or row['thumbnail_version'] is not None):
                missing_updates.append((None, None, 0, media_id))
            continue
        if file_type == 'image' and os.path.splitext(fpath)[1].lower() == '.svg':
            if track_derivatives:
                ver = _safe_derivative_version(fpath)
                if row['thumbnail_version'] != ver or row['source_available'] != 1:
                    pre_updates.append((ver, 1, media_id))
            continue
        eligible += 1
        out = thumbnail_cache_path(media_id, fpath)
        if not cache_is_fresh(out, fpath):
            pending.append((media_id, fpath, out, file_type))
        elif track_derivatives:
            ver = _safe_derivative_version(out)
            if row['thumbnail_version'] != ver or row['source_available'] != 1:
                pre_updates.append((ver, 1, media_id))

    if pre_updates or missing_updates:
        uconn = get_db_connection()
        try:
            if missing_updates:
                uconn.executemany(
                    "UPDATE media_assets SET thumbnail_version = ?, preview_version = ?, source_available = ? WHERE id = ?",
                    missing_updates,
                )
            if pre_updates:
                uconn.executemany(
                    "UPDATE media_assets SET thumbnail_version = ?, source_available = ? WHERE id = ?",
                    pre_updates,
                )
            uconn.commit()
        finally:
            uconn.close()

    if not pending:
        if log_callback:
            await log_callback("All available media thumbnails are already up to date.", 100, "idle")
        return

    if log_callback:
        await log_callback(f"{eligible - len(pending)} cached. Generating {len(pending)} thumbnails...", 5)

    def _do_one(item):
        media_id, fpath, out, file_type = item
        out_root, out_ext = os.path.splitext(out)
        staged_out = f"{out_root}.next{out_ext}"
        try:
            if os.path.exists(staged_out):
                os.remove(staged_out)
            if file_type == 'video':
                ok = generate_video_thumbnail(fpath, staged_out)
            else:
                ok = generate_image_thumbnail(fpath, staged_out)
            if not ok:
                return (False, media_id, None)
            os.replace(staged_out, out)
            return (True, media_id, _safe_derivative_version(out))
        finally:
            try:
                if os.path.exists(staged_out):
                    os.remove(staged_out)
            except OSError:
                pass

    results = await _batch(
        pending,
        batch_size=3,
        process_fn=_do_one,
        log_callback=log_callback,
        progress_base=5,
        progress_range=93,
        cancel_requested=cancel_requested,
    )
    if track_derivatives:
        post_updates = [(ver, 1, media_id) for ok, media_id, ver in results if ok]
        if post_updates:
            uconn = get_db_connection()
            try:
                uconn.executemany(
                    "UPDATE media_assets SET thumbnail_version = ?, source_available = ? WHERE id = ?",
                    post_updates,
                )
                uconn.commit()
            finally:
                uconn.close()

    succeeded = sum(1 for ok, _, _ in results if ok)
    failed = len(results) - succeeded

    if log_callback:
        status = "idle" if failed == 0 else "error"
        await log_callback(
            f"Media thumbnails complete. {succeeded} generated, {failed} failed.",
            100, status
        )


# ─── Lightweight Source Scans ─────────────────────────────────────────────────
# Existing-file catalog updates are batched, but never held longer than this, so
# the SQLite write lock is not kept across slow filesystem walks.
_SCAN_COMMIT_INTERVAL_S = 1.0


def _run_source_scan_sync(source_id, log, cancel_requested):
    """
    LIGHTWEIGHT: only indexes new files and removes ghost DB entries.
    No thumbnail or preview generation here — those are separate heavy tasks.
    When source_id is provided, only that configured source is scanned.
    """
    if log:
        log(
            "Starting Global Scan..." if source_id is None else "Starting Source Scan...",
            0,
        )

    conn = get_db_connection()
    cursor = conn.cursor()
    ensure_media_source_membership_table(conn)
    # CREATE TABLE IF NOT EXISTS may acquire a schema/write lock. Release it
    # before any slow filesystem probing starts.
    conn.commit()
    if source_id is None:
        cursor.execute(
            """
            SELECT id, path, images_enabled, videos_enabled, include_subfolders
            FROM scan_locations
            WHERE is_active = 1
            """
        )
    else:
        cursor.execute(
            """
            SELECT id, path, images_enabled, videos_enabled, include_subfolders
            FROM scan_locations
            WHERE id = ? AND is_active = 1
            """,
            (source_id,),
        )
    locations = cursor.fetchall()

    if not locations:
        if log:
            message = (
                "No active scan locations. Configure them in Settings > Sources."
                if source_id is None
                else "This media source is missing or disabled."
            )
            log(message, 100, "idle")
        conn.close()
        return 0

    # Sync: remove ghost assets only from scan roots that are reachable now.
    # This prevents a disconnected external/network location from looking like
    # thousands of deleted files and wiping their catalog relationships.
    if log:
        log("Verifying file system integrity...", 5)
    reachable_roots = [
        loc["path"] for loc in locations
        if loc["path"] and os.path.exists(loc["path"])
    ]
    track_derivatives = _has_derivative_columns(conn)
    if track_derivatives:
        cursor.execute("SELECT id, file_path, source_available FROM media_assets")
    else:
        cursor.execute("SELECT id, file_path FROM media_assets")
    existing = cursor.fetchall()
    ghost_assets = []
    offline_ids = []
    configured_roots = [loc["path"] for loc in locations if loc["path"]]
    for idx, asset in enumerate(existing):
        if _task_cancel_requested(cancel_requested):
            if log:
                log("Source scan cancelled before catalog changes were committed.", None, "warning")
            conn.close()
            return 0
        managed_by_reachable_root = any(
            _path_is_within(asset['file_path'], root) for root in reachable_roots
        )
        if managed_by_reachable_root:
            if not os.path.exists(asset['file_path']):
                ghost_assets.append((asset['id'], asset['file_path']))
        elif track_derivatives and any(_path_is_within(asset['file_path'], root) for root in configured_roots):
            if asset['source_available'] != 0:
                offline_ids.append((asset['id'],))
        if log and idx % 200 == 0:
            log(f"Integrity check... ({idx}/{len(existing)})",
                               5 + int(10 * idx / max(1, len(existing))))

    marker_sidecars = []
    try:
        for asset_id, _file_path in ghost_assets:
            marker_sidecars.extend(delete_media_asset_record(conn, asset_id))
        if offline_ids:
            conn.executemany(
                "UPDATE media_assets SET source_available = 0 WHERE id = ?",
                offline_ids,
            )
        conn.commit()
    except Exception:
        conn.rollback()
        conn.close()
        raise

    for asset_id, file_path in ghost_assets:
        try:
            remove_media_cache(asset_id, file_path)
        except OSError:
            pass
    remove_media_asset_sidecars(marker_sidecars)
    deleted = len(ghost_assets)

    if deleted:
        if log:
            log(f"Removed {deleted} ghost records.", 15)

    # Scan directories
    count = 0
    pending_existing = 0  # existing-file updates not yet committed (batched)
    last_commit = time.monotonic()
    from rule_engine import apply_rules
    total_locs = len(locations)

    for loc_idx, loc in enumerate(locations):
        if _task_cancel_requested(cancel_requested):
            if log:
                log("Source scan cancelled.", None, "warning")
            conn.commit()
            conn.close()
            return count
        root_path  = loc["path"]
        scan_imgs  = bool(loc["images_enabled"])
        scan_vids  = bool(loc["videos_enabled"])
        include_subfolders = bool(loc["include_subfolders"])

        if not root_path or not os.path.exists(root_path):
            if log:
                log(f"⚠ Unreachable: {root_path}", None)
            continue

        if log:
            log(
                f"Scanning: {root_path}...",
                15 + int(80 * loc_idx / max(1, total_locs))
            )

        for root, dirs, files in os.walk(root_path):
            if pending_existing and time.monotonic() - last_commit >= _SCAN_COMMIT_INTERVAL_S:
                conn.commit()
                pending_existing = 0
                last_commit = time.monotonic()
            if _task_cancel_requested(cancel_requested):
                if log:
                    log("Source scan cancelled.", None, "warning")
                conn.commit()
                conn.close()
                return count
            if not include_subfolders:
                dirs[:] = []
            for file in files:
                if _task_cancel_requested(cancel_requested):
                    if log:
                        log("Source scan cancelled.", None, "warning")
                    conn.commit()
                    conn.close()
                    return count
                file_path = os.path.join(root, file)
                _, ext = os.path.splitext(file)
                ext = ext.lower()

                file_type = None
                if scan_imgs and ext in IMAGE_EXTENSIONS:
                    file_type = 'image'
                elif scan_vids and ext in VIDEO_EXTENSIONS:
                    file_type = 'video'

                if file_type:
                    original_path = file_path
                    final_path = file_path
                    try:
                        if track_derivatives:
                            cursor.execute(
                                "SELECT id, source_available, thumbnail_version FROM media_assets WHERE file_path = ?",
                                (file_path,),
                            )
                        else:
                            cursor.execute("SELECT id FROM media_assets WHERE file_path = ?", (file_path,))
                        existing_asset = cursor.fetchone()
                        if existing_asset:
                            item_id = existing_asset["id"]
                            mark_media_source_managed(conn, item_id)
                            if track_derivatives:
                                if file_type == 'image' and ext == '.svg':
                                    ver = _safe_derivative_version(file_path)
                                    if (
                                        existing_asset["source_available"] != 1
                                        or existing_asset["thumbnail_version"] != ver
                                    ):
                                        cursor.execute(
                                            "UPDATE media_assets SET source_available = 1, thumbnail_version = ? WHERE id = ?",
                                            (ver, item_id),
                                        )
                                elif existing_asset["source_available"] != 1:
                                    cursor.execute(
                                        "UPDATE media_assets SET source_available = 1 WHERE id = ?",
                                        (item_id,),
                                    )
                            pending_existing += 1
                            if (
                                pending_existing >= 500
                                or time.monotonic() - last_commit >= _SCAN_COMMIT_INTERVAL_S
                            ):
                                conn.commit()
                                pending_existing = 0
                                last_commit = time.monotonic()
                        else:
                            # Persist batched updates for existing files before this
                            # asset's own transaction (its error path rolls back).
                            if pending_existing:
                                conn.commit()
                                pending_existing = 0
                                last_commit = time.monotonic()
                            # Metadata extraction and automation may touch slow
                            # filesystems or open their own DB connections. Do all
                            # of that before starting this asset's write transaction.
                            file_size, date_mod, resolution, duration = _get_file_metadata(file_path, file_type)
                            width, height = _parse_resolution(resolution)

                            rule_result = apply_rules({
                                "filename": file, "file_path": file_path,
                                "extension": ext,
                                "size_mb": round(file_size / (1024 * 1024), 2),
                                "domain": "LocalLibrary",
                                "tags": [],
                            }, scope="Global")

                            final_path = rule_result.get("file_path") or file_path
                            final_name = rule_result.get("filename") or os.path.basename(final_path)

                            cursor.execute(
                                """INSERT INTO media_assets
                                   (file_path, file_type, file_name, size, date_modified,
                                    resolution, width, height, duration)
                                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                                (final_path, file_type, final_name, file_size, date_mod,
                                 resolution, width, height, duration)
                            )
                            item_id = cursor.lastrowid
                            if track_derivatives:
                                init_thumb_v = (
                                    _safe_derivative_version(final_path)
                                    if file_type == 'image' and os.path.splitext(final_path)[1].lower() == '.svg'
                                    else None
                                )
                                cursor.execute(
                                    "UPDATE media_assets SET thumbnail_version = ?, preview_version = NULL, source_available = 1 WHERE id = ?",
                                    (init_thumb_v, item_id),
                                )

                            # Tag actions are part of the same automatic-import rule
                            # pass. Persist them through the taxonomy link tables so
                            # an automatically-tagged asset behaves exactly like one
                            # tagged from the Gallery/API.
                            seen_tags = set()
                            for raw_tag in rule_result.get("tags") or []:
                                tag_name = str(raw_tag).strip()
                                tag_key = tag_name.casefold()
                                if (
                                    not tag_name
                                    or tag_name.upper() in RESERVED_MEDIA_STATE_TAGS
                                    or tag_key in seen_tags
                                ):
                                    continue
                                seen_tags.add(tag_key)

                                tag_row = cursor.execute(
                                    "SELECT id FROM tags WHERE name = ?", (tag_name,)
                                ).fetchone()
                                if tag_row:
                                    tag_id = tag_row["id"]
                                    cursor.execute(
                                        "UPDATE tags SET is_active = 1 WHERE id = ?", (tag_id,)
                                    )
                                else:
                                    cursor.execute(
                                        "INSERT INTO tags (name, is_active) VALUES (?, 1)",
                                        (tag_name,),
                                    )
                                    tag_id = cursor.lastrowid

                                cursor.execute(
                                    "INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)",
                                    (item_id, tag_id),
                                )

                            # Preserve provenance for newly indexed files in the
                            # same short transaction as their metadata/tags.
                            mark_media_source_managed(conn, item_id)
                            conn.commit()
                            count += 1
                            if log and count % 50 == 0:
                                log(f"Indexed {count} new assets...", None)
                    except Exception as e:
                        conn.rollback()
                        # If a Move/Rename automation succeeded but the catalog
                        # write failed, restore the original file so the scan does
                        # not silently mutate disk without recording the result.
                        if (
                            final_path != original_path
                            and os.path.exists(final_path)
                            and not os.path.exists(original_path)
                        ):
                            try:
                                os.makedirs(os.path.dirname(original_path), exist_ok=True)
                                shutil.move(final_path, original_path)
                            except OSError as restore_error:
                                if log:
                                    log(
                                        f"Error restoring {file} after catalog failure: {restore_error}",
                                        None,
                                    )
                        if log:
                            log(f"Error on {file}: {e}", None)

    conn.commit()
    conn.close()

    if log:
        log(
            f"Scan complete! {count} new assets indexed, {deleted} ghosts removed. "
            f"Tip: Run thumbnail/preview generation from Settings > Heavy Tasks.",
            100, "idle"
        )
    return count


async def _run_source_scan(source_id=None, log_callback=None, cancel_requested=None):
    """Run the blocking scan in a worker thread so the event loop stays responsive."""
    loop = asyncio.get_running_loop()

    def log(message, progress=None, status="running"):
        if log_callback is None:
            return
        future = asyncio.run_coroutine_threadsafe(log_callback(message, progress, status), loop)
        # Do not block the worker on UI delivery; just consume any exception.
        future.add_done_callback(lambda f: f.exception())

    return await asyncio.to_thread(_run_source_scan_sync, source_id, log, cancel_requested)


async def run_global_scan(log_callback=None, cancel_requested=None):
    """Scan every active source, honoring each source's recursion setting."""
    return await _run_source_scan(
        source_id=None,
        log_callback=log_callback,
        cancel_requested=cancel_requested,
    )


async def run_source_scan(source_id, log_callback=None, cancel_requested=None):
    """Scan exactly one active source, honoring that source's recursion setting."""
    return await _run_source_scan(
        source_id=source_id,
        log_callback=log_callback,
        cancel_requested=cancel_requested,
    )


# ─── Metadata Backfill (fills missing columns for already-indexed files) ──────
async def run_metadata_backfill(log_callback=None, cancel_requested=None):
    """
    Lightweight pass: fills in missing dimensions (width/height), sizes, 
    file names, and durations for existing records.
    """
    if log_callback:
        await log_callback("Starting metadata repair pass...", 0)

    conn = get_db_connection()
    cursor = conn.cursor()
    # Find records with missing critical metadata
    cursor.execute("""
        SELECT id, file_path, file_type, file_name, size, width, height
        FROM media_assets
        WHERE (size IS NULL OR size = 0)
           OR (width IS NULL OR width = 0)
           OR (height IS NULL OR height = 0)
           OR (file_type = 'video' AND (duration IS NULL OR duration = 0))
           OR date_modified IS NULL
           OR file_name IS NULL OR file_name = ''
    """)
    rows  = cursor.fetchall()
    total = len(rows)

    if not rows:
        if log_callback:
            await log_callback("All records are already healthy.", 100, "idle")
        conn.close()
        return

    if log_callback:
        await log_callback(f"Repairing metadata for {total} assets...", 5)

    updated = 0
    for idx, row in enumerate(rows):
        if _task_cancel_requested(cancel_requested):
            if log_callback:
                await log_callback("Metadata repair cancelled.", None, "warning")
            conn.close()
            return
        fpath = row['file_path']
        if not os.path.exists(fpath):
            continue

        try:
            # Metadata extraction can invoke ffprobe and touch slow filesystems.
            # Do it before the UPDATE so no SQLite writer lock is held while the
            # expensive work runs.
            file_size, date_mod, resolution, duration = _get_file_metadata(fpath, row['file_type'])
            w, h = _parse_resolution(resolution)
            actual_name = os.path.basename(fpath)

            cursor.execute(
                """UPDATE media_assets
                   SET size          = COALESCE(NULLIF(size, 0), ?),
                       date_modified = COALESCE(date_modified, ?),
                       resolution    = COALESCE(resolution, ?),
                       width         = COALESCE(NULLIF(width, 0), ?),
                       height        = COALESCE(NULLIF(height, 0), ?),
                       duration      = COALESCE(NULLIF(duration, 0), ?),
                       file_name     = COALESCE(NULLIF(file_name, ''), ?)
                   WHERE id = ?""",
                (file_size, date_mod, resolution, w, h, duration, actual_name, row['id'])
            )
            conn.commit()
            updated += 1
        except Exception as error:
            conn.rollback()
            if log_callback:
                await log_callback(f"Metadata repair failed for {os.path.basename(fpath)}: {error}", None)

        if log_callback and idx % 50 == 0:
            pct = 5 + int(93 * idx / max(1, total))
            await log_callback(f"Repair progress: {idx}/{total}...", pct)

    conn.close()

    if log_callback:
        await log_callback(f"Repair complete. {updated} assets updated.", 100, "idle")
