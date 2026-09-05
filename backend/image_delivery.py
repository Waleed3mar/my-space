"""Browser-safe image delivery for Gallery media assets.

Native browser image formats are returned unchanged. Formats that browsers do not
reliably render are decoded into a full-resolution PNG cache keyed by the source
pathname and current stat data, so a reused SQLite ID cannot serve an older
asset's derivative.
"""

from __future__ import annotations

import hashlib
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Callable

from fastapi import HTTPException
from fastapi.responses import FileResponse
from PIL import Image, ImageOps

from database import get_db_connection


_BACKEND_DIR = Path(__file__).resolve().parent
_WORKTREE_DIR = _BACKEND_DIR.parent
_ROOT_BIN_FFMPEG = _WORKTREE_DIR.parent.parent / "bin" / "ffmpeg.exe"
_WORKTREE_BIN_FFMPEG = _WORKTREE_DIR / "bin" / "ffmpeg.exe"
DEFAULT_CACHE_DIR = _BACKEND_DIR / "data" / "browser_images"
DEFAULT_FFMPEG_BIN = Path(
    os.environ.get(
        "MY_SPACE_FFMPEG_BIN",
        str(_ROOT_BIN_FFMPEG if _ROOT_BIN_FFMPEG.exists() else _WORKTREE_BIN_FFMPEG),
    )
)

_NATIVE_IMAGE_TYPES = {
    ".avif": "image/avif",
    ".gif": "image/gif",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
}


def _derivative_cache_path(source_path: Path, cache_dir: Path) -> Path:
    """Use pathname and source stat values, never a database ID, as cache input."""
    stat = source_path.stat()
    identity = "\0".join(
        (str(source_path.resolve()), str(stat.st_size), str(stat.st_mtime_ns))
    ).encode("utf-8")
    return cache_dir / f"{hashlib.sha256(identity).hexdigest()}.png"


def _temporary_png(directory: Path) -> Path:
    fd, name = tempfile.mkstemp(prefix="image-delivery-", suffix=".png", dir=directory)
    os.close(fd)
    return Path(name)


def build_composed_png(source_path: Path, target_path: Path, ffmpeg_bin: Path) -> None:
    """Decode FFmpeg's default composed image stream and normalize it with Pillow.

    HEIC tile streams are intentionally never selected explicitly. FFmpeg's
    default output resolves the primary composed image rather than one tile.
    """
    target_path.parent.mkdir(parents=True, exist_ok=True)
    decoded_path = _temporary_png(target_path.parent)
    normalized_path = _temporary_png(target_path.parent)
    try:
        command = [
            str(ffmpeg_bin),
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(source_path),
            "-frames:v",
            "1",
            str(decoded_path),
        ]
        subprocess.run(
            command,
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=90,
        )

        with Image.open(decoded_path) as decoded:
            oriented = ImageOps.exif_transpose(decoded)
            if "transparency" in oriented.info and oriented.mode == "P":
                oriented = oriented.convert("RGBA")
            elif oriented.mode not in {"RGB", "RGBA", "LA"}:
                oriented = oriented.convert("RGBA" if "A" in oriented.getbands() else "RGB")
            oriented.save(normalized_path, format="PNG")
        os.replace(normalized_path, target_path)
    except (OSError, subprocess.CalledProcessError) as error:
        raise HTTPException(status_code=500, detail="Could not prepare browser-compatible image") from error
    finally:
        for temporary_path in (decoded_path, normalized_path):
            try:
                temporary_path.unlink()
            except FileNotFoundError:
                pass


def deliver_image(
    media_id: int,
    *,
    connection_factory: Callable = get_db_connection,
    cache_dir: Path | str = DEFAULT_CACHE_DIR,
    ffmpeg_bin: Path | str = DEFAULT_FFMPEG_BIN,
):
    """Return a browser-safe image response without exposing the source path."""
    connection = connection_factory()
    try:
        row = connection.execute(
            "SELECT file_path, file_type FROM media_assets WHERE id = ?", (media_id,)
        ).fetchone()
    finally:
        connection.close()

    if not row or row["file_type"] != "image":
        raise HTTPException(status_code=404, detail="Image not found")

    source_path = Path(row["file_path"])
    if not source_path.is_file():
        raise HTTPException(status_code=404, detail="Image not found")

    native_type = _NATIVE_IMAGE_TYPES.get(source_path.suffix.lower())
    if native_type:
        return FileResponse(
            source_path, media_type=native_type, headers={"Cache-Control": "no-cache"}
        )

    derivative_path = _derivative_cache_path(source_path, Path(cache_dir))
    if not derivative_path.is_file():
        build_composed_png(source_path, derivative_path, Path(ffmpeg_bin))
    return FileResponse(
        derivative_path, media_type="image/png", headers={"Cache-Control": "no-cache"}
    )
