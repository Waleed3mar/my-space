# Development Notes for Future Work

## Current safe baseline

- Official dev startup: root `npm start`.
- Frontend: `http://localhost:18473`.
- Backend and sync API: `http://localhost:18472`.
- Default runtime DB: `backend/media.db` regardless of process working directory; `MY_SPACE_DB_PATH` is available for isolated overrides.
- Vite production build succeeds.
- Rule Engine in-memory test suite: 3/3 passing.
- Normal frontend lint targets the active source only and passes with 0 errors and 0 warnings.
- FastAPI route registrations are unique by method/path for the previously duplicated character, WebSocket, open-location, and rename APIs.
- Bundled FFmpeg/FFprobe resolve from root `bin/`.

## Inspection rules

- Do not run destructive maintenance endpoints or cleanup scripts against the live DB just to test them.
- Do not use `test_install.py` or `test_perchance.py` against live data without reviewing their writes first.
- Do not infer the active DB from filename alone; check startup cwd/config.
- Preserve filesystem + database synchronization when changing rename/move/delete behavior.
- Treat feature behavior as product knowledge even if its implementation is later replaced.

## Before major feature work

The data-path/schema and duplicate-route foundations have been repaired. Remaining cleanup should be handled when it intersects requested work:

1. Split only the backend/frontend hotspots that block requested work; avoid refactoring the whole project speculatively.
2. Active frontend lint cleanup completed on 2026-09-03; keep `npm run lint` green as focused frontend work continues.
3. Route-level code splitting completed on 2026-09-03; keep new large feature areas lazy-loaded so the initial bundle stays below Vite's 500 kB warning threshold.
4. Decide how version control should be introduced before broad edits.

## Current analysis limits

The analysis establishes the current product and technical baseline. It does not define the future product specification, choose a final architecture, or authorize removal of existing features. Future requirements should be evaluated against this baseline rather than starting from a blank-slate design.
