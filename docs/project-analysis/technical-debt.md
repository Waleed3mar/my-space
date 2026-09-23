# Confirmed Technical Debt and Risks

## Resolved foundation issues — 2026-09-03

- Database ownership is now explicit: the default database is `backend/media.db` regardless of process working directory. `MY_SPACE_DB_PATH` can override it for isolated tests/tools.
- `scan_locations.created_at` now migrates through a SQLite-compatible nullable column add followed by a timestamp backfill. The active Electron database was migrated successfully.
- Fresh bootstrap now creates `global_settings`, so settings endpoints work on a new database.
- Duplicate FastAPI method/path registrations were removed. The richer/current character, WebSocket, open-location, and rename handlers are now the only handlers registered for those routes.
- Scanner and Video Eater now use the bundled executables under root `bin/` instead of looking for a nonexistent `backend/bin/`.
- Desktop and browser launchers now share the dedicated port contract: Vite `18473` and backend/sync API `18472`.
- ESLint now ignores `frontend/src_backup_stable/`, so normal lint output reflects only the active frontend source.

## Remaining medium priority

### Large ownership hotspots

- `backend/app.py` is now about 5k lines and mixes API composition with business/file logic.
- `backend/scanner.py`, `rule_engine.py`, `migrate_db.py`, and root `Downloader.py` contain high-complexity routines.
- `MediaGrid.jsx` and `SettingsDashboard.jsx` are large frontend responsibility clusters.

These are refactor candidates, not evidence that the product needs a wholesale rebuild.

### Frontend quality baseline

- Production `vite build` succeeds.
- ESLint cleanup completed on 2026-09-03. The current active frontend still passes with 0 errors; one known `PluginsManager.jsx` exhaustive-deps warning remains.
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

The project is now under Git and the active Android/sync branch has useful implementation history. The present risk is different: the working tree currently contains a large amount of active, uncommitted cross-cutting sync/security/mobile work plus pre-existing user files and temporary artifacts. Future work must avoid destructive cleanup/reset operations and should split stabilized work into reviewable commits only when the user explicitly asks to commit.

## Sync / LAN follow-up risks — 2026-09-22

- Sync-boundary desktop reconciliation deliberately trades minimal mutation-hook duplication for a full scan of supported metadata/relationship tables on each push/pull boundary. It is correct for the current scale but should be profiled before very large metadata catalogs.
- Android records conflict/rejected outgoing changes as blocked per-peer state so they no longer retry forever, but a user-facing keep-local/keep-remote/rebase workflow is still missing.
- Android can receive Tags, Albums, Characters, and supported relationships, and now has basic create/rename producers/UI for the three scalar entity types. Full-field editing, delete flows, and relationship editing are still missing.
- LAN peer authentication is functional, but transport remains plaintext HTTP. TLS is the correct future boundary if protection against passive sniffing on an untrusted/shared LAN is required.
- The current local-machine trust model deliberately keeps origin-less loopback native/Electron access frictionless. Chrome-extension loopback access is now restricted to the stable My Space extension ID (plus explicitly configured development IDs); a stronger local hostile-process threat model would require a separate native/extension trust mechanism.
