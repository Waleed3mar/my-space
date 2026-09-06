# My Space Visual System

This note defines the reusable visual language for new My Space UI. The goal is one coherent system across the existing themes, with an Apple-like sense of layering and restraint while preserving the richer neon/cyberpunk personality of the product.

## Core rule

New UI should reuse shared theme and `--ui-*` tokens before introducing component-specific raw colors, shadows, radii, or motion values. A component may define a local accent variable when it needs its own identity, but its surfaces, typography contrast, borders, motion, and spacing should still come from the shared system.

The first reference implementation is the Activity Center in `frontend/src/components/GlobalStatusBar.jsx` and its styles in `frontend/src/index.css`.

## Theme relationship

The visual system sits on top of the existing theme tokens such as `--t-bg-root`, `--t-bg-elevated`, `--t-border`, `--t-text-primary`, and `--t-accent`. This keeps `dark_default`, `apple_glass`, `white_default`, and future themes compatible with the same components.

Use the `--ui-*` layer for component work instead of reaching directly into one theme whenever possible.

## Shared surfaces

- `--ui-surface-bar`: persistent rails and bottom-bar surfaces.
- `--ui-surface-drawer`: expanded drawers and strong layered surfaces.
- `--ui-surface-raised`: raised cards, controls, and active states.
- `--ui-surface-soft`: low-emphasis cards and secondary panels.
- `--ui-hairline`: quiet separators.
- `--ui-stroke`: normal component borders.

Surface hierarchy should communicate depth before borders do. Prefer subtle transparency, blur, color mixing, and one restrained stroke over stacking several borders around the same element.

## Typography and contrast

- `--ui-text`: primary readable content.
- `--ui-text-secondary`: labels and supporting text.
- `--ui-text-muted`: metadata and passive status.

Small uppercase eyebrow labels are acceptable for system areas such as Operations or Information, but primary user-facing content should remain easy to scan and should not depend on uppercase styling for hierarchy.

## Semantic colors

- `--ui-info`: informational/system state.
- `--ui-success`: successful completion.
- `--ui-warning`: recoverable issue or partial completion.
- `--ui-error`: failed operation.
- `--ui-critical`: critical failure or high-priority state.
- `--ui-notification`: notification identity.
- `--ui-operation`: active work / task identity.

Semantic color should communicate meaning through accents, small markers, glow, and focus states. Avoid filling large surfaces with saturated semantic colors unless the state is exceptional.

## Radius and shape language

- `--ui-radius-xs`: tiny controls/details.
- `--ui-radius-sm`: compact buttons and small panels.
- `--ui-radius-md`: notification rows and regular cards.
- `--ui-radius-lg`: major cards and grouped panels.
- `--ui-radius-xl`: large floating surfaces.
- `--ui-radius-pill`: pills, status controls, counters, and compact transport controls.

Controls that live together should share one shape family. Do not mix sharp rectangular controls with pill/circular controls in the same cluster unless the difference conveys a real interaction difference.

## Shadows and depth

- `--ui-shadow-raised`: cards and compact floating elements.
- `--ui-shadow-floating`: large drawers and strong overlays.

The design should feel layered, not boxed-in. Use one shadow and one stroke for a raised element instead of multiple decorative borders.

## Motion

- `--ui-motion-fast`: hover, focus, icon, and compact control feedback.
- `--ui-motion-standard`: drawers, cards, and state transitions.
- `--ui-ease`: shared easing curve.

Motion must explain state change. Avoid positional reflow animations for dense Gallery layout changes because they can create avoidable work and visible lag. Prefer opacity, transform, and focused micro-interactions. Respect the existing animation-disable setting.

## Activity Center reference model

The Activity Center is the first system-level application of this visual language.

It has four drawers with distinct accents but shared structure:

- Summary: main app accent.
- Notifications: `--ui-notification`.
- Operations: `--ui-operation`.
- Information: `--ui-info`.

Each drawer may have its own background accent, actions, and content density, while retaining the same header grammar, surfaces, radii, text contrast, and button treatment.

The collapsed bar has two independent live lanes:

- Operations remain visible as durable work state.
- Notifications temporarily appear in the bar, then collapse back to the `N` control.

Normal notifications auto-hide after about three seconds. Hover pauses the remaining display time and resumes from that remaining time when the pointer leaves. Critical/action/error states may remain until dismissed or acted on.

Notification history keeps the newest 50 items, newest first.

## Interaction rules for system UI

- One logical bulk user action should produce one confirmation and one operation identity.
- Child-item progress belongs inside the operation details rather than spawning repeated dialogs.
- Technical logs belong under Information/System or job detail, not as the primary user-facing status channel.
- Persistent operations and transient notifications must coexist without hiding one another.
- A button cluster should use one coherent icon/button treatment.
- Drawer/button clicks must not accidentally trigger the parent bar action.

## Guidance for future components

Before adding new component-specific styling:

1. Reuse an existing `--ui-*` token.
2. Reuse an existing surface/card/button pattern when the interaction is equivalent.
3. Add a local accent variable only when the component needs a clear identity.
4. Add a new global token only when the value is useful in multiple areas.
5. Keep raw hardcoded visual values limited to genuinely local geometry or one-off artwork.

This document is intentionally a foundation rather than a final brand manual. Package 7 can expand it into the full Home/Visual Experience system without forcing current functional packages to wait for that redesign.
