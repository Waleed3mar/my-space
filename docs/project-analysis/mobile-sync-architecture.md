# Mobile / Tablet Architecture Direction

Status: active implementation. The first Windows/Android local-first sync foundation is now running; generalized replication, richer conflict resolution, and capability-routed jobs remain later phases.

## Current implementation checkpoint — 2026-09-22

The architecture below is no longer only a future constraint. The current tree already contains:

- A React Native / Expo Android client with its own SQLite catalog, local storage sources, Gallery, Media Viewer, and offline-first startup.
- Durable device identity, pairing, peer tokens, and switchable USB/Wi-Fi transports.
- A paginated Windows library manifest plus authenticated thumbnail/file delivery.
- Logical MediaAsset records separated from per-device MediaReplica rows on Android, with local replicas preferred over remote replicas.
- Revisioned change push/pull with per-peer delivery receipts.
- Desktop apply support for media_asset shadow state, media_replica, tag, album, character, media_tag, media_album, and character_media.
- Desktop snapshot reconciliation so existing CRUD/import/bulk paths publish metadata and relationship changes without requiring every endpoint to emit sync events manually.
- Manual remote-file download to Android internal storage or a user-selected SAF/SD-card folder; the new local replica is then published through sync.

The stabilization pass on 2026-09-22 additionally made changeId idempotency validate the original peer/envelope, rejects cross-entity sync-ID collisions explicitly, preserves conflict/rejected mobile outcomes as blocked records instead of retrying them forever, continues pull/bootstrap after blocked outcomes, drains outgoing changes in 500-item batches, keeps browser bearer tokens out of JavaScript-visible pairing responses when HttpOnly cookies are used, and narrows loopback Chrome-extension trust to the stable My Space extension identity instead of trusting any syntactically valid extension origin.

Still intentionally incomplete:

- Android now has a basic local-first Data screen with create/rename producers for Tags, Albums, and Characters. Full-field editing, deletion, relationship editing, and richer metadata workflows remain incomplete.
- Conflict history is preserved as blocked state, but a user-facing rebase/keep-local/keep-remote resolution workflow is not implemented yet.
- Full-snapshot metadata upserts remain the protocol contract for the implemented metadata entity types.
- Generalized File Transfer / Replication rules, Offline Packs, automatic replication, and capability-routed heavy jobs remain future work.
- LAN transport is authenticated but still HTTP; TLS is required if protection against passive devices on an untrusted LAN becomes part of the threat model.

## Product intent

My Space runs toward a local-first media workspace on Windows and Android, with the Android client aimed primarily at tablets. Both devices own usable local state and local media; neither side is only a remote viewer.

The desktop and tablet discover each other when available, authenticate, synchronize metadata and availability, and continue working independently while the peer is offline.

## Core model

A logical media asset is separate from its physical file locations.

- `MediaAsset` owns identity and shared metadata such as tags, albums, characters, markers, ratings, custom fields, and capture/session metadata.
- `MediaReplica` represents one physical copy of that asset on a device, including device ID, path/URI, size, hash/fingerprint, availability, and local/remote state.
- One logical asset can therefore have a PC replica, a tablet/SD-card replica, both, or neither temporarily while a transfer/job is pending.

The viewer should collapse replicas into one logical asset. On each device, a local replica has display/playback priority over an equivalent remote replica. The UI should expose source/availability badges such as `PC`, `Tablet`, `Local`, or `Remote` without duplicating the logical item.

## Device model

Each installation has a durable device identity and advertises capabilities rather than assuming every device can perform every operation.

Example capabilities include local media access, removable/SD-card access, FFmpeg, yt-dlp, browser-extension capture, Android share capture, heavy processing, remote streaming, and file transfer.

This allows feature logic to ask for a capability instead of directly assuming Windows, Electron, a browser extension, or a locally installed FFmpeg binary.

## Synchronization layers

Synchronization should be split into three concerns:

1. Metadata sync: tags, albums, characters, favorites, markers, ratings, custom fields, capture/session metadata, and job status.
2. Media availability sync: which device currently owns a usable replica of each logical asset.
3. File transfer / replication: copy media only when requested or when replication rules require it.

Metadata synchronization should be fast and independent of large file transfers so the library becomes usable before all media copies finish.

Conflict resolution is field-aware. Set-like data such as tags can merge safely; scalar changes such as rename require a deterministic conflict policy and history rather than blindly using one policy for every field.

## Local-first behavior

On startup, each device should open from its own local database/cache immediately, discover peers in the background, then exchange changes and availability state incrementally.

The tablet scans configured Android storage locations, including SD-card folders. The desktop scans configured desktop locations. Each side can show remote assets supplied by the peer, but prefers its own local replica when the same logical asset exists locally.

Offline edits are queued and synchronized when the peer becomes available again.

## Heavy jobs and capability routing

Heavy or platform-specific operations should be expressed as jobs with declared requirements instead of being hard-wired to the requesting device.

Examples include video segment download/cut, transcoding, codec conversion, long preview generation, batch processing, and browser-automation-heavy capture.

A tablet may execute a job locally when it has a suitable implementation and resources. Otherwise it submits the same job to an available capable desktop worker. If no worker is online, the job remains queued and resumes when a capable peer appears.

The result becomes a normal media asset/replica and participates in the same metadata and file synchronization model.

## Capture adapters

Capture is a product capability; the current Chrome extension is one adapter for it.

Desktop may use the existing browser extension. Android may use the system Share Sheet / Share Intent for links, images, and page data, with an in-app browser or another Android-specific adapter for flows that require deeper session access. Perchance/session logic should live behind a capture service contract so the transport can differ by platform.

## Constraints for current desktop development

New desktop features should avoid making domain logic depend directly on Windows filesystem semantics, Electron, the Chrome extension, or a local FFmpeg process when a small service boundary can preserve portability.

The intended long-term service boundaries are:

- Media service
- Capture service
- Job service
- Device service
- Sync service

This remains a design constraint for all new work and is now also the architecture being implemented by the active mobile/sync track.
