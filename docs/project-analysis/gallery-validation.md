# Gallery Validation

## First increment

This first Gallery increment is pending verification. The dataset reference previously treated the iOS HEIC sample as `512x512`, but the root `bin/ffprobe -show_stream_groups` inspection shows the first Tile Grid stream is `3024x4032` with 48 tiles; the second auxiliary stream is `1512x2016`. The dataset expectation now follows the first Tile Grid dimensions.

## Planned verification matrix

- Native animated media passthrough.
- Full-size PNG, HEIF, JXL, and TIFF handling.
- Source preservation across gallery operations.
- Gallery checks against a temporary database.

No verification result is recorded here yet.

## Gallery smoothness diagnostic

The live Gallery includes an opt-in frame meter for objective UI smoothness checks. Toggle it with `Ctrl+Alt+P` while the Gallery is open. While enabled, it writes JSONL records to `backend/data/logs/gallery-performance.jsonl` so later analysis can use the captured run instead of screenshots.

Each quick media-type or layout click starts a new recording session. Type clicks are named `all`, `images`, `videos`, or `gifs`; a subsequent layout click uses names such as `images-grid` or `images-masonry`. Each session contains start/end records plus periodic samples, and samples mark whether scrolling was active recently so scroll-only performance can be analyzed separately from idle frames.

The meter reports:

- current layout mode;
- total filtered media items;
- currently mounted DOM media cards;
- rolling FPS;
- average frame time;
- p95 frame time;
- worst recent frame time;
- percentage of frames slower than 25 ms and 33.34 ms.

For a 60 Hz display, a healthy scrolling target is approximately 16.67 ms per frame. Sustained FPS below about 55, p95 frame time above roughly 25 ms, or a material percentage of frames above 33.34 ms is evidence of visible jank rather than a subjective impression.

Use the same library/filter state for comparisons. The first diagnostic matrix is: Masonry with all test media, Grid with all test media, Masonry with animations disabled, and Masonry with a small filtered subset such as videos-only or GIFs-only. This separates layout/virtualization cost from per-card animation/effect cost.