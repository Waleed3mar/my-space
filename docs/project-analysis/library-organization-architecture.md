# Library Organization Architecture

Status: Package 3 repair baseline accepted for the current desktop product.

This note records the organization model that current work should preserve until a later product decision explicitly changes it. It also marks the boundaries that matter for the planned local-first tablet/mobile synchronization work.

## Canonical current model

### Tags

Tags are taxonomy. Media-to-tag membership is many-to-many through `media_tags`.

- A media asset can have many Tags.
- A Tag can belong to many media assets.
- Tag aliases are stored as JSON metadata on the Tag.
- Tag hierarchy currently has one optional `parent_id`. This is sufficient for the current product; a multi-parent graph should only be introduced for a concrete feature that needs it.
- `FAV` and `HIDDEN` are reserved legacy names and are no longer taxonomy. Legacy relationships are promoted into dedicated media state flags.

### Albums

An asset currently has one optional curated Album through `media_assets.album_id`.

This matches the existing product language and behavior: **Move to Album**. The single-membership model is therefore accepted for the current desktop product.

If My Space later needs an asset to belong to several independent collections at once, that should be introduced as an explicit product capability and relationship rather than silently changing the meaning of the current Album field.

Assigning an inactive Album or Tag explicitly reactivates it. A successful assignment must never create a relationship that the normal media API immediately hides.

### Favorite and Hidden

Favorite and Hidden are intrinsic media state, stored as `media_assets.is_favorite` and `media_assets.is_hidden`.

They are deliberately separate from Tags so taxonomy editing cannot accidentally change media visibility or favorite state. Single and bulk actions use explicit state APIs.

### Privacy Blur

Privacy Blur is a visual presentation preference, not Hidden state and not media taxonomy.

It remains a Gallery/UI setting. In the future multi-device model it should normally be treated as device-local presentation state unless a separate user preference explicitly opts into synchronizing it.

### Custom Fields

Media Custom Fields remain schemaless JSON attached to the logical media asset, with backward-compatible optional typed value envelopes.

Legacy primitive values remain valid. New fields may be stored as `{ "type": "number", "value": 12.5 }` (or `text`, `boolean`, `date`, and `url`) so the UI can validate and render a value according to its type without introducing a global schema registry yet. A centralized field-definition registry / Schema Studio should only be introduced when My Space needs shared definitions, indexed range queries, richer per-field policies, or stronger conflict handling across devices.

### Saved Filters

Saved Filters are named JSON view/query configurations. They are workspace preferences rather than relationships between media entities.

Their current JSON representation is adequate. During sync design they can be synchronized as user/workspace configuration independently from media replication.

### Related Media

Related Media is derived, not persisted as a relationship. The current score is based on shared Characters, Tags, and Album membership, while hidden media is excluded.

Because the result is derived from canonical shared metadata, it can be recomputed independently on each device later.

## Sync boundary for organization data

The future tablet/desktop design should synchronize logical metadata independently from physical media replicas.

Shared logical metadata includes:

- Tag definitions and media-tag memberships.
- Album definitions and media-album membership.
- Character relationships.
- Favorite and Hidden state.
- Ratings, markers, and Custom Fields.

Device-local or separately configurable presentation state includes Privacy Blur and other visual UI preferences.

SQLite integer primary keys are local implementation identifiers and must not become cross-device identity. Before real peer synchronization is implemented, syncable entities and relationship operations need durable cross-device identifiers such as UUIDs (or an equivalent origin/device identity scheme), plus enough revision/change metadata for conflict handling.

This requirement does not justify migrating the current desktop schema prematurely. It is a boundary for the later Sync package/design work.

## Package 4 handoff: Characters must remain first-class

Characters are a distinct domain entity and must not depend on a matching taxonomy Tag.

The current `add_character_media` implementation still mirrors the Character name into a Tag for legacy compatibility, while removing the Character relationship does not remove that mirrored Tag. This can produce stale taxonomy and ambiguous meaning.

The first Character-package audit should therefore remove or safely migrate this compatibility behavior and make Character filtering/navigation rely on the `character_media` relationship itself. Existing user-created Tags that happen to share a Character name must be preserved as independent taxonomy.
