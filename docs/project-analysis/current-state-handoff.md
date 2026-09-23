# My Space - Current State Handoff

Updated: 2026-09-22

This file is the compact-safe handoff for the current My Space work. Read it together with `package-roadmap.md`, `visual-system.md`, `library-organization-architecture.md`, and `mobile-sync-architecture.md` before continuing package work.

## Current verified Git baseline

Latest completed implementation commits:

- `3e18196` - Refine activity center interactions.
- `3131ae8` - Build activity center and bulk action foundation.
- `0f3d37c` - Finish library organization repair pass.
- `382c20c` - Unify favorite and hidden media state.
- `d917d14` - Repair library organization flows.

Before this handoff update, the working tree contained only the user's pre-existing untracked files listed below. Do not modify, delete, stage, or commit them unless the user explicitly asks:

- `Downloader.py`
- `Project_Overview_AR.md`
- `backend/rules.json`
- `backend/test_result.txt`
- `debug_electron.js`
- `frontend/.gitignore`
- `frontend/README.md`
- `gallery-terra-finish.patch`
- `test_mod_logic.py`

## Package status

- Package 1 - Foundation & Media Engine: repair foundation substantially complete; revisit only when later work exposes a defect.
- Package 2 - Gallery & Media Viewer: core repair, viewer work, markers review, and Gallery performance work complete for the current baseline.
- Package 3 - Library Organization & Management: repair baseline complete.
- Cross-cutting Activity Center / Bulk Actions infrastructure: implemented and refined.
- Package 3B - Organization enhancements: complete for the current scope, including Smart Collections, Advanced Tags, Bulk Metadata Editor, and backward-compatible Typed Custom Fields.
- Package 4 - Characters: relationship repair and the first Character development pass are complete; later enhancement items remain intentionally deferred as recorded in `package-roadmap.md`.
- Package 5 - Tasks & Automation: repair baseline complete for the current scope.
- Package 6 - Creative Tools & Import: repair baseline complete for the current scope.
- Package 7 - Home & Visual Experience: repair baseline complete for the current scope.
- Package 8 - Desktop & Special Systems: repair baseline complete for the current runtime scope; standalone distributable packaging remains a separate release task.
- Active Android / Sync track: first local-first client and Windows sync foundation are implemented; stabilization is the current continuation point before generalized replication work.

## Latest completed work - Activity Center and Bulk Actions

The bottom status bar is now the main Activity Center where the application communicates with the user.

### Activity Center

- Four drawers exist: Summary, Notifications, Operations, and Information.
- Clicking the normal bar context opens/toggles Summary.
- Information has its own button.
- Operations has its own persistent control and remains visible while notifications appear.
- Notifications use the rightmost `N` control.
- Notification history keeps the newest 50 items, newest first.
- Notifications are displayed as a vertical feed rather than side-by-side cards.
- Transient notices appear inside the bottom bar and auto-hide; hover pauses the remaining display time and resumes it afterwards.
- Error/critical/action-required notices can remain sticky while ordinary warning/success/info notices are transient.
- Technical logs live under Information/System rather than acting as the primary UX.

### Confirmation system

- Native Windows/browser confirmation is no longer used for the new bulk-delete flow.
- Reusable `confirmActivity(...)` infrastructure lives in `frontend/src/lib/activityCenter.js`.
- Confirmation renders inside the bottom bar with contextual copy and Confirm/Cancel actions.
- Bulk delete uses this confirmation.
- Clear-task-queue and stop-current-operation confirmations use the same system.

### Bulk actions

- Bulk delete shows one confirmation for the whole selection.
- It queues one logical backend task for the selection rather than invoking one single-delete flow per child.
- Child items report progress and partial failures inside that operation.
- Selection clears only after the bulk operation is successfully queued.
- Bulk favorite/hidden/move/rename flows have started using Activity Center feedback instead of scattered success alerts where touched.

### Gallery edit/select mode

- The old visually separate purple selection bar was replaced with styling that belongs to the Activity Center visual system.
- Selection state, item count, total size, action buttons, and bulk-rename popover use the shared `--ui-*` surface/radius/semantic/motion language.
- Normal Gallery context inside the bar also uses the same visual language.

### Visual system

- Reusable `--ui-*` tokens define surfaces, text hierarchy, semantic states, radii, shadows, and motion.
- Existing app themes remain underneath this layer.
- `visual-system.md` is the current visual-system baseline.
- New UI should reuse the system rather than introduce unrelated hardcoded component styling without a product reason.

## Verification already completed

After the Activity Center foundation pass:

- Focused backend library-organization tests: 13/13 passed.
- Frontend `npm run lint`: passed.
- Frontend `npm run build`: passed.
- `git diff --check`: clean before the implementation commit.

After the latest Activity Center interaction/visual refinement:

- Frontend `npm run lint`: passed.
- Frontend `npm run build`: passed.
- `git diff --check`: clean before commit `3e18196`.

## Current continuation checkpoint

Package 3B is now closed for its agreed scope. Smart Collections and Advanced Tags were already implemented and verified; the remaining pass added one transactional `/api/media/bulk/metadata` flow for selected media plus typed Custom Field envelopes (`text`, `number`, `boolean`, `date`, and `url`) that preserve legacy primitive values. The Gallery exposes this through the existing Activity Center/select-mode visual language and the multi-selection context menu. Focused organization tests pass 19/19, frontend lint passes with only the pre-existing `PluginsManager.jsx` hook warning, and the production build passes with 493 transformed modules.

Package 4's known Character-to-taxonomy coupling was subsequently repaired and the first Character development pass is already complete. Package 5 - Tasks & Automation has completed its repair baseline, including the final scope-aware rule and installed-Mod-path audit described above. Package 6 - Creative Tools & Import has now completed its repair baseline as well. The pass made Perchance use the LAN-aware frontend API base, normalized Perchance/Video Eater tags into the current `tags` + `media_tags` taxonomy, records imported media size/dimensions/resolution/date metadata immediately, repaired Video Eater missing-output and same-path redownload handling, fixed completed/history matching in the Video Eater UI, hardened Creative Suite API response handling, and repaired Browser Extension bulk sync so failed uploads are not falsely marked as processed and partial failures remain selected for retry. Extension requests now consistently use the background API constant, and popup image imports reject failed source responses. Verification includes 4 isolated Creative backend tests against a temporary database/filesystem, extension syntax checks, frontend lint with 0 errors and only the pre-existing `PluginsManager.jsx` warning, a successful 500-module production build, fresh-backend read-only endpoint checks, and live Video Eater/Perchance UI smoke tests. A real Chrome capture was intentionally not performed because it would create user-library data.

Package 7 - Home & Visual Experience has now completed its repair baseline. Home sections exclude Hidden/unavailable assets, empty/incomplete rules stay empty instead of exposing the whole library, and rule-only sections get stable fallback titles/status copy. Home configuration loading validates response shape and rapid settings writes are serialized so stale requests cannot overwrite newer edits. Album Slideshow now consumes actual My Space Album membership while preserving legacy folder-path slideshow configs; generic file serving now reports real MIME types, fixing GIF background fallback outside the catalog. Theme persistence, Motion & Brand, Custom CSS, and Home settings were revalidated in the running UI. Verification passed backend Python compilation, frontend lint with 0 errors plus the known `PluginsManager.jsx` warning, a successful 500-module production build, an isolated backend smoke on port 8001 with `image/gif` verified against an existing GIF, and live read-only Home/Settings smoke checks. The user's current server on port 8000 was left running because direct process replacement was blocked by the execution environment; the code itself was verified through the isolated fresh process.

Package 8 - Desktop & Special Systems has completed its repair baseline for the current runtime scope. Mod Manager now uses `API_BASE`, has an explicit game-config API, supports both Electron local-path installs and browser/LAN upload installs, validates before queueing, runs installs through the shared task engine without blocking the event loop, surfaces failures, cleans uploaded temporary archives, and preserves the installed-path automation behavior. Mod rules/config resolution is no longer CWD-dependent. Electron now reuses a verified existing My Space backend or starts its own, waits for backend readiness before opening the window, and only owns the process it launched. `start.bat` / `start-server.bat` route through a non-destructive launcher that reuses My Space services and refuses foreign port conflicts instead of force-killing listeners. The runtime port contract is frontend `18473` and backend/sync API `18472`; Vite remains LAN-visible and strict on its configured port. The old root `Downloader.py` has no active code references and remains legacy reference material.

Verification for Package 8 includes Python compilation, 4 focused Desktop/Mods tests plus the existing 9 Tasks/Automation tests, frontend lint with 0 errors and only the known `PluginsManager.jsx` warning, a successful 500-module build, Electron syntax checking, launcher/runtime smoke, a fresh isolated backend smoke on port 8001, module-relative Mod rule loading from a different working directory, live backend restart onto the current code, and a live Mod Manager UI smoke. A self-contained installer/bundled-Python distribution pipeline is not present yet and is intentionally recorded as a separate release-packaging deliverable rather than being represented as completed.

### Android / Sync implementation checkpoint — 2026-09-22

The repository has moved materially beyond the earlier architecture-only mobile note. Commits through 423d0ab established an Expo/React Native Android client, local media Gallery/Viewer, Windows sync, USB/Wi-Fi transport groundwork, paginated library bootstrap, per-peer push receipts, and live transport status. The current dirty tree extends that foundation with LAN API protection and real desktop-side application of Android-originated metadata changes.

Current desktop apply supports media_asset shadow state, media_replica, tag, album, character, media_tag, media_album, and character_media. Existing desktop mutation paths participate through sync-boundary reconciliation, so direct CRUD, bulk changes, imports, and helper-driven taxonomy changes are observed without adding fragile publish hooks to every endpoint.

The 2026-09-22 stabilization pass adds strict duplicate-envelope validation for changeId, explicit cross-entity sync-ID collision rejection, mixed-outcome isolation tests, pagination coverage across rejected/conflict rows, and Android blocked-outcome persistence. A conflict/rejection no longer aborts the whole sync cycle or gets resent forever: it becomes visible blocked state while pull/bootstrap can continue. Android also drains more than one 500-change batch in one sync run. Browser pairing now keeps its bearer token only in HttpOnly cookies rather than also exposing it in JSON; Android/native peers still receive the token body because they store it in SecureStore and authenticate with headers. The Chrome extension now has a stable manifest identity and the backend/CORS allowlist trusts only that extension ID by default rather than any syntactically valid Chrome-extension origin.

Verification after this pass includes 26 focused Sync/LAN tests passing, a broader 74-test backend regression passing after the final extension-origin tightening, Android TypeScript typecheck passing, Android Expo export bundling successfully, frontend lint passing with 0 errors and the known `PluginsManager.jsx` warning, and a 511-module production build passing. `adb devices` reported no attached Android device during the final live check, so the last validation layer is automated/build-level rather than a fresh physical-tablet smoke.

Android now includes a basic local-first Data screen with create/rename producers for Tags, Albums, and Characters. The remaining boundaries are full-field/delete/relationship editing, a user-facing resolution/rebase workflow for blocked conflicts, and generalized File Transfer / Replication as the next large sync phase after this stabilization checkpoint.

## Long-term direction that remains active

The tablet/mobile plan remains a cross-cutting architectural constraint and is now also an active implementation track:

- Tablet is a real local-first client, not merely a remote viewer.
- Logical `MediaAsset` is separate from physical device replicas/locations.
- Metadata sync, media availability, and physical file transfer are separate concerns.
- Current device prefers its local replica when available.
- Heavy jobs may run locally or route to a capable PC worker.
- Capture features should be platform-independent services with platform-specific adapters.

See `mobile-sync-architecture.md` for the preserved design.

## Collaboration-only chat rule

This is not a product/UI requirement: in user-facing chat, any sentence mixing Arabic and English should begin with an Arabic word or character so RTL renders correctly. A fully English sentence may remain fully English.
