# Confirmed Technical Debt and Risks

## Resolved foundation issues — 2026-09-03

- Database ownership is now explicit: the default database is `backend/media.db` regardless of process working directory. `MY_SPACE_DB_PATH` can override it for isolated tests/tools.
- `scan_locations.created_at` now migrates through a SQLite-compatible nullable column add followed by a timestamp backfill. The active Electron database was migrated successfully.
- Fresh bootstrap now creates `global_settings`, so settings endpoints work on a new database.
- Duplicate FastAPI method/path registrations were removed. The richer/current character, WebSocket, open-location, and rename handlers are now the only handlers registered for those routes.
- Scanner and Video Eater now use the bundled executables under root `bin/` instead of looking for a nonexistent `backend/bin/`.
- `start.bat` now reports and cleans the actual Vite port `5173`; the stale `5174` reference was removed.
- ESLint now ignores `frontend/src_backup_stable/`, so normal lint output reflects only the active frontend source.

## Remaining medium priority

### Large ownership hotspots

- `backend/app.py` is about 2k lines and mixes API composition with business/file logic.
- `backend/scanner.py`, `rule_engine.py`, `migrate_db.py`, and root `Downloader.py` contain high-complexity routines.
- `MediaGrid.jsx` and `SettingsDashboard.jsx` are large frontend responsibility clusters.

These are refactor candidates, not evidence that the product needs a wholesale rebuild.

### Frontend quality baseline

- Production `vite build` succeeds.
- ESLint cleanup completed on 2026-09-03: normal `npm run lint` passes with 0 errors and 0 warnings against the active frontend source.
- The cleanup removed unused state/props, empty catch bindings, and several avoidable state-sync effects while preserving current UI behavior.
- A small number of intentional effects keep narrowly scoped lint exceptions where they synchronize modal/editor state, hydrate async task data, or own browser Blob URL lifecycles.
- Route-level lazy loading now splits gallery, viewer, mods, tools, automation, characters, and settings code. The main production JS chunk is about 342 kB minified, down from about 918 kB, and the Vite >500 kB chunk warning is gone.

### Sparse/unsafe legacy tests

`backend/test_suite.py` provides useful in-memory Rule Engine coverage and passes 3/3. Other scripts such as `test_install.py` and `test_perchance.py` are manual integration utilities that can write real data and should not be run against the user's live database by default.

## Legacy / uncertain ownership

- `frontend/src_backup_stable/` is excluded from normal lint/build reasoning and retained only as historical reference until deliberately archived or removed.
- `MediaViewer.jsx` appears inactive in the current UI tree.
- Root `Downloader.py` predates the current `backend/video_eater.py` integration.
- Cleanup/migration scripts need individual review before execution; some directly mutate catalog data.

## Repository maintenance risk

The project directory is currently not a Git repository. There is no local commit history, diff safety net, or reliable way to distinguish intentional edits from accidental workspace changes. Establishing version control is a high-value maintenance step, but it was not done during this analysis because the user has not yet asked to change project governance.
