# My Space Gallery Performance Research

**Date:** 2026-09-09
**Primary reference:** `_EX/stash-latest_develop`
**Primary target:** `frontend/src/components/MediaGrid.jsx` and the media delivery pipeline
**Goal:** make Gallery browsing and interaction feel like a stable 60 Hz UI, including mixed image/video libraries, while preserving My Space's visual identity and features.

---

## 1. Executive finding

My Space does **not** have a simple “missing virtualization” problem. The current code already uses `react-virtuoso`, `VirtuosoGrid`, and a custom `MasonryVirtualizer`, and the card itself is wrapped in `React.memo`. The largest remaining gains are in the **media pipeline, cache semantics, cold-path work, paint cost, and data architecture** around that virtualized UI.

The Stash implementation is smooth because it combines several small decisions that reinforce each other:

1. The normal list is bounded by server-side pagination, with a default of **40 items per page**.
2. Images and videos are represented by generated, display-sized derivatives instead of original files during browsing.
3. Scene cards use a screenshot first and a generated **640 px preview** for motion.
4. Preview video elements use `preload="none"`.
5. Preview video playback is controlled by `IntersectionObserver`; off-screen previews are paused.
6. Hover scrubbing is throttled to **50 ms**, and scene sprite metadata is not fetched until the first hover.
7. Scene scrub previews use a VTT + sprite sheet rather than decoding/seeking the original video for every pointer movement.
8. Static media URLs carry a content/version token and are served with **one-year immutable caching**.
9. Thumbnail/preview/sprite generation is a first-class background pipeline that can run during scan/generation jobs.
10. The browser is kept away from expensive work on the scroll path.

My Space has already adopted parts of this model: WebP thumbnails, generated WebM hover previews, virtualization, `loading="lazy"`, `decoding="async"`, memoized cards, and an in-app FPS meter. The main issue is that these pieces do not yet form a strict performance contract. In particular, the gallery can still fall back to original video, can generate thumbnails synchronously on request, revalidates cached derivatives on every request, and loads the whole media catalog into the client at once.

The recommended strategy is therefore **not a rewrite**. Preserve the current Gallery UI and progressively tighten the pipeline around it.

---

## 2. Evidence and inspection scope

This research inspected the current My Space frontend/backend and the Stash source snapshot under `_EX/stash-latest_develop`, with emphasis on:

- Gallery and wall layouts.
- DOM/windowing strategy.
- image thumbnail delivery.
- video hover preview delivery.
- scrubber/sprite behavior.
- lazy loading and visibility control.
- browser cache headers and cache-busting.
- server-side pagination/data size.
- CSS/paint/compositing cost.
- existing My Space frame measurements.

### Stash source areas inspected

- `ui/v2.5/src/components/Images/ImageList.tsx`
- `ui/v2.5/src/components/Images/ImageWallItem.tsx`
- `ui/v2.5/src/components/Images/ImageCardGrid.tsx`
- `ui/v2.5/src/components/Scenes/SceneCard.tsx`
- `ui/v2.5/src/components/Scenes/PreviewScrubber.tsx`
- `ui/v2.5/src/components/Galleries/GalleryPreviewScrubber.tsx`
- `ui/v2.5/src/components/Shared/HoverScrubber.tsx`
- `ui/v2.5/src/components/Shared/GridCard/GridCard.tsx`
- `ui/v2.5/src/components/List/PagedList.tsx`
- `ui/v2.5/src/models/list-filter/filter.ts`
- `ui/v2.5/src/hooks/sprite.ts`
- `ui/v2.5/src/hooks/throttle.ts`
- `internal/api/routes_image.go`
- `internal/api/routes_scene.go`
- `internal/api/urlbuilders/image.go`
- `internal/api/urlbuilders/scene.go`
- `pkg/utils/http.go`
- `pkg/image/thumbnail.go`
- `pkg/scene/generate/preview.go`
- `pkg/scene/generate/sprite.go`
- `internal/manager/config/config.go`

### My Space source areas inspected

- `frontend/src/components/MediaGrid.jsx`
- `frontend/src/components/MasonryVirtualizer.jsx`
- `frontend/src/components/DataGridView.jsx`
- `frontend/src/components/GalleryPerformanceMeter.jsx`
- `frontend/src/context/SettingsContext.jsx`
- `frontend/src/App.jsx`
- `frontend/src/index.css`
- `backend/app.py`
- `backend/scanner.py`
- `backend/data/logs/gallery-performance.jsonl`
- `backend/media.db`
- generated thumbnail/preview cache directories.

---

## 3. What the existing measurements say

My Space already has a useful diagnostic layer. `GalleryPerformanceMeter.jsx` measures `requestAnimationFrame` cadence, rolling FPS, average frame time, p95 frame time, worst frame, jank percentages, mounted media-card count, and whether the user was recently scrolling. The records are stored in:

`backend/data/logs/gallery-performance.jsonl`

The current log contains **16 recorded sessions**. The active media database inspected on 2026-09-09 contains:

- **43 total media assets**.
- **27 images**.
- **16 videos**.
- **0 assets with missing width/height metadata**.

### Selected measured sessions

The following values are medians of recorded `scrolling=true` samples, not single screenshots:

| Session | Items | Animations | Median scrolling FPS | Median p95 frame | Median >33 ms jank | Median DOM cards |
|---|---:|:---:|---:|---:|---:|---:|
| `all-grid` | 43 | off | **25.97** | **125.1 ms** | **33.89%** | 35 |
| `all-masonry` | 43 | off | **42.84** | **50.1 ms** | **14.72%** | 43 |
| `all-list` | 43 | off | **55.06** | **33.3 ms** | **4.44%** | 13 |
| `images-grid` | 30 | off | **39.20** | **50.0 ms** | **24.0%** | 30 |
| `images-masonry` | 30 | off | **39.32** | **50.2 ms** | **22.78%** | 30 |
| `videos-list` | 13 | off | **59.29** | **16.8 ms** | **0.56%** | 12.5 |
| later `all-masonry` | 34 | on | **46.11** | **33.5 ms** | **11.11%** | 34 |
| later `all-grid` | 34 | on | **51.64** | **33.4 ms** | **6.11%** | 34 |
| later `images-masonry` | 30 | on | **54.78** | **33.3 ms** | **4.44%** | 20 |

### Interpretation

The most important signal is **variance**. The same UI can settle near 60 FPS, then exhibit 50–166 ms frame spikes. This means the target is not merely to make the average faster. The project needs to eliminate work that occasionally enters the critical scroll/paint path.

The `all-grid` session is especially important. A 35-card DOM should be manageable on this hardware, yet the recorded median was only ~26 FPS and p95 was ~125 ms. That points away from raw DOM count alone and toward expensive image/video decode, card paint/compositing, measurement churn, or synchronous work occurring while the grid is moving.

Conversely, the list view kept only ~13 media cards mounted and reached ~55–59 FPS. This validates the overall idea of aggressively bounding active media work.

### Measurement caveat

The existing meter keeps a rolling window of up to 180 frame times. A single long stall remains represented in several subsequent samples. That is useful for detecting visible disruption, but it means session-level p95 should be interpreted as “recent user experience” rather than a profiler attribution. The next benchmark pass should add long-task attribution and cold/warm-cache labels.

---

## 4. Stash: how the gallery stays cheap

## 4.1 Bounded data and bounded DOM

Stash's `ListFilterModel` defaults to:

```ts
itemsPerPage: 40
```

The image list, card grid, and wall operate on the **current page**, not the entire library. `PagedList.tsx` derives the number of pages from `totalCount / itemsPerPage` and renders page controls.

This is a major architectural difference from My Space. Stash can still have a large database, but the browser is normally reasoning about tens of list entities at a time.

Stash does not rely on a general-purpose React virtualization package for the ordinary image wall. The bounded page size is itself a performance control.

### Implication for My Space

Virtualization is still appropriate for My Space because its product UX favors continuous browsing. However, virtualization should be paired with **paged/cursor data acquisition**. A virtualizer should limit mounted DOM; the API should independently limit client memory, JSON parsing, sorting/filtering work, and DB response size.

---

## 4.2 The Image Wall uses known dimensions

`Images/ImageList.tsx` builds a photo structure with:

- preview or thumbnail URL.
- width.
- height.
- stable ID/key.

It passes those dimensions into `react-photo-gallery`, which computes justified rows/columns without waiting for every image to decode before knowing layout geometry.

The wall also caps unusually tall rows with a maximum-height factor. This reduces dramatic layout changes when there are only a few images in a row.

### Why this matters

Known geometry prevents layout shift and repeated measurement. My Space's custom masonry already reads `width` and `height` from the database, which is the correct direction. The current database check showed all 43 media assets have dimensions, so this foundation is healthy.

---

## 4.3 Scene card = screenshot + lightweight generated preview

The Stash scene card is a particularly useful reference.

`ScenePreview` is wrapped in `React.memo`. It renders:

- a lazy-loaded screenshot image.
- a generated preview video.
- an optional VTT/sprite scrubber.

The preview `<video>` uses:

```html
preload="none"
loop
playsInline
```

Playback is controlled with `IntersectionObserver`:

- visible -> `play()`
- not visible -> `pause()`

The browser therefore does not keep decoding every mounted video preview just because a card exists in the DOM.

### My Space comparison

My Space is conservative in another way: a video is only inserted after a 1.5 second hover. That delay is good. The danger is the fallback behavior: if the generated WebM preview fails, the Gallery switches to the original full video source. That can turn one innocent hover into a large disk/network read and a much heavier decoder path.

For a 60 FPS gallery, **the card should never need the original video**. Original video belongs to the viewer/player surface.

---

## 4.4 Stash preview files are intentionally small

Stash's scene preview generation defaults include:

- output width: **640 px**.
- default segment count: **12**.
- default segment duration: **0.75 s**.
- representative segments are distributed across the source duration.
- CRF-based compressed preview output.
- optional audio.

This is a browsing asset, not a playback asset.

My Space already follows the same concept with its own generated WebM preview:

- default `5` clips.
- default `2.0 s` per clip.
- width `480 px`.
- VP9.
- `400k` video bitrate.
- no audio.

The concept is sound. The missing part is **coverage and enforcement**.

At inspection time, the database contained **16 videos**, while `backend/data/previews` contained only **4 `.webm` previews**. That is only 25% preview-file coverage by simple file count. For the remaining videos, Gallery hover can hit the full-video fallback path.

---

## 4.5 Stash scrubbing avoids video seeking

The Stash `PreviewScrubber` is one of the strongest reusable ideas.

It does not seek the original movie as the pointer moves. Instead:

1. a sprite sheet is generated ahead of time.
2. VTT cues describe each sprite's source rectangle (`xywh`).
3. VTT metadata is not fetched until the user first hovers the scrubber.
4. pointer-driven index updates are throttled to **50 ms**.
5. the active preview frame is shown by changing CSS background position/size.

The default sprite metadata assumes an 81-frame (9x9) arrangement when needed. The default sprite screenshot size configured in the backend is **160 px**.

### Why this is efficient

A single sprite image can represent many seek positions. Pointer movement changes a CSS crop rather than forcing a video decoder to seek, flush, decode, and repaint arbitrary timestamps.

### Recommendation

If My Space later adds hover scrubbing, copy the **architecture**, not Stash's exact implementation: pre-generated sprite/WebP/AVIF atlas + metadata + pointer throttle + first-hover lazy fetch.

---

## 4.6 Cache semantics are a major Stash advantage

Stash's `pkg/utils/http.go` switches static media responses based on the URL:

- without version token: `Cache-Control: no-cache`
- with `?t=...`: `Cache-Control: private, max-age=31536000, immutable`

Image URLs are generated with a cache buster. The builder prefers the primary file checksum; it only falls back to an updated timestamp when necessary. This has an important effect:

**Changing rating/tags does not invalidate the image bytes when the source file did not change.**

The browser can therefore reuse the derivative essentially forever for that content version.

### My Space comparison

My Space serves both thumbnails and previews with:

```http
Cache-Control: no-cache
```

Even when the generated file is stable and fresh, the browser is told to revalidate it. On localhost/LAN this is less expensive than internet traffic, but repeated requests still create HTTP work, filesystem metadata work, server work, and opportunities for bursts during fast scrolling.

This should be changed only together with a versioned URL contract. Once a URL uniquely represents derivative content, a long immutable cache is safe.

---

## 4.7 Stash can generate derivatives outside the scroll path

Stash supports generation flags for:

- video previews.
- image previews.
- sprites.
- thumbnails.
- clip previews.

Its image thumbnail endpoint can still generate on demand, but generated assets are an explicit system concern and concurrency is controlled by a thumbnail-generation wait group.

My Space has similar background tasks (`generate_video_previews`, `generate_thumbnails`) and batching, so the correct infrastructure already exists. The Gallery simply needs to depend on it more strictly.

---

## 5. My Space current performance architecture

## 5.1 What is already good

The following work should be preserved:

- `MemoizedAssetCard` uses `React.memo` with an explicit comparator.
- Grid uses `VirtuosoGrid`.
- List uses `Virtuoso`.
- Masonry uses a dedicated virtualizer and only mounts the visible range + overscan.
- Masonry scroll state is updated at most once per animation frame.
- Masonry layout uses database width/height rather than DOM measurement.
- Masonry visibility lookup uses binary search per column before scanning the visible slice.
- `<img>` uses `loading="lazy"` and `decoding="async"`.
- video hover is delayed by 1500 ms.
- generated WebM previews already exist as a product feature.
- WebP thumbnails already exist.
- heavy generation has explicit background-task endpoints.
- Apple Glass already disables resting `backdrop-filter` on `[data-media-card]`, only paying it on hover.
- a persistent gallery performance recorder already exists.

These are all useful foundations. They mean the performance plan can be incremental.

---

## 5.2 Custom MasonryVirtualizer: strengths and limits

`MasonryVirtualizer.jsx` is fundamentally reasonable:

1. `ResizeObserver` tracks viewport width/height.
2. scroll events are passive.
3. scroll position is promoted to React state through one `requestAnimationFrame` callback.
4. all item positions are precomputed when the data/layout width changes.
5. each column is sorted by Y as a consequence of construction.
6. a binary search finds the first potentially visible item in each column.
7. only the viewport + **240 px overscan** is rendered.

The source comment claims this achieves 60 FPS with >100,000 items. That claim is **not validated by the inspected performance log** and should not be treated as an acceptance result.

The initial layout computation is still O(N × columns) in practical terms and creates a positioned object for every item. That can be acceptable for a few thousand items, but it is another reason the client should not automatically receive the entire catalog forever.

### Important current behavior

Every animation-frame scroll update calls `setScrollTop`, which rerenders `MasonryVirtualizer` and recomputes the visible slice. The expensive part must therefore remain extremely small and predictable. Any parent/card prop churn, image decode, CSS paint, or mount-time work becomes visible immediately.

---

## 5.3 Grid: virtualization exists, but the measured experience is unstable

Grid uses `VirtuosoGrid` with stable item keys. This should normally be an efficient strategy.

However, the historical `all-grid` run with only 43 items produced:

- ~26 median scrolling FPS.
- ~125 ms median p95 frame time.
- ~34% of measured rolling frames over 33 ms.

That means the bottleneck is not solved simply by having `VirtuosoGrid` in the tree.

The correct next step is to profile the grid under controlled conditions after fixing cache/cold-media behavior, rather than swapping virtualizer libraries immediately.

---

## 5.4 List: good virtualization, but it mounts an invisible full card

`DataGridView.jsx` renders a lightweight visible table row, but also places this over it:

```jsx
<div className="absolute inset-0 z-20 opacity-0">
  <div className="w-full h-full opacity-0">{renderItem(item)}</div>
</div>
```

That means each visible table row also mounts the full `MemoizedAssetCard` tree invisibly to capture behavior.

It currently performs reasonably because only ~12–14 rows are mounted, but it is unnecessary work and a future maintenance hazard. Event handling should be shared as logic, not by mounting a second invisible visual component.

---

## 5.5 Card paint/compositing is expensive enough to matter

The media card includes several visually expensive operations:

- animated `box-shadow`, border, opacity, and transform transitions.
- `shadow-2xl` on hover.
- selection ring/shadow.
- nested transform for zoom.
- image hover scale.
- Framer Motion video fade.
- Framer Motion hover bar.
- multiple translucent overlays.
- `backdrop-blur-md` badges.
- optional 16 px privacy blur + grayscale + brightness filter on media.
- Apple Glass backdrop blur on the active card.

None of these is individually forbidden. The issue is cumulative paint/composite pressure during scrolling.

The visual goal should be preserved, but effects should be divided into:

- **scroll-safe effects**: opacity, transform on a small number of compositor layers.
- **hover-only effects**: blur, large shadows, richer overlays.
- **viewer-only effects**: full-resolution/expensive effects.

The current CSS already makes one smart optimization by turning off resting Apple Glass backdrop blur on media cards. The same discipline should be applied to the remaining card stack.

---

## 5.6 `lazyLoadLimit` is currently a UI-only setting

`gallerySettings.lazyLoadLimit` is defined and exposed in Settings, but the inspected code shows no Gallery consumption of that value.

It therefore does **not** currently cap:

- API records.
- virtualizer items.
- mounted media cards.
- image fetches.
- preview fetches.

This setting should either acquire a precise meaning or be removed/renamed. A performance control whose value does not affect the runtime is misleading.

---

## 5.7 Cold thumbnail generation can happen inside an HTTP request

`/api/thumbnail/{media_id}` checks the derivative cache. If missing/stale, it can synchronously:

- open video through OpenCV and seek/read a frame, or
- open/convert/resize an image via Pillow/FFmpeg path,
- encode a WebP,
- then respond.

This is convenient, but it puts expensive media work directly behind a resource request triggered by Gallery rendering.

At inspection time:

- database media count: **43**.
- generated files in `backend/data/thumbnails`: **29**.

The exact set of required thumbnail derivatives depends on file type/route behavior, but the simple cache count proves the cache is not universally pre-populated.

### Recommendation

On-demand generation may remain a fallback, but the Gallery should normally see a warm derivative cache. The scan/import pipeline should enqueue thumbnail jobs automatically and expose readiness state.

---

## 5.8 Video fallback is currently the largest avoidable media spike

The card constructs:

```js
const previewVideoSrc = `/api/preview/${asset.id}`;
const fullVideoSrc = `/api/media/${asset.id}/video`;
```

If the WebM preview errors, it sets `useFullVideoFallback=true`.

This is user-friendly in the sense that “something still plays,” but it is hostile to a deterministic Gallery frame budget. A full original video may be large, high-resolution, poorly seekable, or require a different delivery/proxy path.

At inspection time only **4 `.webm` preview files** existed for **16 videos**.

### 60 FPS rule

**Never load the original video as a Gallery hover fallback.**

Preferred behavior:

1. thumbnail remains visible.
2. card marks preview unavailable/pending internally.
3. optional low-priority background job generates the preview.
4. next hover uses the generated derivative.

The full file remains available when the user opens the viewer.

---

## 5.9 `/api/media` will become a scalability wall

The current endpoint executes one query that returns all matching media rows. It includes correlated subqueries for every row to assemble tags and characters. It has no `LIMIT`, cursor, or page parameter.

The frontend then:

1. fetches the entire response.
2. parses the entire JSON.
3. calls `JSON.stringify(data)` again to detect change.
4. stores the entire list in React state.
5. filters it client-side with `mediaList.filter(...)`.
6. may build grouped arrays as well.

At 43 assets, this is trivial. At 10,000–100,000 assets, it becomes a separate performance problem even if only 20 DOM cards are visible.

This is where Stash's server-side pagination is directly relevant.

### Recommendation

Move toward a cursor/page contract:

```text
GET /api/media?cursor=...&limit=120&sort=...&filters=...
```

Return:

- compact card fields only.
- total/estimated count if needed.
- next cursor.
- derivative URLs/version tokens.

Fetch more when the virtualizer approaches the loaded tail. Retain already loaded pages in a bounded client cache.

---

## 5.10 Project-wide work can compete with Gallery frames

The Gallery does not own the whole Chromium frame budget. Several project-wide features can continue consuming CPU/GPU/decoder time behind it.

### Dynamic particle background

`DynamicBackground.jsx` has an 80-particle canvas mode driven by a permanent `requestAnimationFrame` loop. For each particle it scans the remaining particles to find nearby connections. With 80 particles that is up to roughly 3,160 pair-distance checks per frame, plus canvas clears, arcs, line paths, and strokes.

This is not automatically too expensive, but it is exactly the kind of continuous background work that must be included in a 60 FPS Gallery test. A Gallery benchmark with a static background and a benchmark with the particle background are different workloads.

Recommended behavior:

- pause/reduce the particle loop when the app/window is hidden.
- offer a scroll-aware quality reduction if profiling proves it is material.
- include particle mode as a separate benchmark scenario rather than hiding its cost inside Gallery results.

### Dynamic video/GIF background

The dynamic video background uses an autoplaying, looping `<video>` backed by the configured **full media source**. A Gallery hover preview may therefore be decoding at the same time as a persistent background video.

The GIF background similarly displays the configured media source continuously.

For a deterministic performance mode, consider a background-specific derivative/profile or at minimum benchmark Gallery with dynamic video/GIF background on and off.

### Album slideshow duplicates `/api/media`

`AlbumSlideshow` independently fetches `/api/media`, then filters the entire response to images inside the configured folder. `App.jsx` already fetches the full media catalog for the application.

This can duplicate whole-catalog DB/JSON work. It also crossfades full browser image sources for two seconds.

Recommended fix during the catalog API phase:

- pass already-available card data where sufficient, or
- expose a narrow `/api/media?...folder...&type=image&limit=...` query for the slideshow.

### Electron compositor context

The Electron window is frameless and `transparent: true`. Hardware acceleration is **not disabled**, which is the correct default for this UI. However, full-window transparency plus widespread blur/translucency can increase compositor cost on some GPUs/drivers.

Do not remove transparency based on theory. Add an A/B diagnostic run with an opaque window/background. If it materially improves p95 frame time, the transparent-window composition path should be treated as a product-level performance constraint.

`main.js` also opens DevTools unconditionally. DevTools should not be part of production performance measurements because it can change runtime overhead and window/layout behavior.

### Background media generation

The global task queue defaults to `max_concurrent = 1`, which is conservative at the top level. Individual derivative jobs still use internal batches:

- video previews: batch size **3**.
- image thumbnails: batch size **5**.

That means a single active generation task can use significant CPU and disk bandwidth while the user is browsing. The acceptance matrix should contain both:

- Gallery with no generation task active.
- Gallery while thumbnail/preview generation is active.

If the second case causes visible jank, generation needs an interactive priority policy: lower worker concurrency while the Gallery is actively scrolling, or pause/yield generation during sustained interaction and resume after idle.

---

## 6. Root-cause priority matrix

| Priority | Finding | Expected 60 FPS impact | Confidence | Why |
|---|---|---|---|---|
| **P0** | Gallery falls back from missing WebM preview to original video | Very high | High | Can introduce large I/O + decode spikes on hover |
| **P0** | Thumbnail/preview responses use `no-cache` instead of versioned immutable URLs | High | High | Revalidation/server/file work repeats during browsing |
| **P0** | Derivative cache is incomplete and thumbnail generation can happen synchronously in request path | High | High | Cold scroll can trigger decode/encode work |
| **P0** | Need reproducible benchmark gates before/after changes | Very high | High | Current log proves high variance; averages alone are misleading |
| **P1** | Card paint stack includes blur, large shadows, filters, multiple transforms/animations | High | High | Mounted count is small enough that paint cost becomes a likely differentiator |
| **P1** | Grid performance is unstable despite virtualization | High | High | Existing measured session shows severe jank |
| **P1** | No visibility policy for an already-playing hover video if card becomes off-screen | Medium-high | Medium | Current hover mount usually disappears through virtualization, but explicit pause is safer/deterministic |
| **P1** | Full catalog loaded by `/api/media`; no server-side page/cursor | High at scale | High | JSON/DB/client memory/filter cost grows with total catalog size |
| **P1** | Dynamic video/particles/background generation can consume the same CPU/GPU budget as Gallery | Medium-high | High | These workloads remain active outside `MediaGrid` and can explain run-to-run variance |
| **P2** | `lazyLoadLimit` setting has no runtime effect | Medium | High | Misleading and misses opportunity for explicit resource policy |
| **P2** | List view mounts an invisible full media card inside each row | Medium | High | Duplicated visual tree/work |
| **P2** | One 400 px thumbnail tier for all card sizes/DPR | Medium | Medium | Decode bandwidth or quality may be suboptimal depending on card size |
| **P3** | Hover scrub architecture not yet sprite-based | Future | High | Relevant only if/when scrub browsing is added |

---

## 7. Recommended implementation plan

## Phase 0 — Make the benchmark trustworthy

Do this before claiming any optimization win.

### 0.1 Extend the existing performance record

Keep `GalleryPerformanceMeter`, but add:

- `cache_state`: cold / warm.
- viewport width/height and device pixel ratio.
- theme.
- privacy blur enabled/disabled.
- layout columns/gap.
- mounted image count.
- mounted video count.
- playing video count.
- preview request count and failures.
- thumbnail request count and cold generations.
- long tasks (`PerformanceObserver` where available).
- dropped/long frames in fixed buckets: >20, >25, >33, >50, >100 ms.

### 0.2 Record deterministic scenarios

For each scenario, scroll the same route/distance for the same duration:

1. 30 images, warm cache.
2. 16 videos, warm preview cache.
3. mixed media, warm cache.
4. mixed media, cold derivative cache.
5. Grid.
6. Masonry.
7. List.
8. animations on/off.
9. standard dark theme / Apple Glass.
10. privacy blur off/on.
11. hover a video while stationary.
12. hover video, then immediately scroll it off-screen.

### 0.3 Acceptance definition

For a 60 Hz target machine after initial warm-up:

- steady scrolling median: **>= 58 FPS**.
- p10 FPS: **>= 55 FPS**.
- rolling p95 frame time: **<= 20 ms** preferred; **<= 25 ms** hard ceiling.
- frames >33.34 ms: **< 1%** in steady scroll.
- no repeated >100 ms stalls.
- mounted cards should stay bounded as catalog size grows.
- no original video request from Gallery hover.

“Exactly 60.0 every sample” should not be the acceptance criterion because rAF timing and compositor scheduling fluctuate around the display refresh period. The goal is a 60 FPS **experience with negligible missed frames**.

---

## Phase 1 — Make browsing use derivatives only

This is the highest-return phase.

### 1.1 Remove Gallery full-video fallback

In `MemoizedAssetCard`:

- `/api/preview/{id}` is the only permitted moving-preview source.
- on 404/error, keep the thumbnail.
- do not assign `/api/media/{id}/video` to the Gallery card.
- optionally enqueue preview generation once, with deduplication.

### 1.2 Auto-generate derivatives after scan/import

When new media is added:

- image -> enqueue thumbnail.
- video -> enqueue thumbnail + hover preview.
- later sprite support -> enqueue low-priority sprite generation.

Generation must be bounded (existing batch size 3 is a usable starting point) and should yield to interactive work if CPU/disk pressure is high.

### 1.3 Track derivative readiness

Avoid discovering readiness through a failed media request.

Card API data should expose something like:

```json
{
  "thumbnail_ready": true,
  "preview_ready": true,
  "media_version": "..."
}
```

Then the card knows whether hover preview is available before creating a `<video>`.

### 1.4 Keep on-demand generation only as recovery

If a thumbnail is unexpectedly missing:

- return placeholder quickly.
- enqueue generation.
- avoid making a burst of scroll-triggered requests perform expensive synchronous decode/encode work.

If on-demand generation remains synchronous, add a strict concurrency gate similar to Stash's thumbnail-generation limiter.

---

## Phase 2 — Adopt content-versioned immutable caching

### 2.1 Give derivatives a version

Use a value derived from source content or source file identity, for example:

- source checksum when already available, or
- a stable fingerprint from file size + mtime + derivative settings version, or
- an explicit `media_version` stored during scan.

Include the derivative recipe version so changing thumbnail size/codec automatically changes the URL.

Example:

```text
/api/thumbnail/31?v=9b7c...-thumb-v2
/api/preview/31?v=9b7c...-preview-v3
```

### 2.2 Serve versioned URLs as immutable

For a versioned URL:

```http
Cache-Control: private, max-age=31536000, immutable
```

For an unversioned URL, `no-cache` can remain as a compatibility path.

### 2.3 Preserve cache across metadata edits

Changing:

- tags.
- rating.
- character links.
- favorite state.
- album.

must not invalidate the thumbnail/preview URL if source bytes and derivative recipe did not change.

This directly follows one of the best Stash design decisions.

---

## Phase 3 — Reduce per-card paint cost

Do this after media/caching spikes are removed so the profiler is not dominated by I/O/decode noise.

### 3.1 Establish a scroll state

The gallery already knows when scroll occurs for diagnostics. Add a very cheap shared “is scrolling” state that settles shortly after the last scroll event.

While actively scrolling:

- suppress large hover shadows.
- suppress backdrop blur.
- suppress nonessential card transitions.
- do not start a new video preview.

After scroll settles, full hover richness returns.

This preserves the visual design while protecting the frame budget during the one interaction where 60 FPS matters most.

### 3.2 Prefer compositor-friendly animation

During scrolling/hover transitions prioritize:

- `transform`.
- `opacity`.

Avoid animating:

- large `box-shadow` regions.
- blur/filter values.
- geometry that triggers layout.

### 3.3 Keep blur local

The existing Apple Glass rule that disables resting backdrop blur on media cards should remain.

Extend the same principle to badge blur if profiling shows it contributes materially: a flat translucent badge during scroll can become blurred only when the card is active.

### 3.4 Prevent layer explosion

Do not add `will-change` to every card. Promote only the active/animated element and remove the hint afterward. Hundreds of compositor layers trade CPU jank for GPU memory/management jank.

---

## Phase 4 — Tighten virtualization behavior

### 4.1 Grid: profile before replacing

Keep `VirtuosoGrid` initially. After Phases 1–3, measure:

- mounted item count.
- React commit duration.
- layout/paint time.
- image decode bursts.

Only replace it if controlled profiling still points to the virtualizer itself.

### 4.2 Masonry: keep the custom model, add safeguards

The custom algorithm is suitable for the current product, but add:

- benchmark coverage at 100 / 1,000 / 10,000 loaded metadata items.
- overscan tuning by viewport and scroll velocity.
- a cap on state updates when scrollTop changes by sub-pixel/tiny amounts if useful.
- optional incremental layout extension when new cursor pages arrive, instead of rebuilding all positions.

### 4.3 List: remove invisible full cards

Extract shared pointer/selection/context-menu handlers so `DataGridView` can be interactive without mounting `renderItem(item)` at opacity zero.

### 4.4 Give `lazyLoadLimit` a real contract

Recommended interpretation:

`lazyLoadLimit` = loaded client-side metadata window/page target, not DOM count.

The virtualizer controls DOM count. The API/client loader controls metadata count. Do not use one setting to ambiguously mean both.

---

## Phase 5 — Server-side/cursor catalog loading

This phase is essential for a genuinely large personal media library even if it does not change the current 43-item benchmark.

### 5.1 Split card data from detail data

Gallery card response should contain only fields required to render/filter the current view. Full detail can be fetched when the viewer opens.

Card record example:

```json
{
  "id": 31,
  "file_name": "...",
  "file_type": "video",
  "width": 1920,
  "height": 1080,
  "duration": 120.5,
  "thumbnail_url": "/api/thumbnail/31?v=...",
  "preview_url": "/api/preview/31?v=...",
  "preview_ready": true,
  "favorite": false,
  "rating": 0,
  "characters": ["..."]
}
```

### 5.2 Push sort/filter/group work to SQLite

The backend already maps sort fields safely. Extend it so active Gallery filters are SQL predicates and paging occurs before object hydration.

Avoid returning every media row and then running `JSON.stringify` on the entire catalog in the browser.

### 5.3 Cursor over offset for long mutable lists

For a large library sorted by `(created_at, id)` or similar, a keyset/cursor approach prevents large OFFSET scans and handles insertions more predictably.

---

## Phase 6 — Optional Stash-style sprite scrubber

Only after the 60 FPS baseline is stable.

For video cards:

1. generate 40–80 small representative frames.
2. pack them into one/few sprite sheets.
3. store a tiny metadata map/VTT.
4. load metadata/sprite only on first intentional hover.
5. throttle pointer updates to ~50 ms.
6. change `background-position` to scrub.

This can eventually replace or supplement autoplay hover preview for users who want fast visual seeking with very low decoder cost.

---

## 8. Proposed performance budget

For a stable 60 Hz experience, each frame has ~16.67 ms total. A useful engineering budget is:

| Work | Target budget during steady scroll |
|---|---:|
| JS + React update | <= 3–4 ms |
| style + layout | <= 3 ms |
| paint + composite | <= 5–6 ms |
| browser/decoder/margin | remaining 3–5 ms |

The point is not that every frame must use exactly this split. The point is to prevent a single subsystem from consuming the entire frame budget.

### Long-frame policy

- 20–25 ms: tolerable occasionally, investigate if frequent.
- >33 ms: visible missed-frame territory; target <1% in steady scrolling.
- >50 ms: strong jank; should be rare and attributable.
- >100 ms: user-visible freeze; must not happen repeatedly during ordinary gallery scroll.

---

## 9. Benchmark matrix for acceptance

Use the same window size and same machine for every comparison.

### Dataset tiers

1. **Current real set:** 43 assets.
2. **Small realistic:** 250 assets.
3. **Medium:** 1,000 assets.
4. **Large metadata:** 10,000 assets.

For 1k/10k UI stress tests, synthetic metadata may reference a controlled set of derivatives; that isolates React/layout scalability from disk decoder variability. A separate real-media test should cover image/video decoding.

### Cache tiers

- cold browser cache + cold derivative cache.
- warm derivative cache + cold browser cache.
- warm derivative cache + warm browser cache.

### Layout tiers

- Grid.
- Masonry.
- List.

### Visual tiers

- animations off.
- animations on.
- standard dark theme.
- Apple Glass.
- privacy blur enabled.

### Media tiers

- images only.
- videos only.
- mixed.
- GIF/animated content once the representative test set is established.

### Required report fields per run

- build/revision.
- date/time.
- dataset ID and item count.
- viewport and DPR.
- cache state.
- layout.
- theme/effects.
- median FPS.
- p10 FPS.
- median/p95 frame ms.
- >25 / >33 / >50 / >100 ms percentages.
- max mounted cards.
- max playing previews.
- thumbnail cold generations.
- preview misses.
- original video requests from gallery (must be zero after Phase 1).

---

## 10. Concrete implementation map

### `frontend/src/components/MediaGrid.jsx`

High-value changes:

- remove full-video hover fallback.
- consume `preview_ready`/versioned derivative URLs from card data.
- add explicit visibility/scroll policy for preview playback.
- keep `React.memo` and stable callbacks.
- make expensive hover visuals dormant while scrolling.
- preserve existing UX and selection/context-menu behavior.

### `frontend/src/components/MasonryVirtualizer.jsx`

- retain visible-slice architecture.
- add benchmark coverage.
- tune overscan from evidence.
- prepare incremental positioning when cursor pages append.

### `frontend/src/components/DataGridView.jsx`

- remove invisible `renderItem(item)` tree.
- share behavior through callbacks/handlers.

### `frontend/src/App.jsx`

- replace whole-catalog fetch + whole-response `JSON.stringify` equality check with paged/cursor state.
- keep previously loaded pages bounded.
- invalidate/refetch only affected queries after media mutations.

### `backend/app.py`

- versioned derivative URLs/headers.
- compact paged Gallery query.
- return derivative readiness/version metadata.
- avoid synchronous generation on the common Gallery path.

### `backend/scanner.py`

- preserve background thumbnail/preview generators.
- automatically enqueue derivatives for newly scanned media.
- expose generation recipe/version.
- prioritize thumbnail/preview readiness needed by Gallery.

### `frontend/src/components/GalleryPerformanceMeter.jsx`

- preserve existing meter.
- add long tasks, mounted media element counts, playing video count, cache/cold-generation counters and deterministic run metadata.

---

## 11. What should *not* be copied blindly from Stash

Stash is a reference, not a target architecture to clone wholesale.

### Do not replace continuous browsing with 40-item page buttons just because Stash does

My Space's product direction benefits from continuous browsing. Keep virtualization, but pair it with paged/cursor data acquisition behind the scenes.

### Do not increase thumbnails to 640 px unconditionally

Stash uses a 640 px default derivative. My Space currently uses 400 px WebP. The correct size depends on card CSS size and device pixel ratio. A better My Space solution is likely multiple derivative tiers such as 256/512 (or 320/640) with `srcset`/`sizes`.

### Do not add a sprite system before basic preview caching is reliable

Sprites are valuable for scrubbing, but the current biggest issue is missing preview coverage + fallback to original video. Solve the simpler, higher-impact pipeline first.

### Do not swap virtualization libraries without profiling

The current stack already has mature virtualization plus a custom masonry path. The evidence points first to media/caching/paint spikes.

---

## 12. Recommended execution order

1. **Benchmark instrumentation upgrade** and fixed acceptance scripts/scenarios.
2. **Remove original-video Gallery fallback**.
3. **Guarantee derivative generation/coverage after scan**.
4. **Version derivative URLs + immutable browser caching**.
5. **Profile Grid/Masonry again on warm derivatives**.
6. **Reduce scroll-time paint effects based on profiler evidence**.
7. **Remove invisible List card duplication**.
8. **Server-side cursor/paged media catalog**.
9. **Scale test at 250 / 1k / 10k metadata items**.
10. **Optional sprite scrubber** after the baseline is accepted.

This order intentionally removes unpredictable work first. Optimizing React layout while Gallery can still decode an original video or generate a thumbnail during browsing would produce noisy results and fragile gains.

---

## 13. Target end-state

The desired Gallery request/render path should look like this:

```text
SQLite query (paged + filtered + sorted)
        |
        v
compact card metadata + versioned derivative URLs
        |
        v
bounded client page cache
        |
        v
Grid / Masonry / List virtualizer
        |
        +--> visible card --> immutable WebP/AVIF thumbnail
        |
        +--> intentional hover + preview_ready
                          |
                          v
                    small generated WebM
                          |
                     off-screen => pause/unmount

Original image/video bytes
        |
        +--> viewer/player only
```

The expensive path becomes:

```text
scan/import -> background derivative queue -> thumbnail/preview/sprite cache
```

This separation is the central Stash lesson worth adopting.

---

## 14. Final engineering judgment

The current Gallery is closer to a strong 60 FPS architecture than the inconsistent measurements initially suggest. The virtualization foundation is already present, dimensions are available for every current asset, and generated derivatives already exist.

The highest-value work is to make those derivatives **mandatory for browsing**, make them **fully cacheable**, and make their generation **predictable and off the interaction path**. Once that is done, the remaining Grid/Masonry jank can be profiled as a genuine frontend paint/layout problem instead of a mixture of rendering, I/O, decoding, generation, and cache misses.

The measurable target should be a repeatable >=58 FPS median / >=55 FPS p10 steady-scroll run with <1% >33 ms frames on the reference 60 Hz machine, followed by the same gate at progressively larger catalog sizes. That is a stronger definition of “60 FPS” than a single average number and is realistic for the product.
