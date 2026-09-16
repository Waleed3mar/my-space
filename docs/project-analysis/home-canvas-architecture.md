# Home Canvas Architecture

## Scope

The Home page is a user-authored visual document rendered on a freeform canvas. The current implementation covers the editor foundation, Smart Sources and connected canvas primitives, responsive breakpoint layouts, advanced presentation/motion, freeform paths with node editing, scene management, reusable templates, and local command history. The persisted model is intentionally data-driven so source, presentation, motion, and interaction can be combined without creating a dedicated React component for every combination.

## Existing project integration

- Home continues to use the existing `/api/settings/home_config` setting. The document is stored as `home_config.canvasDocument`; no database migration is required.
- Existing `home_config.sections` are migrated in memory when no canvas document exists. Their source rules, media type, limit, and speed are preserved.
- Media continues to come from the application's existing `/api/media` data already loaded by `App.jsx`.
- Home media uses the existing Gallery viewer flow. Widget interactions can also open Gallery directly, and Entity List entries apply their Tag, Character, or Album filter when they navigate there.
- Existing theme tokens and `DynamicBackground` remain the visual foundation.

## Document model

`canvasDocument` currently uses schema version 5 and contains `scenes` plus document-level reusable `templates`. Scene identity is separate from item identity, and Edit Mode exposes create, switch, rename, duplicate, and delete actions. At least one scene is always retained.

Each scene owns absolute-positioned Canvas Items with canonical Desktop geometry (`x`, `y`, `width`, `height`), `z`, rotation, responsive visibility, lock state, style, and optional `parentId`. Tablet and Mobile layouts store geometry overrides by item ID under `scene.layouts` while content/source/style/presentation remain shared. Supported item types are Widget, Text, Shape, Container, and Connector. Groups are separate from Containers and use `groupId`, while Container membership continues to use `parentId`. Free Draw persists as a Shape with normalized `pathPoints`, `pathClosed`, and `pathSmoothing`, so moving and resizing use the same item geometry system as every other Shape.

Connectors reference start/end item IDs plus named anchors rather than storing fixed line coordinates. Their geometry is derived from their target items at render time, so connectors track item movement automatically.

## Widget composition

A Widget is composed from independent configuration domains:

- Content Source: direct media, migrated legacy rules, or a serializable Smart Source expression tree.
- Presentation: Single, Slideshow, Card Stack, Grid, Continuous Carousel, Mosaic/Collage, Flip/Cube, or Entity List.
- Timing and Sequence: fixed/random timing, excluded ranges, media ordering, repeat rules, and loop behavior.
- Transition and Direction: independently ordered or shuffled transition and direction sets.
- Ambient Motion: optional continuous movement separate from media switching.
- Interaction: Open Viewer, Open Gallery, or None.

Smart Source supports nested AND/OR groups, negation, and field conditions. Source resolution preserves the application's hidden/unavailable-media exclusions before a presentation receives its media list.

## Editor behavior

- Normal items move and resize on a 16px grid; Shapes use 1px geometry precision.
- Multi-select supports Shift/Ctrl selection and marquee selection. Selected items can be grouped/ungrouped with toolbar actions or `Ctrl+G` / `Ctrl+Shift+G`.
- Smart Guides snap item edges and centers during drag and render alignment guides while the pointer is active.
- Containers are logical frames. Dropping an item's center inside a Container assigns its `parentId`; moving a Container moves descendants.
- Selection, eight resize handles, duplicate, delete, hide, lock position/resize/all, rotation, opacity, size presets, and z-order controls are implemented.
- Connectors expose item/anchor endpoints in the inspector and selected items expose their anchor points on the canvas.
- Templates include Hero Slideshow, Photo Stack, Media Grid, and Entity List, plus user-authored templates saved from any current selection. Reusing a custom template creates fresh item/group IDs and remaps internal parent and connector references.
- Free Draw is a dedicated editor tool. Pointer samples are stored as a normalized SVG path inside the Shape bounding box; selected paths expose draggable nodes directly on the canvas while the inspector controls open/closed state and smoothing and Appearance controls stroke/fill.
- Edit Mode can switch between Desktop, Tablet, and Mobile layouts. The first Tablet/Mobile view is generated from Desktop geometry; editing it persists only that breakpoint geometry, and Reset discards the override and regenerates it from Desktop.
- Each item can be independently shown or hidden on Desktop, Tablet, and Mobile without changing its global Hidden state.
- Scene controls support create, switch, rename, duplicate, and delete. Scene duplication remaps item IDs, groups, parent relationships, and connector endpoints.
- Undo/Redo records committed document mutations with `Ctrl+Z`, `Ctrl+Shift+Z`, and `Ctrl+Y`. Pointer-move frames are not added to history; one drag or resize produces one history entry.
- Copy/Paste uses an editor-local clipboard with `Ctrl+C` / `Ctrl+V`. Pasted items receive new IDs and an increasing offset while preserving copied groups, internal parent relationships, and connector endpoint remapping.
- View Mode contains no inspector or canvas grid. Edit Mode is available from the Home button and `Ctrl+Shift+E`.
- Changes are debounced to the existing settings API and can also be saved with `Ctrl+S` or `Save now`. `home_config` persistence uses the raw stored value as a strong ETag: Home and Settings load that version, send it back with `If-Match`, and stop saving with a reload-required state if another client changed the document first. Legacy/stale writers without a precondition are rejected before they can overwrite newer Home state.

## Presentation engine

`presentationEngine.js` centralizes advanced media presentation behavior instead of embedding independent timing/transition logic in every Widget renderer.

Timing supports fixed intervals and random min/max intervals. Random timing can exclude one or more ranges such as `5-7, 10-12` seconds. Media sequence supports Sequential, Shuffle, and Random, plus Loop, Avoid Immediate Repeat, and No Recent Repeat depth.

Transitions can enable more than one effect and either follow their configured order or shuffle. Implemented choices are None, Fade, Slide, Burn Reveal, Mask Reveal, Morph, Ken Burns, and Glitch. Direction is configured independently, with the eight cardinal/diagonal directions available as an ordered or shuffled set. Burn and Morph add a procedural WebGL shader overlay during the transition and fall back to the existing Framer/CSS motion when WebGL is unavailable.

Card Stack renders a physical-looking deck with the current media above several following cards. Automatic advance uses the same timing/sequence engine as Slideshow, while the mouse wheel can browse forward/backward when enabled.

Continuous Carousel duplicates the resolved media strip into a seamless horizontal loop with configurable loop duration. Mosaic/Collage uses a dense asymmetric grid while preserving the same media source and click interaction. Flip/Cube uses the shared timing/sequence engine and direction choice with a 3D perspective rotation between media.

Ambient Motion is independent from transitions and currently supports Slow Zoom, Breathing Scale, Slight Float, Subtle Glow, Shimmer, Slow Pan, and Tiny Parallax. Off-screen widgets stop timed media advance through `IntersectionObserver`, and CSS ambient animation respects `prefers-reduced-motion`.

## Performance

The canvas still adds no drag/resize framework. Pointer Events handle geometry interactions. Source resolution and presentation remain separated, slideshow/stack/cube timers pause while off-screen, the continuous carousel also pauses its animation while not eligible to animate, images use the existing media/thumbnail endpoints with lazy loading, and editor-only controls are absent from View Mode.

Burn and Morph keep their lightweight Framer/CSS motion as a compatibility layer and add a short procedural WebGL overlay. The shader does not sample media textures, so it avoids image CORS/readback dependencies while still providing GPU-backed ember/noise and ripple fields. Reduced-motion preference disables shader animation.

## Responsive strategy

View Mode selects Desktop, Tablet, or Mobile from the actual Home scroller width. Desktop remains canonical; Tablet and Mobile store geometry maps keyed by the same item IDs. Shared item data is edited once and remains consistent across breakpoints, while geometry and visibility can differ. This preserves authored freeform layouts without converting Home into a conventional responsive card grid.

## Deferred work

Further work can focus on breakpoint-specific typography/style overrides, richer template management such as rename/delete/export, multi-node path operations and Bézier handles, more sophisticated responsive interpolation, and texture-sampling shader transitions if the added GPU/CORS complexity is justified.
