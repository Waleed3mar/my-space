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

These agreed enhancements remain in the plan after the repair baseline and Activity Center infrastructure work:

1. Smart Collections / Smart Albums.
2. Advanced Tag behavior.
3. Bulk Metadata Editor.
4. Typed Custom Fields.

**Current state:** pending. Resume these in this order after any immediate Activity Center visual corrections are accepted, then proceed to Package 4.

## Package 4 - Characters

- Character creation and editing.
- Avatar and Banner.
- Character-media relationships.
- Aliases, descriptive data, and rating.
- Character Custom Fields.
- Statistics.

Characters remain a first-class domain entity, not merely an advanced Tag.

**Next audit target:** the current Character-media add path still mirrors a Character name into a taxonomy Tag for legacy compatibility, while unlinking the Character does not remove that Tag. Package 4 should remove or safely migrate that coupling and keep user-created taxonomy independent.

## Package 5 - Tasks & Automation

- Rules Engine.
- Conditions and Actions.
- Manual and automatic rule execution.
- Task Queue.
- Progress tracking.
- WebSocket live updates.
- Pause/Resume and heavy jobs.

Reliability and safety are especially important here because failures can fan out into many filesystem operations.

## Package 6 - Creative Tools & Import

- Creative Suite.
- Video Eater.
- Video segment download/cutting.
- Perchance Sessions.
- Importing generated images into the main library.
- Browser Extension.
- Sending/downloading media from external sources into My Space.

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

This is where the richer Cyberpunk / Nightclub / visually dense personal-world direction can be explored after the underlying behavior is stable.

**Current state:** one repair pass was completed early in commit `b4233bc` (`Repair home dashboard customization`). Keep that useful work, but do not treat it as changing the agreed package order; further package-level work waits until Packages 3-6 have been handled.

## Package 8 - Desktop & Special Systems

- Electron desktop integration.
- Packaging and application startup/runtime behavior.
- Mod Manager.
- Mod installation, history, and rule integration.
- Frontend/FastAPI desktop integration.
- Revalidation and cleanup of legacy/unused areas such as the old root `Downloader.py` where appropriate.

The Mod Manager should be reviewed as a product boundary: it may remain a core area or become a more isolated module inside My Space.

## Agreed package order

Foundation -> Gallery -> Organization -> Characters -> Automation -> Creative Tools -> Home/Visual -> Desktop/Mods

---

## Cross-cutting future direction: Tablet / Mobile + permanent device sync

The Android version is planned primarily for tablets, but it must be a real local-first My Space client rather than a remote viewer for the PC.

This future direction does **not** change the package order above and is not a request to build Android/sync now. It is a design constraint on current desktop work so we do not create avoidable platform lock-in.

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

### Replication and offline ideas reserved for the sync design phase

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

The detailed sync protocol, conflict rules, transfer security, and mobile UX remain future design work.

### Constraint on desktop development now

New domain logic should avoid unnecessary direct dependence on:

- Windows filesystem semantics.
- Electron.
- The Chrome Extension.
- FFmpeg being installed on the same device that requested a task.

Where practical, keep portable service boundaries around Media, Capture, Jobs, Devices, and Sync.

See `mobile-sync-architecture.md` for the dedicated architectural note.
