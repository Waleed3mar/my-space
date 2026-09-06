# Current Product Surface

This is a behavior inventory, not a promise that every implementation is production-ready.

## Gallery and media organization

- Image/video/GIF/WebP/WebM and other common media browsing.
- Masonry, Grid, and List presentation modes.
- Sorting, filtering, grouping, saved filters, search, and source-aware browsing.
- Multi-selection, drag selection, Shift-range selection, and bulk actions.
- Rename and bulk rename with prefix/suffix/index patterns.
- Move to folder, delete, favorite, hide, privacy blur, and native file/location opening.
- Tags, albums, related media, custom fields, and character relationships.
- Video markers and richer media viewer behavior.
- Scanner-managed thumbnails, previews, dimensions, and metadata repair utilities.

These interaction semantics are important product knowledge and should survive future refactors.

## Home and visual customization

- Configurable Home sections/carousels sourced from the media library.
- Dynamic backgrounds: particles, video/GIF, and album slideshow concepts.
- Global visual settings, animation controls, language/theme-related settings, and custom CSS.
- Persistent gallery UI preferences.

## Characters

The character system models more than a simple album: avatar/banner, rating, gender, aliases, race/nationality, biography, custom fields, linked media, and statistics are represented in the current UI/backend design.

The current live backend has one active Character route set. A remaining legacy coupling still mirrors Character names into taxonomy Tags when media is linked; this should be repaired in the Character package so Characters remain first-class relationships.

## Automation

- Rule schema plus CRUD/toggle/duplicate/execute flows.
- Conditions/actions over files and media metadata.
- Background execution with task status.
- Existing test coverage for core Rule Engine behavior.

Automation is a real subsystem, though the current UI/configuration still has prototype-level edges.

## Mod Manager

- Archive-driven mod installation workflow.
- Installation history.
- Rule-driven installation behavior through the backend mod engine.

The current `rules.json` is effectively a Skyrim `test_env` configuration, so the subsystem should be treated as implemented concept + limited current configuration rather than a finished multi-game manager.

## Creative Suite

### Perchance / AI sessions

- Stores session metadata and generated images.
- Hash-based duplicate avoidance.
- Prompt/negative prompt/seed/source metadata capture.
- Session browsing and deletion.
- Generated images can enter the main media library.
- Chrome extension extracts Perchance data from browser pages.

### Video Eater

- Accepts URLs and time segments.
- Downloads/cuts segments with yt-dlp/FFmpeg.
- Queue/concurrency/pause/resume integration.
- Tracks download history and avoids repeated queued/completed segments.
- Associates output with the media/tool workflow.

The root-level `Downloader.py` is an older standalone downloader implementation; the active UI/API path uses `backend/video_eater.py`.

## Settings and maintenance

- Scan/source management.
- Album/tag management.
- Home/gallery/global display configuration.
- Heavy task controls and task status.
- Data-integrity tools for missing dimensions/metadata and invalid media.

Maintenance endpoints can mutate filesystem/catalog state and should not be used casually during inspection or testing.

## Browser extension

`extension/` is a Manifest V3 "My Space Integrator" with page image scanning, injected controls, selected/all downloads, send/sync-to-app workflows, app status checks, album/session selection, and Perchance-specific metadata extraction.

## Historical/reference areas

- `frontend/src_backup_stable/` is a historical frontend snapshot. Current `frontend/src/` has diverged substantially and is the active source.
- `frontend/src/components/MediaViewer.jsx` appears unreferenced by the active component tree; `MediaModal.jsx` is the currently mounted viewer path.
- `_backups/`, root `Downloader.py`, migration/cleanup scripts, and older manual test scripts should be treated as reference/maintenance material until each is explicitly revalidated.
