# My Space — Handoff 2026-09-23

Status: active implementation on the Android/mobile parity + sync track.

This handoff captures the **live working-tree state on 2026-09-23**, including work that is not committed and several runtime files that are still untracked. Read this before continuing mobile/tablet work. For older package history and product architecture, also read `current-state-handoff.md`, `package-roadmap.md`, `visual-system.md`, `home-canvas-architecture.md`, and `mobile-sync-architecture.md`.

## 1. User's current product target

The immediate goal is one responsive native Android app that keeps the desktop My Space identity and behavior while adapting layout for tablet/phone and portrait/landscape.

The latest explicit requirements are:

1. Move the desktop Gallery feature set to Android, including filtering and the display controls already available on desktop: **List / Grid / Masonry**, columns, padding, gap, scale/zoom, and the related Gallery display settings.
2. Characters, Albums, Tags, and Studios must be real separate sections backed by their own data. The user previously observed Characters content appearing in Albums/Tags and reported Studios as missing.
3. Sync must live inside **Settings**, not as a standalone top-level page.
4. Animation/display/style settings should match desktop as closely as React Native allows while remaining responsive on tablet/mobile.
5. There must be an explicit mode for **desktop-synced appearance/style/theme** versus **tablet-local appearance**.
6. Home needs the same model: either follow the desktop Home configuration or keep an independent tablet-local Home configuration.
7. Turning desktop sync on means the relevant desktop configuration is used. Turning it off must restore the tablet-local configuration exactly as the user left it.
8. The visual goal is desktop parity in identity/feel, with responsive rearrangement for touch and screen size rather than a separate unrelated mobile design.

## 2. Git/worktree baseline — critical

- Branch: `codex/android-react-native`
- HEAD: `423d0ab` — `feat(sync): paginated library, per-peer push receipts, live USB status and transport switching`
- Previous mobile/sync commits:
  - `316cb8a` — custom-port USB/Wi-Fi groundwork
  - `c0c7b2e` — desktop media sync to Android
  - `7286222` — Android local media Gallery
  - `43c74e8` — React Native sync foundation
- Desktop repair baseline lives behind this branch; `main` is currently at `8d165ae`.

The working tree is **heavily dirty** across backend, frontend, extension, Electron, docs, and mobile. Do not run `git reset --hard`, `git clean`, broad restore commands, mass formatting, or anything that replaces unrelated working-tree changes.

### Critical untracked runtime files

These are not disposable artifacts. The current mobile app imports and depends on them:

- `mobile/src/components/HomeScreen.tsx`
- `mobile/src/components/MetadataScreen.tsx`
- `mobile/src/components/SettingsScreen.tsx`
- `mobile/src/services/devicePreferencesService.ts`
- `mobile/src/services/metadataService.ts`
- `mobile/src/ui/icons.tsx`
- `mobile/src/ui/theme.ts`
- `mobile/src/ui/runtimeTheme.ts`
- `mobile/src/ui/RuntimeThemeProvider.tsx`
- `mobile/assets/app-icons/`

There are also many screenshots, XML dumps, temporary benchmark/perf folders, backups, and other pre-existing untracked files. Do not clean them automatically.

## 3. Mobile app — current implementation

### App shell and navigation

`mobile/App.tsx` currently exposes these top-level surfaces:

- Home
- Gallery
- Characters
- Tags
- Albums
- Studios
- Settings

Sync is no longer a top-level navigation page. `SettingsScreen.tsx` embeds `SyncScreen` under **Desktop Sync**, which matches the latest user requirement.

Startup now:

1. initializes the local SQLite database;
2. ensures durable local device identity;
3. loads sync overview;
4. resolves local-vs-desktop presentation/Home preferences;
5. opens Home unless `showWelcomeScreen` is disabled.

The shell has desktop-style navigation, brand motion, page transitions, a bottom activity/status bar, and responsive width handling.

### Runtime appearance/theme architecture

Current files:

- `mobile/src/ui/theme.ts`
- `mobile/src/ui/runtimeTheme.ts`
- `mobile/src/ui/RuntimeThemeProvider.tsx`
- `mobile/src/services/devicePreferencesService.ts`

Implemented theme IDs:

- `dark_default`
- `white_default`
- `apple_glass`

The runtime resolver also understands desktop-style rounded UI and card presentation settings, including global radius and section/card overrides.

`devicePreferencesService.ts` keeps **separate local state and cached desktop state**:

- presentation mode: local vs desktop
- Home mode: local vs desktop
- local presentation snapshot
- cached desktop presentation snapshot
- local Home config
- cached desktop Home config

Desktop values are read from:

- `/api/settings/presentation_config`
- `/api/settings/home_config`

This is the correct architectural basis for the user's desired behavior: switching desktop sync off does not destroy the tablet-local copy.

### Gallery

`mobile/src/components/GalleryScreen.tsx` is already a substantial native Gallery implementation.

Current capabilities include:

- local Android/SAF library data;
- remote desktop media in the same logical library;
- real local image/video dimensions;
- FlashList-backed rendering;
- `masonry`, `grid`, and `list` modes;
- responsive columns;
- columns, gap, zoom/scale, padding controls;
- search;
- media-type filter: all/images/videos/GIF;
- source, extension, album, studio filters;
- tag and character facet filters;
- sort direction and sort fields;
- grouping by type/album/folder/tags/date;
- privacy blur;
- media-name display;
- card presentation/rounded radius integration;
- remote thumbnail support;
- viewer opening against the currently visible sequence.

The desktop reference remains `frontend/src/components/MediaGrid.jsx` plus `frontend/src/context/SettingsContext.jsx`. Desktop still has the richest final behavior and should remain the parity source when a mobile behavior is ambiguous.

### Media Viewer

`mobile/src/components/MediaViewer.tsx` supports local and remote media, sequence navigation, remote streaming/download flows, and internal/SAF file download.

It is **not yet fully driven by the runtime appearance settings**. In particular, viewer zoom/open-surface settings exist in the mobile settings snapshot but the viewer still has hardcoded behavior in places.

### Metadata sections: Characters / Tags / Albums / Studios

`mobile/App.tsx` now routes each section to `MetadataScreen` with a locked entity kind, and `metadataService.ts` queries the corresponding local table. This addresses the earlier routing problem where multiple pages appeared to show Character content at the shell/data-selection level.

Current metadata UI supports:

- entity-specific list retrieval;
- search;
- grid/list view;
- create;
- rename;
- queued local-first sync after create/rename.

Studios now exist in the mobile route/service and in current desktop sync apply/reconciliation code.

However, these sections are still far from desktop feature parity. The current cards still contain simplified placeholders such as `0 media`, `No description yet`, and an inert `View media` affordance. Full detail editing, deletes, relationships, entity artwork, richer fields, and real media counts/scopes are not complete.

### Home

`mobile/src/components/HomeScreen.tsx` supports both local and desktop-synced Home configuration.

Current behavior includes:

- desktop/local mode switch;
- cached desktop Home when the peer is temporarily unavailable;
- preservation of the tablet-local Home copy;
- Canvas document parsing;
- responsive scene geometry for tablet/mobile layouts when present;
- rendering of several canvas item/media-widget forms;
- desktop thumbnail lookup for referenced media;
- toolbar/status/background visibility;
- local title/subtitle/background type controls;
- basic local page toggles.

The current local Home editor is still much smaller than the desktop Home editor. Entity-list widgets and some shortcut/interactive behavior are still presentation-only or incomplete.

### Settings

`mobile/src/components/SettingsScreen.tsx` now contains native sections for appearance, Gallery, Home, and Desktop Sync and exposes the desktop-vs-tablet source model.

Implemented settings include theme choice, animation flags/modes, brand text/motion controls, rounded UI, card presentation overrides, Gallery-related presentation values, Home desktop sync, and welcome-screen behavior.

The following Settings sections are still explicit placeholders in current code:

- Character Details
- Sources & Metadata
- Plugins
- Custom CSS
- Data Integrity

## 4. Desktop/backend state relevant to mobile

### Settings snapshots used by mobile

`frontend/src/context/SettingsContext.jsx` publishes a desktop presentation snapshot to:

`PUT /api/settings/presentation_config`

The snapshot contains:

- `globalSettings`
- `gallerySettings`
- `sectionViewSettings`

Desktop Home uses `home_config` through the existing Settings/Home paths.

Mobile reads these through authenticated requests in `mobile/src/services/syncService.ts` and caches them locally through `devicePreferencesService.ts`.

### LAN API protection

Current dirty backend/frontend work includes LAN authentication rather than leaving the whole API open to any LAN browser.

Relevant files:

- `backend/app.py`
- `backend/sync_api.py`
- `frontend/src/components/LanAccessGate.jsx`
- `frontend/src/config.js`
- `frontend/src/main.jsx`
- `frontend/vite.config.js`
- `extension/manifest.json`
- `extension/background.js`
- `extension/popup.js`

Current model:

- loopback/local desktop access remains direct;
- LAN browser clients pair once and receive HttpOnly auth cookies;
- Android/native peers keep explicit peer ID/token headers and store their token in SecureStore;
- pairing responses do not expose browser bearer tokens to JavaScript when cookie auth is used;
- Chrome-extension trust is narrowed to the stable My Space extension identity;
- current stable extension ID: `pjpkadokglgchdjhhonpdmdpfdilocgi`.

Public/bootstrap paths in the current middleware include `/`, `/api/status`, `/api/lan-access/status`, and the `/api/sync/*` namespace; sync endpoints apply their own peer/local authorization rules.

Transport is still HTTP. Authentication is implemented; TLS is a later security boundary if protection from passive LAN sniffing becomes required.

### Sync model

The Windows/Android sync layer now includes:

- durable paired peers;
- USB/Wi-Fi transport records and switching;
- paginated desktop library bootstrap;
- authenticated thumbnails/files;
- remote asset availability;
- revisioned push/pull change envelopes;
- idempotency checks;
- per-peer delivery receipts;
- conflict/rejection persistence as blocked state;
- continued pull/bootstrap after blocked outgoing rows;
- multi-batch outgoing drain;
- desktop snapshot reconciliation for existing desktop CRUD/import/bulk mutation paths.

Desktop apply/reconciliation currently covers more than the older 2026-09-22 docs state. In addition to media/tag/album/character/relationships, **Studio is implemented in the current code** with validation and relationship/reference handling. Do not assume the older handoff's entity list is exhaustive.

## 5. Known parity/integration gaps

These are the most important unfinished items in the current tree:

1. **Theme propagation is incomplete.** `SyncScreen` and `MediaViewer` still use static dark tokens in substantial areas, and some other screens mix runtime and static theme values. `white_default` and `apple_glass` therefore cannot yet be considered full-app parity.
2. **Several presentation settings are persisted but not consumed everywhere.** `sectionViewSettings` is currently unused on mobile. Gallery fields such as `mediaBorderRadius`, `showBottomBar`, `topBarWidth`, `topBarHeight`, and `bottomBarHeight` are not all applied by the native UI. `hoverAutoplay` has no desktop-equivalent hover semantics on touch and currently does not produce a complete parity behavior.
3. **Viewer settings are only partly wired.** `viewerZoomMode` and `openSurfaceAnimation` exist in settings/presentation state but do not fully control `MediaViewer` yet.
4. **Metadata pages are structurally separate now but still simplified.** Real entity-specific details, counts, media navigation, editing, relationships, deletion, artwork, and desktop-style behavior remain.
5. **Studios exists but still needs product/UI parity verification** on a physical device.
6. **Home sync architecture is implemented, but Home feature parity is incomplete.** The native editor does not yet expose the desktop Home editing surface/options comprehensively.
7. **Settings parity is incomplete.** Five sections are explicit placeholders.
8. **Conflict resolution UI is missing.** Blocked sync outcomes are persisted correctly, but there is no user-facing keep-local/keep-remote/rebase workflow yet.
9. **Metadata CRUD is incomplete.** Current mobile producers cover basic create/rename for scalar entity types; full-field edit/delete/relationship flows are still future work.
10. **Library query cap mismatch:** current mobile Gallery retrieval defaults to a smaller result cap than the scan/index capacity. Review `listGalleryMedia()` before treating very large local libraries as complete.
11. **Fresh physical-device verification is still required** after the latest UI/theme/Home/metadata changes. Prior PNG/XML captures in the repo are evidence from earlier passes, not a substitute for a new final smoke.

## 6. Validation completed against this exact working tree

Run on 2026-09-23 without modifying the source:

- Mobile TypeScript: `npm run typecheck` — **PASS**
- Frontend lint: `npm run lint` — **PASS**
- Focused backend Sync/LAN tests:
  - `python -m pytest backend/test_sync_foundation.py backend/test_lan_security.py -q`
  - **26 passed**
  - only FastAPI `on_event` deprecation warnings
- Frontend production build: `npm run build` — **PASS**, 512 modules transformed
- Android Expo export: `npm run export:android` — **PASS**, 828 modules bundled, output written to `mobile/dist`

No new physical-tablet smoke was performed as part of writing this handoff.

## 7. Runtime/development contract

Desktop development runtime:

- root startup: `npm start`
- frontend: `http://localhost:18473`
- backend + sync API: `http://localhost:18472`
- default desktop DB: `backend/media.db`
- isolated DB override: `MY_SPACE_DB_PATH`

Mobile:

```text
cd mobile
npm install
npm run typecheck
npm start
# or
npm run android
```

Export check:

```text
cd mobile
npm run export:android
```

Expo version rule from `mobile/AGENTS.md`: before writing Expo-specific code, use the exact Expo 57 documentation (`https://docs.expo.dev/versions/v57.0.0/`).

## 8. Recommended continuation order

Continue from the current tree; do not restart the mobile implementation from an older commit.

1. **Protect the current runtime files first.** At minimum, explicitly account for the critical untracked mobile files before any cleanup/worktree operation. Do not discard them. Only commit/stage if the user asks for a commit.
2. **Finish full runtime-theme integration.** Move Sync, Viewer, and remaining static surfaces onto `RuntimeThemeProvider` values. Verify dark, white, and Apple Glass modes end-to-end.
3. **Wire persisted desktop presentation settings to real native behavior.** Prioritize the Gallery/top shell/activity bar values the user can see immediately, then section-level view settings.
4. **Finish metadata section parity.** Keep Characters/Tags/Albums/Studios distinct, add real counts/detail/media scope/actions, and implement Studio behavior rather than treating it as only another generic card.
5. **Finish Home parity.** Keep the current desktop/local mode semantics, then expose the desktop Home features that matter on touch while preserving separate responsive geometry.
6. **Replace Settings placeholders** with the subset of desktop functionality appropriate to Android, keeping Desktop Sync inside Settings.
7. **Wire Viewer animation/zoom preferences** and touch-adapt desktop-only interactions where hover has no native meaning.
8. **Run a fresh physical-device regression** on the target tablet in portrait and landscape, then a phone-width pass. Verify navigation, light/Apple Glass themes, Gallery modes/filters, each metadata section, Studios, Home local/desktop switching, Sync inside Settings, viewer behavior, and persistence across relaunch.
9. After the parity pass is stable, return to the larger sync roadmap: richer metadata CRUD/conflict resolution and generalized File Transfer / Replication.

## 9. Files to inspect first in a new agent session

Mobile shell/parity:

- `mobile/App.tsx`
- `mobile/src/components/GalleryScreen.tsx`
- `mobile/src/components/MediaViewer.tsx`
- `mobile/src/components/HomeScreen.tsx`
- `mobile/src/components/MetadataScreen.tsx`
- `mobile/src/components/SettingsScreen.tsx`
- `mobile/src/components/SyncScreen.tsx`
- `mobile/src/services/devicePreferencesService.ts`
- `mobile/src/services/metadataService.ts`
- `mobile/src/services/mediaLibraryService.ts`
- `mobile/src/services/syncService.ts`
- `mobile/src/storage/database.ts`
- `mobile/src/ui/runtimeTheme.ts`
- `mobile/src/ui/RuntimeThemeProvider.tsx`
- `mobile/src/ui/theme.ts`

Desktop parity sources:

- `frontend/src/components/MediaGrid.jsx`
- `frontend/src/context/SettingsContext.jsx`
- `frontend/src/components/SettingsDashboard.jsx`
- `frontend/src/components/HomeDashboard.jsx`
- `frontend/src/components/homeCanvas/`
- `frontend/src/App.jsx`
- `frontend/src/index.css`

Backend/sync/security:

- `backend/app.py`
- `backend/sync_api.py`
- `backend/database.py`
- `backend/test_sync_foundation.py`
- `backend/test_lan_security.py`

## 10. Collaboration note

For user-facing chat, the user prefers Egyptian Arabic. For any sentence mixing Arabic and English, begin the sentence with Arabic text/word so RTL rendering stays correct. Fully English technical text is fine when it is intentionally all English.

This handoff supersedes the **mobile/parity continuation state** in the 2026-09-22 handoff where the live code has moved forward, especially for Studios, native Settings/Home work, runtime theme work, and the current dirty-tree risk. Older package history remains valid unless contradicted by the live code.
