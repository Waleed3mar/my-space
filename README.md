# My Space

A personal, local-first desktop app for organizing a large media library: images, videos and GIFs, the characters that appear in them, and the tools around them. Everything runs on your own machine. Your files stay where they are, and the catalog lives in a local SQLite database.

My Space is a hybrid app: an **Electron** shell around a **React** interface, backed by a **FastAPI** service in Python. A companion **Android app** syncs with the desktop over USB or Wi-Fi, and a **Chrome extension** feeds AI-generation sessions into the library.

---

## Features

**Gallery**
- Masonry, grid and list views, virtualized for libraries with tens of thousands of items
- Search by name or tag, filters, grouping, saved filters and sorting
- Multi-select with drag, Shift-click ranges, `Ctrl+A` and `Escape`, plus bulk rename, move, tag, favorite, hide and delete
- Generated thumbnails and video previews, cached as WebP / WebM
- Media viewer with video markers

**Characters**
- Character profiles with avatar, banner, aliases, custom fields and statistics
- Linked media per character, featured media and visual details

**Home**
- A free-form canvas of widgets (slideshows, stacks, grids, tag clouds) fed by the library
- Dynamic backgrounds, themes, animations and custom CSS

**Automation and tools**
- Rule engine: conditions and actions that tag, move or organize files, run on new media or across the whole library
- Background task queue with live progress and a separate fast lane for deletes
- **Video Eater**: download and cut video segments (yt-dlp + FFmpeg)
- **Perchance sessions**: store AI-generated images with their prompts and seeds
- Mod manager (archive-based install with rules)

**Sync**
- Android companion app (Expo / React Native) that pairs with the desktop over USB (ADB reverse tunnel) or the local network

---

## Tech stack

| Layer | Technology |
|---|---|
| Desktop shell | Electron 28 |
| Frontend | React 19, Vite 7, Tailwind CSS 3, Framer Motion, react-virtuoso |
| Backend | Python, FastAPI, Uvicorn, WebSockets, SQLite (WAL) |
| Media processing | Pillow, OpenCV, FFmpeg / FFprobe, yt-dlp |
| Mobile | Expo / React Native (`mobile/`) |
| Browser extension | Chrome Manifest V3 (`extension/`) |

---

## Quick start (Windows)

### Prerequisites

- **Node.js** 18+ and npm
- **Python** 3.10+ with tkinter (included in the standard Windows installer)
- **FFmpeg**: put `ffmpeg.exe` and `ffprobe.exe` in `bin/` at the project root, or point `MY_SPACE_FFMPEG_BIN` at them. `bin/` is git-ignored.
- *Optional:* Android platform-tools (`adb`) for USB sync

### Install

```bash
# JavaScript dependencies (root + frontend)
npm run install:all

# Python dependencies (a venv in backend/venv is picked up automatically)
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
cd ..
```

### Run

| Command | What it starts |
|---|---|
| `start.bat` | The full desktop app (backend + frontend + Electron) |
| `start-server.bat` | Backend + frontend only, to use in a browser at http://localhost:18473 |
| `npm start` | Frontend dev server + Electron (Electron starts the backend if it isn't running) |
| `npm run start:servers` | Backend + frontend dev servers |

Ports: the backend listens on **18472**, the frontend on **18473**.

On first launch, open **Settings** and add your media folder as a source, then press **F5** to scan. Thumbnails and previews are generated in the background afterwards.

---

## Project structure

```
My Space/
├── electron_app/        Electron main process (window, backend startup, USB sync tunnel)
├── frontend/            React + Vite UI
│   └── src/
│       ├── components/  Gallery, Characters, Home canvas, Settings, tools
│       ├── lib/         Shared events and the Activity Center
│       └── utils/       Filtering and preview helpers
├── backend/             FastAPI service
│   ├── app.py           API routes, task queue, WebSocket status
│   ├── scanner.py       Library scanning, thumbnails, video previews
│   ├── media_catalog.py Media listing and serialization
│   ├── rule_engine.py   Automation rules
│   ├── database.py      Schema and migrations
│   └── test_*.py        Backend tests
├── mobile/              Android companion app (Expo)
├── extension/           Chrome extension for Perchance sessions
├── _fonts/              Bundled fonts used by the font picker
├── scripts/             Launch and maintenance scripts
└── docs/project-analysis/  Architecture notes, roadmap and technical debt
```

---

## Configuration

Optional environment variables, all with sensible defaults:

| Variable | Purpose |
|---|---|
| `MY_SPACE_DB_PATH` | Path of the SQLite catalog (default `backend/media.db`) |
| `MY_SPACE_API_PORT` / `MY_SPACE_FRONTEND_PORT` | Override ports 18472 / 18473 |
| `MY_SPACE_FFMPEG_BIN` | Location of the FFmpeg binary |
| `MY_SPACE_THUMB_CACHE` | Thumbnail cache directory |
| `MY_SPACE_ADB` | Path to `adb` for USB sync |
| `MY_SPACE_ALLOWED_ORIGINS` | Extra allowed CORS origins |
| `MY_SPACE_EXTENSION_IDS` | Chrome extension IDs allowed to call the API |
| `MY_SPACE_SYNC_IMPORT_DIR` | Where media received from the phone is stored |

---

## Development

```bash
# Frontend
cd frontend
npm run lint
npm run build

# Backend tests: always use a temporary database, never your real catalog
cd backend
pip install -r requirements-dev.txt
set MY_SPACE_DB_PATH=%TEMP%\myspace-test.db
python -m pytest -q --ignore=test_install.py --ignore=test_perchance.py
```

> `test_install.py` and `test_perchance.py` write to live data, so they are excluded from normal runs.

The mobile app has its own scripts: `npm run mobile:start` and `npm run mobile:typecheck`.

Deeper documentation lives in [`docs/project-analysis/`](docs/project-analysis/): architecture, the sync design, the Home canvas, the visual system, the roadmap and known technical debt.

---

## Data and privacy

- The catalog (`*.db`), thumbnails and previews (`backend/data/`) and backups are **git-ignored** and never leave your machine.
- Deleting media from the app removes the file from disk. There is no recycle bin.
- Maintenance tools in Settings can change files and the catalog. Back up `backend/media.db` before bulk operations.

---

## License

Private project. All rights reserved.
