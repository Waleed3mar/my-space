# My Space - Current Project Analysis

Analysis baseline: 2026-09-02.

This folder records durable knowledge about the project as it exists today. It is intentionally decision-oriented: preserve current product semantics first, then use future requirements to decide what should be kept, refactored, or rebuilt.

## Current understanding

My Space is a local-first media workspace packaged as an Electron desktop app. A React/Vite frontend talks to a FastAPI backend over HTTP/WebSockets, with SQLite as the local catalog/configuration store. The product has grown beyond a gallery into a collection of related tools: media browsing/organization, automation rules, mod installation, creative-session capture, video segment downloading, characters, configurable dashboards/backgrounds, maintenance tools, and a Chrome integration extension.

The current UI is cohesive enough to be treated as a real product, not a throwaway prototype. The most valuable asset in this repository is the accumulated product behavior: interaction patterns, organization concepts, and workflows should be preserved even where implementation quality is weak.

## Reference files

- `package-roadmap.md` - the agreed eight-package work order, current package status, and cross-cutting mobile/sync constraints.
- `architecture.md` - runtime architecture, startup flow, data ownership, media pipeline.
- `product-surface.md` - implemented product areas and feature semantics worth preserving.
- `technical-debt.md` - confirmed bugs, structural risks, legacy/prototype areas, future refactor candidates.
- `development-notes.md` - safe run/test baseline and rules for future work on this legacy codebase.
- `mobile-sync-architecture.md` - future local-first PC/tablet synchronization and capability-routing direction.

## Current technical judgment

The codebase is extendable. A full rebuild is not justified by the current evidence. Several foundations need targeted cleanup before major expansion: backend route ownership, SQLite path/schema management, large backend/frontend modules, and deployment/runtime path assumptions.

No broad production refactor was performed during this analysis phase. The project already runs sufficiently for inspection, so live user data was left untouched.
