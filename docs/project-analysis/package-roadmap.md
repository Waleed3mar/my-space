# My Space - Official Package Roadmap

This file records the package order agreed for working through the existing product. It is the sequencing reference for repair, validation, and later development. `product-surface.md` remains a behavior inventory; it must not be used as a substitute for this package order.

## Working cycle inside every package

1. Inspect what is actually implemented.
2. Identify confirmed defects, weak behavior, and unsafe assumptions.
3. Repair the confirmed problems without deleting useful product behavior.
4. Verify with focused tests/build/runtime checks as appropriate.
5. Only after the package is stable, discuss redesigns and new features.

The intent is to avoid polishing or expanding a subsystem whose foundations are still unreliable.

## Package 1 - Foundation & Media Engine

- Folder scanning and media import.
- Metadata, dimensions, thumbnails, and previews.
- Repair tools for missing/invalid media data.
- SQLite catalog/configuration data.
- Core filesystem operations: move, delete, rename, and bulk rename.

**Current state:** foundation repair work is substantially complete; continue only with defects discovered by later packages.

## Package 2 - Gallery & Media Viewer

- Image/video/GIF/WebP/WebM and other media browsing.
- Grid, Masonry, and List layouts.
- Virtualized Gallery and large-library performance.
- Gallery settings.
- Media Viewer.
- Video playback, markers, and chapters.

**Current state:** core functional repair and performance work is complete. Additional UI polish is intentionally deferred until later.

## Package 3 - Library Organization & Management

- Tags.
- Albums.
- Advanced Tags.
- Custom Fields.
- Search, Filters, and Saved Filters.
- Favorites, Hidden, and Privacy behavior.
- Related Media.

This package must also review whether the current data relationships are genuinely suitable for the long-term "My World" concept, rather than treating the existing organization model as automatically final.

**Current state:** complete for the current repair baseline. Repair passes fixed partial Tag updates, real parent-tag IDs/cycle validation, Saved Filter synchronization/legacy safety, bulk album refresh, Custom Field persistence refresh, Related Media query/navigation, inactive Tag/Album reassignment, and Sources Manager error handling. Favorites and Hidden are explicit media flags rather than magic taxonomy Tags; legacy `FAV`/`HIDDEN` links migrate into those flags, and Privacy Blur remains a separate visual setting. The accepted organization model and future sync boundaries are recorded in `library-organization-architecture.md`.

### Pre-Package 4 cross-cutting infrastructure pass

Before starting Characters, the Gallery bulk-action flow and bottom status bar received a shared infrastructure pass. Bulk delete now uses one confirmation and one queued logical operation with child progress/failure reporting. The bottom bar is now the Activity Center with separate Summary, Notifications, Operations, and Information drawers, while transient notifications and persistent operations remain independently visible. Notifications use a vertical feed, confirmations render inside the bar instead of native dialogs, Gallery selection/edit mode uses the same visual language, and clicking the normal bar context opens/toggles Summary. A reusable `--ui-*` visual token layer sits above the existing themes so new UI can share surfaces, semantic states, radii, shadows, and motion rules. The design-system baseline is documented in `visual-system.md`.

**Current state:** implemented and verified through commits `3131ae8` and `3e18196`. Frontend lint and production build pass after the latest refinement.

### Package 3B - Organization enhancements before Characters

These agreed enhancements were completed after the repair baseline and Activity Center infrastructure work:

1. Smart Collections / Smart Albums.
2. Advanced Tag behavior.
3. Bulk Metadata Editor.
4. Typed Custom Fields.

**Current state:** complete for the current package scope. Smart Collections are persisted dynamic filter definitions with separate saved-filter identity; Advanced Tags support aliases and validated single-parent hierarchy; the Gallery selection flow now exposes one bulk metadata editor backed by a single transactional API for Album, Rating, Favorite/Hidden state, Tag add/remove, and Custom Field set/remove; and new Custom Field values can carry `text`, `number`, `boolean`, `date`, or `url` types while legacy primitive JSON values remain readable. The centralized Data & Fields / Schema Studio remains a later Character/product enhancement rather than part of this package. Backend organization tests pass 19/19, frontend lint has no errors, and the production build passes after this pass.

## Package 4 - Characters

- Character creation and editing.
- Avatar and Banner.
- Character-media relationships.
- Aliases, descriptive data, and rating.
- Character Custom Fields.
- Statistics.
- Search, sorting, status/gender filters, and Character Collections.
- Quick Character View plus a separate Full Profile hub.
- Full Profile sections for Overview, Media, Albums, Tags, Relations, Notes, and Activity.
- Featured Media pins for up to six already-linked media assets.
- Favorite, Hidden, and Archived Character states.
- Metadata-provider/scraper entry points from Character creation and profile views.

Characters remain a first-class domain entity, not merely an advanced Tag.

**Current state:** the relationship repair pass and the first Character development pass are complete. Character-media links now use `character_media` as the source of truth without mirroring Character names into taxonomy Tags. The existing card/exhibition-style Quick View is preserved, while a separate Full Profile provides the Character hub. Card image/video counters open the Character-scoped Gallery with the matching media-type filter; hidden media remains available inside that explicit Character scope even when it is hidden from the general Gallery. Featured Media, Notes, Relations, Activity, Character Collections, and Favorite/Hidden/Archived state now have persisted backend support and corresponding profile UI. Legacy Character-media links intentionally keep `linked_at` empty so Activity does not invent a historical link time during migration; new links record their real timestamp.

**Later Character enhancements:** alternate list/card presentation modes beyond the preserved current design, Merge Characters, Smart Linking/automation, Character import/export, and the centralized Data & Fields / Schema Studio remain later development work rather than part of this pass.

## Package 5 - Tasks & Automation

- Rules Engine.
- Conditions and Actions.
- Manual and automatic rule execution.
- Task Queue.
- Progress tracking.
- WebSocket live updates.
- Pause/Resume and heavy jobs.

Reliability and safety are especially important here because failures can fan out into many filesystem operations.

**Current state:** repair baseline complete for the current scope. Manual `Run All Rules` execution enters the shared Task Queue instead of bypassing it through FastAPI background tasks; retroactive media automation reports progress through the task WebSocket and persists file-path/name and Tag changes; `kill_current` cancels the actual asyncio runner as well as setting the cooperative kill flag; unsafe multi-task concurrency remains intentionally serial until progress/cancellation state is per active task; Tag-list conditions are case-insensitive and numeric condition failures are safe; and the Automation UI uses the dynamic LAN-aware API base plus Activity Center notifications/confirmation. The final audit also fixed automatic scan scope/Tag persistence, introduced scope-aware rule schema/editor filtering with backend validation, and repaired Mods automatic execution so rules operate on installed paths while keeping `installed_mods.install_path` synchronized and supporting folder Copy. Runtime smoke testing after a backend restart confirmed the scoped Global/Mods/Knowledge choices are served and rendered correctly. Later Automation enhancements remain deferred until the roadmap returns to feature expansion.

## Package 6 - Creative Tools & Import

- Creative Suite.
- Video Eater.
- Video segment download/cutting.
- Perchance Sessions.
- Importing generated images into the main library.
- Browser Extension.
- Sending/downloading media from external sources into My Space.

**Current state:** repair baseline complete for the current scope. Perchance now uses the LAN-aware API base and imports generated media with normalized taxonomy relationships plus core file/dimension metadata; Video Eater registers normalized Tags, handles same-path re-downloads without duplicate-path failures, treats missing output as an error instead of a completed download, and correctly recognizes completed history rows in the UI; Creative Suite fetch paths reject malformed/error responses instead of allowing component-state crashes. Browser Extension bulk sync now waits for My Space persistence before marking images as processed, preserves failed/partial selections for retry, validates source-image responses, and routes background requests through its shared API constant. The repair gate passed 4 isolated Creative backend tests, extension syntax checks, frontend lint/build, fresh-backend endpoint checks, and live read-only Video Eater/Perchance smoke tests. End-to-end Chrome capture remains intentionally unperformed in this pass to avoid writing test assets into the user's live library.

This package groups the workflows that bring new media and creative-session data into the library.

## Package 7 - Home & Visual Experience

- Home Dashboard.
- Sections and carousels.
- Dynamic Backgrounds.
- GIF, Video, and Album Slideshow backgrounds.
- Themes.
- Animations.
- Custom CSS.
- Global visual settings.

**Current state:** repair baseline complete for the current scope. Home sections now respect Hidden/source-availability state, incomplete section rules no longer expose the whole library, rule-based sections derive stable titles/status text from their active rule, and Home configuration reads/writes are hardened against malformed responses and out-of-order rapid saves. Album Slideshow now uses the real My Space Album relationship while preserving legacy folder-slideshow configs; GIF/video fallback serving uses the file's real MIME type instead of treating unknown files as MP4. The visual settings surfaces for theme persistence, animations/brand motion, Custom CSS, and Home configuration were revalidated in the running UI. Verification passed Python compilation, frontend lint with 0 errors and only the pre-existing `PluginsManager.jsx` warning, a 500-module production build, an isolated fresh-backend smoke on port 8001, an `image/gif` HEAD check against an existing GIF, and live read-only Home/Settings UI smoke checks.

This is where the richer Cyberpunk / Nightclub / visually dense personal-world direction can be explored after the underlying behavior is stable.

An earlier repair pass was completed in commit `b4233bc` (`Repair home dashboard customization`). That work remains part of the current baseline and has now been followed by the package-level repair/verification pass above.

## Package 8 - Desktop & Special Systems

- Electron desktop integration.
- Packaging and application startup/runtime behavior.
- Mod Manager.
- Mod installation, history, and rule integration.
- Frontend/FastAPI desktop integration.
- Revalidation and cleanup of legacy/unused areas such as the old root `Downloader.py` where appropriate.

**Current state:** repair baseline complete for the current runtime scope. Mod Manager now uses the LAN-aware frontend API base, reads game choices from an explicit `/api/mods/config` contract, validates HTTP responses, keeps the existing Electron local-path install path, and adds a browser/LAN multipart-upload path. Both install paths validate game/source state before queueing and run through the shared task engine; synchronous extraction/install work runs off the event loop, failures propagate to task reporting, uploaded temporary archives are cleaned after the job, and installed-Mod automation still targets/persists the final installed path. `mod_engine.py` now resolves its rules file and relative game roots from the backend module directory instead of depending on process CWD.

Electron startup now probes for an existing My Space backend, reuses it when present, waits for backend readiness before opening the application window, and only retains ownership of a backend process that Electron itself launched. The desktop/browser launchers no longer kill arbitrary processes that happen to own ports 8000/5173: they identify My Space services, reuse them where possible, and fail closed on foreign port conflicts. Vite remains LAN-visible through `vite.config.js` and now uses `strictPort` so the Electron shell cannot silently attach to an unexpected fallback dev port. The root `Downloader.py` was revalidated as an unreferenced legacy implementation; it remains reference material rather than being deleted during this repair pass.

Verification passed Python compilation, 4 focused Desktop/Mods tests, the existing 9 Tasks/Automation tests, frontend lint with 0 errors and only the known `PluginsManager.jsx` hook warning, a successful 500-module production build, Electron main-process syntax checking, a non-destructive browser-launcher smoke against the already-running My Space services, a fresh backend smoke on port 8001 (`status`, Mod config/history, and pre-queue invalid-install rejection), module-relative rules loading from project-root CWD, and a live Mod Manager UI smoke showing the configured Skyrim target and empty history without crashing. The live port-8000 backend was then restarted onto the current code and `/api/mods/config` was verified there.

Standalone distributable packaging is still a delivery concern rather than a repaired runtime defect: the current product runs as the Electron/Vite/FastAPI local application and does not yet contain a complete self-contained installer/bundled-Python release pipeline. That should be treated as a dedicated release-packaging task when a distributable build is required, instead of being implied by the development launcher.

The Mod Manager should be reviewed as a product boundary: it may remain a core area or become a more isolated module inside My Space.

## Agreed package order

Foundation -> Gallery -> Organization -> Characters -> Automation -> Creative Tools -> Home/Visual -> Desktop/Mods

---

## Active cross-cutting track: Tablet / Mobile + permanent device sync

The Android version is aimed primarily at tablets and is being implemented as a real local-first My Space client rather than a remote viewer for the PC.

The original eight-package repair order above is complete for its baseline. Android/sync has therefore moved from an architectural constraint into an active implementation track.

### Current implementation state — 2026-09-22

- Android has its own SQLite state, local/SD-card source scanning, Gallery/Viewer, and local-first startup.
- Windows/Android pairing works with durable device identity and authenticated peer tokens.
- USB and Wi-Fi transports are both represented, and the Android client can switch between them.
- Windows exposes a paginated library manifest plus authenticated thumbnails/files; Android progressively materializes remote library availability and can download chosen media locally.
- Push/pull change sync is revisioned and idempotent, with per-peer delivery receipts.
- Desktop apply currently handles media shadow state/replicas plus Tags, Albums, Characters, and the three implemented relationship types.
- Desktop metadata reconciliation publishes changes from existing CRUD/bulk/import paths at the sync boundary.
- The current stabilization pass prevents blocked conflict/rejected changes from retrying forever, validates duplicate changeId envelopes, and drains large outgoing queues in batches.
- LAN browser access is paired through HttpOnly cookies while Android/native sync continues to use explicit peer headers.
- Android now exposes a basic local-first Data surface for creating and renaming Tags, Albums, and Characters; those edits queue immediately and synchronize later.
- Loopback browser-extension access is tied to the stable My Space extension ID instead of accepting every Chrome-extension origin.

The next large development boundary after stabilization is generalized **File Transfer / Replication** rather than adding more transport-specific special cases. Richer Android metadata editing (full fields, deletes, and relationships) and user-facing conflict resolution remain follow-up work.

### Independent local clients

Both PC and tablet should have:

- Their own local database/state.
- Their own locally scanned media locations, including Android internal/SD-card folders.
- Local thumbnails/cache and local playback.
- The ability to work while the other device is offline.
- A queue of offline metadata/job changes that can synchronize later.

When the peer is available, the app discovers it in the background, authenticates, compares sync state, exchanges changes, and updates availability progressively. Startup must not block on a full synchronization.

### Logical media asset vs physical replica

The durable model is:

`MediaAsset != MediaReplica / physical file location`

One logical asset can have a replica on the PC, a replica on the tablet, both, or only a remote replica currently reachable through another device.

If the same asset exists on both devices, it appears once in the library. The current device prefers its own local replica for display/playback and exposes availability/source badges such as `PC`, `Tablet`, `Local`, and `Remote`.

### Three separate synchronization concerns

1. **Metadata Sync** - tags, albums, characters, favorites, markers, ratings, custom fields, metadata, capture/session information, and job state.
2. **Media Availability** - which devices currently own a usable replica of an asset.
3. **File Transfer / Replication** - moving or copying the actual media only on demand or according to rules.

Metadata synchronization should stay fast and independent from large transfers.

Conflict resolution is field-aware rather than one blanket `last write wins` rule. Set-like data such as Tags can often merge; scalar operations such as Rename need a deterministic conflict policy/history.

### Device capabilities and job routing

Each installation should have durable identity/capability information such as:

- `device_id`
- `device_name`
- `device_type`
- `last_seen`
- advertised capabilities

Example desktop capabilities can include FFmpeg, yt-dlp, Browser Extension capture, heavy processing, and local library access. Tablet capabilities can include local/SD media, touch-oriented viewing, Android Share capture, remote jobs, and any local processing that Android can perform well.

Heavy/platform-specific actions should be modeled as jobs with requirements, not as code that assumes the requesting device performs the work. A tablet can execute an operation locally when suitable; otherwise it can submit the same job to a capable PC worker. If no worker is online, the job remains waiting and resumes when one appears.

This can later evolve into a small distributed My Space job system across desktop, laptop, tablet, or other trusted devices.

### Capture is a capability, not a browser-extension assumption

Perchance/session capture must be separated from the current Chrome Extension transport.

The same logical Capture Service can have different adapters:

- Desktop browser extension.
- Android Share Sheet / Share Intent.
- An in-app browser or another Android-specific adapter for deeper session capture when necessary.

The product feature stays the same while the platform adapter changes.

### Replication and offline ideas reserved for the next sync phases

Examples worth preserving for later design include:

- Auto-download Favorites to Tablet.
- Auto-download images under a chosen size threshold.
- Never auto-download large videos unless requested.
- Keep the last N viewed items available offline.
- Smart Replication Rules.
- Offline Packs.
- Remote Streaming.
- Nearby Transfer.
- Sync History.
- Selective Cache.

The first sync protocol and conflict-detection layer now exists. Richer conflict resolution, generalized transfer security, replication policy, and broader mobile UX remain future design/development work.

### Constraint on desktop development now

New domain logic should avoid unnecessary direct dependence on:

- Windows filesystem semantics.
- Electron.
- The Chrome Extension.
- FFmpeg being installed on the same device that requested a task.

Where practical, keep portable service boundaries around Media, Capture, Jobs, Devices, and Sync.

See `mobile-sync-architecture.md` for the dedicated architectural note.
