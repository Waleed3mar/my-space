# Current Architecture

## Runtime stack

- Desktop shell: Electron 28.
- Frontend: React 19.2, Vite 7.2, Tailwind CSS 3.4, Framer Motion.
- Backend: Python 3.14 environment, FastAPI/Uvicorn, WebSockets.
- Media tooling: OpenCV, Pillow, FFmpeg/FFprobe, yt-dlp.
- Persistence: direct `sqlite3` access to `media.db`.
- Browser integration: Manifest V3 Chrome extension.

## Startup and process model

Root `npm start` runs Vite and Electron concurrently. Electron waits for Vite on port `18473`, then starts `backend/app.py` using `backend/venv` when available. Critically, Electron launches Python with `cwd=backend`.

The frontend runs on port `18473` and the backend/sync API on `18472`. Vite and FastAPI bind to `0.0.0.0`. `frontend/src/config.js` derives the backend host from `window.location.hostname` and accepts `VITE_API_BASE`/`VITE_API_PORT` overrides, so Electron, local browser mode, and LAN clients share the same endpoint contract.

Electron currently opens DevTools automatically and loads the Vite development server. There is no production packaging/runtime flow established in this repository yet.

## Backend organization

`backend/app.py` is the central API composition file and currently also contains substantial business/file-operation logic. More focused modules already exist:

- `scanner.py` - media scanning, metadata, thumbnails/previews.
- `rule_engine.py` / `rule_definitions.py` - automation rules.
- `mod_engine.py` - mod installation flow.
- `tools_engine.py` - Perchance/creative-session persistence and related tooling.
- `video_eater.py` - yt-dlp segment download/cut flow.
- `database.py` - schema bootstrap and SQLite connection helper.

FastAPI REST endpoints cover media CRUD/organization, filters, markers, characters, settings, maintenance, rules, mods, Perchance, Video Eater, and task controls. A custom background task queue and WebSocket status channel provide progress reporting for heavy work.

## Frontend organization

`frontend/src/App.jsx` owns the main product navigation: Home, Gallery, Mod Manager, Creative Suite, Automation, Characters, and Settings.

Important large components include `MediaGrid.jsx`, `SettingsDashboard.jsx`, `HomeDashboard.jsx`, and `CharactersDashboard.jsx`. State is mostly local React state plus `SettingsContext`; backend communication is direct `fetch` calls rather than a centralized API client.

## Data model and ownership

SQLite tables include media assets, tags, albums, media/tag relations, characters and character/media relations, saved filters, scan locations, video markers, tool/session data, rule/mod history, and settings-related data.

Database path ownership is currently implicit: `backend/database.py` sets `DB_NAME = "media.db"`, so the selected database depends on process working directory.

- Normal Electron launch uses `backend/media.db` because Electron starts Python with `cwd=backend`.
- Running `python backend/app.py` from the project root uses root `media.db` instead.

Both files currently exist and contain different schema/data states. Until this is resolved, `backend/media.db` is the runtime database for the official Electron startup path.

## Media pipeline

Scan locations are persisted in SQLite. `scanner.py` discovers supported image/video formats, reads dimensions/metadata, stores media records, and generates cached thumbnails/previews under backend data directories. Gallery operations can also rename, move, delete, hide/favorite, tag, album-link, or open files natively, so physical filesystem state and SQLite catalog state must remain synchronized.

Video preview/dimension work depends on FFmpeg/FFprobe. The code searches `backend/bin`, then falls back to system `PATH`. Portable binaries currently live in project-root `bin`, so this machine works because system FFmpeg is available, but the portable fallback layout is inconsistent.

The Chrome extension can inspect page images, download locally or send assets/metadata to My Space, including Perchance-specific prompt/seed/session data.
