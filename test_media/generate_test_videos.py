from pathlib import Path
import csv
import subprocess

import cv2
import numpy as np


ROOT = Path(__file__).resolve().parent / "Video-Test-Dataset"
ROOT.mkdir(parents=True, exist_ok=True)
PROJECT_ROOT = Path(__file__).resolve().parent.parent
FFMPEG = PROJECT_ROOT / "bin" / "ffmpeg.exe"

ITEMS = [
    ("v.mp4", (640, 360), "mp4v", "MP4"),
    (
        "فيديو طويل الاسم لاختبار المعاينة والرينيم والموف 480x480.avi",
        (480, 480),
        "XVID",
        "AVI",
    ),
]

TRANSCODED_ITEMS = [
    ("preview sample [webm].webm", (640, 360), "WEBM", "libvpx-vp9"),
    ("فيديو مربع - MKV sample.mkv", (640, 360), "MKV", "copy"),
]


def make_video(path: Path, size: tuple[int, int], fourcc_name: str) -> None:
    width, height = size
    writer = cv2.VideoWriter(
        str(path), cv2.VideoWriter_fourcc(*fourcc_name), 24, (width, height)
    )
    if not writer.isOpened():
        raise RuntimeError(f"VideoWriter failed for {path.name}")

    for frame_index in range(120):
        frame = np.zeros((height, width, 3), dtype=np.uint8)
        frame[:, :, 0] = (frame_index * 2) % 256
        frame[:, :, 1] = np.linspace(0, 255, width, dtype=np.uint8)
        frame[:, :, 2] = np.linspace(255, 0, height, dtype=np.uint8)[:, None]
        cv2.putText(
            frame,
            f"My Space Test {frame_index:03d}",
            (20, max(40, height // 2)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.8,
            (255, 255, 255),
            2,
            cv2.LINE_AA,
        )
        writer.write(frame)

    writer.release()


for file_name, dimensions, codec, _format in ITEMS:
    destination = ROOT / file_name
    if not destination.exists():
        make_video(destination, dimensions, codec)

source_mp4 = ROOT / "v.mp4"
for file_name, _dimensions, _format, codec in TRANSCODED_ITEMS:
    destination = ROOT / file_name
    if destination.exists():
        continue
    command = [str(FFMPEG), "-y", "-v", "error", "-i", str(source_mp4)]
    if codec == "copy":
        command += ["-c", "copy"]
    else:
        command += ["-c:v", codec, "-b:v", "350k", "-an"]
    command.append(str(destination))
    result = subprocess.run(command, capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(f"FFmpeg failed for {file_name}: {result.stderr[:500]}")

with (ROOT / "_manifest.csv").open("w", newline="", encoding="utf-8-sig") as handle:
    writer = csv.writer(handle)
    writer.writerow(["FileName", "ExpectedResolution", "DurationSeconds", "Format"])
    for file_name, (width, height), _codec, file_format in ITEMS:
        writer.writerow([file_name, f"{width}x{height}", 5, file_format])
    for file_name, (width, height), file_format, _codec in TRANSCODED_ITEMS:
        writer.writerow([file_name, f"{width}x{height}", 5, file_format])

print(f"Created/verified {len(ITEMS) + len(TRANSCODED_ITEMS)} test videos in {ROOT}")
