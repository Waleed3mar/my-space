# Gallery Validation

## First increment

This first Gallery increment is pending verification. The dataset reference previously treated the iOS HEIC sample as `512x512`, but the root `bin/ffprobe -show_stream_groups` inspection shows the first Tile Grid stream is `3024x4032` with 48 tiles; the second auxiliary stream is `1512x2016`. The dataset expectation now follows the first Tile Grid dimensions.

## Planned verification matrix

- Native animated media passthrough.
- Full-size PNG, HEIF, JXL, and TIFF handling.
- Source preservation across gallery operations.
- Gallery checks against a temporary database.

No verification result is recorded here yet.