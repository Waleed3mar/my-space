"""Browser-compatible, seekable video delivery for Gallery playback.

Compatible MP4/WebM sources are served directly. Other containers/codecs are
materialized once as an ID-based MP4 proxy so browser playback and marker seeks
use an ordinary range-capable file rather than a live FFmpeg pipe.
"""

from __future__ import annotations

import json
import os
import subprocess
import threading
from pathlib import Path
from typing import Callable

from fastapi import HTTPException
from fastapi.responses import FileResponse

from database import get_db_connection
from scanner import FFMPEG_BIN, FFPROBE_BIN


_BACKEND_DIR = Path(__file__).resolve().parent
DEFAULT_VIDEO_CACHE_DIR = _BACKEND_DIR / "data" / "browser_videos"
_PROXY_VERSION = 2
_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _source_fingerprint(source_path: Path) -> dict:
    stat = source_path.stat()
    return {"size": stat.st_size, "mtime_ns": stat.st_mtime_ns}


def _metadata_path(cache_dir: Path, media_id: int) -> Path:
    return cache_dir / f"{media_id}.json"


def _proxy_path(cache_dir: Path, media_id: int) -> Path:
    return cache_dir / f"{media_id}.mp4"


def _lock_for(path: Path) -> threading.Lock:
    key = str(path)
    with _LOCKS_GUARD:
        return _LOCKS.setdefault(key, threading.Lock())


def _read_metadata(path: Path) -> dict | None:
    try:
        with path.open("r", encoding="utf-8") as handle:
            data = json.load(handle)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError, json.JSONDecodeError):
        return None


def _write_metadata(path: Path, data: dict) -> None:
    temp_path = path.with_suffix(path.suffix + ".tmp")
    with temp_path.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
    os.replace(temp_path, path)


def _probe_streams(source_path: Path, ffprobe_bin: Path | str) -> tuple[str, str, list[str]]:
    try:
        result = subprocess.run(
            [
                str(ffprobe_bin), "-v", "error", "-show_entries",
                "stream=codec_type,codec_name,pix_fmt", "-of", "json", str(source_path),
            ],
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
        streams = json.loads(result.stdout or "{}").get("streams", [])
    except (OSError, subprocess.SubprocessError, ValueError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=500, detail="Could not inspect video codecs") from error

    video_stream = next(
        (stream for stream in streams if stream.get("codec_type") == "video"),
        None,
    )
    if not video_stream:
        raise HTTPException(status_code=415, detail="No video stream found")

    video_codec = str(video_stream.get("codec_name") or "").lower()
    video_pix_fmt = str(video_stream.get("pix_fmt") or "").lower()
    audio_codecs = [
        str(stream.get("codec_name") or "").lower()
        for stream in streams
        if stream.get("codec_type") == "audio"
    ]
    if not video_codec:
        raise HTTPException(status_code=415, detail="No video stream found")
    return video_codec, video_pix_fmt, audio_codecs


def _browser_safe_h264(video_codec: str, video_pix_fmt: str) -> bool:
    return video_codec == "h264" and video_pix_fmt in {"yuv420p", "yuvj420p"}


def _direct_media_type(
    source_path: Path, video_codec: str, video_pix_fmt: str, audio_codecs: list[str]
) -> str | None:
    extension = source_path.suffix.lower()
    if extension == ".mp4" and _browser_safe_h264(video_codec, video_pix_fmt) and all(
        codec in {"aac", "mp3"} for codec in audio_codecs
    ):
        return "video/mp4"
    if extension == ".webm" and video_codec in {"vp8", "vp9", "av1"} and all(
        codec in {"opus", "vorbis"} for codec in audio_codecs
    ):
        return "video/webm"
    return None


def _build_proxy(
    source_path: Path,
    target_path: Path,
    video_codec: str,
    video_pix_fmt: str,
    audio_codecs: list[str],
    ffmpeg_bin: Path | str,
) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    staged_path = target_path.with_suffix(".next.mp4")
    try:
        staged_path.unlink(missing_ok=True)
        command = [
            str(ffmpeg_bin), "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(source_path),
            "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
        ]
        if _browser_safe_h264(video_codec, video_pix_fmt):
            command += ["-c:v", "copy"]
        else:
            command += [
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                "-pix_fmt", "yuv420p",
            ]

        if audio_codecs:
            if audio_codecs[0] == "aac":
                command += ["-c:a", "copy"]
            else:
                command += ["-c:a", "aac", "-b:a", "160k"]

        command += ["-movflags", "+faststart", str(staged_path)]
        subprocess.run(
            command,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=60 * 60,
            check=True,
        )
        os.replace(staged_path, target_path)
    except (OSError, subprocess.SubprocessError) as error:
        raise HTTPException(status_code=500, detail="Could not prepare browser-compatible video") from error
    finally:
        try:
            staged_path.unlink()
        except FileNotFoundError:
            pass


def resolve_browser_video(
    media_id: int,
    source_path: Path | str,
    *,
    cache_dir: Path | str = DEFAULT_VIDEO_CACHE_DIR,
    ffmpeg_bin: Path | str = FFMPEG_BIN,
    ffprobe_bin: Path | str = FFPROBE_BIN,
) -> tuple[Path, str, str]:
    source = Path(source_path)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Video not found")

    cache = Path(cache_dir)
    cache.mkdir(parents=True, exist_ok=True)
    metadata_path = _metadata_path(cache, media_id)
    proxy_path = _proxy_path(cache, media_id)
    fingerprint = _source_fingerprint(source)

    with _lock_for(proxy_path):
        metadata = _read_metadata(metadata_path)
        if metadata and metadata.get("version") == _PROXY_VERSION and metadata.get("source") == fingerprint:
            mode = metadata.get("mode")
            if mode == "direct":
                return source, str(metadata.get("media_type") or "video/mp4"), "direct"
            if mode == "proxy" and proxy_path.is_file():
                return proxy_path, "video/mp4", "proxy"

        video_codec, video_pix_fmt, audio_codecs = _probe_streams(source, ffprobe_bin)
        direct_media_type = _direct_media_type(source, video_codec, video_pix_fmt, audio_codecs)
        if direct_media_type:
            _write_metadata(metadata_path, {
                "version": _PROXY_VERSION,
                "source": fingerprint,
                "mode": "direct",
                "media_type": direct_media_type,
                "video_codec": video_codec,
                "video_pix_fmt": video_pix_fmt,
                "audio_codecs": audio_codecs,
            })
            try:
                proxy_path.unlink()
            except FileNotFoundError:
                pass
            return source, direct_media_type, "direct"

        _build_proxy(source, proxy_path, video_codec, video_pix_fmt, audio_codecs, ffmpeg_bin)
        _write_metadata(metadata_path, {
            "version": _PROXY_VERSION,
            "source": fingerprint,
            "mode": "proxy",
            "media_type": "video/mp4",
            "video_codec": video_codec,
            "video_pix_fmt": video_pix_fmt,
            "audio_codecs": audio_codecs,
        })
        return proxy_path, "video/mp4", "proxy"


def remove_browser_video_cache(media_id: int, cache_dir: Path | str = DEFAULT_VIDEO_CACHE_DIR) -> None:
    cache = Path(cache_dir)
    for path in (_proxy_path(cache, media_id), _metadata_path(cache, media_id)):
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            pass


def deliver_video(
    media_id: int,
    *,
    connection_factory: Callable = get_db_connection,
    cache_dir: Path | str = DEFAULT_VIDEO_CACHE_DIR,
    ffmpeg_bin: Path | str = FFMPEG_BIN,
    ffprobe_bin: Path | str = FFPROBE_BIN,
):
    connection = connection_factory()
    try:
        row = connection.execute(
            "SELECT file_path, file_type FROM media_assets WHERE id = ?", (media_id,)
        ).fetchone()
    finally:
        connection.close()

    if not row or row["file_type"] != "video":
        raise HTTPException(status_code=404, detail="Video not found")

    resolved_path, media_type, mode = resolve_browser_video(
        media_id,
        row["file_path"],
        cache_dir=cache_dir,
        ffmpeg_bin=ffmpeg_bin,
        ffprobe_bin=ffprobe_bin,
    )
    return FileResponse(
        resolved_path,
        media_type=media_type,
        headers={"Cache-Control": "no-cache", "X-My-Space-Video-Mode": mode},
    )
