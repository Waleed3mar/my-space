# Stash Scrapers -> My Space Metadata Plugins

## Why this exists

My Space needs character metadata providers without coupling the Character model to one website, API, browser extension, or desktop-only implementation. The first adapter deliberately targets Stash CommunityScrapers because the local Stash source already provides a mature package format and a large provider ecosystem.

The goal is compatibility at the provider boundary, not copying Stash's application architecture. My Space keeps its own normalized Character metadata contract and its own external identities.

## Stash source inspected locally

The reference source is `_EX/stash-latest_develop`.

- `pkg/scraper/definition.go`: YAML definitions, `performerByName`, `performerByFragment`, `performerByURL`, action/script/scraper declarations, driver options.
- `pkg/scraper/scraper.go`: scraper capabilities and NAME / FRAGMENT / URL invocation types.
- `pkg/scraper/mapped_config.go`: mapped field extraction and post-processing.
- `pkg/scraper/mapped_result.go`: conversion from mapped results to performer fields.
- `pkg/scraper/performer.go`: performer input contract.
- `graphql/schema/types/scraper.graphql` and `scraped-performer.graphql`: public scraper and performer result shapes.
- `ui/v2.5/src/components/Settings/ScraperPackageManager.tsx`: package-management UX.
- `ui/v2.5/src/components/Performers/PerformerDetails/PerformerScrapeDialog.tsx`: current-versus-incoming field selection.
- `ui/v2.5/src/docs/en/Manual/Scraping.md` and `ScraperDevelopment.md`: CommunityScrapers indexes and scraper format.

## My Space plugin boundary

Runtime plugins live under `backend/plugin_data/` and are intentionally ignored by Git. The database stores installation state in `plugin_installations`.

The generated My Space manifest declares:

- stable plugin id (`stash-community.<package-id>`), name and version;
- plugin category (`metadata.scraper` for this first slice);
- provider adapter type (`stash-community`);
- capabilities such as `character.metadata.search` and `character.metadata.lookup`;
- permissions such as `network` and `execute-script`;
- CommunityScrapers source, package id, source index and verified SHA-256.

This shape is deliberately generic enough for future plugin categories, while scraper execution stays behind a metadata-provider interface.

## Community package installation

The backend reads the official stable/develop package index, downloads the package, verifies the index SHA-256, rejects unsafe ZIP paths, installs declared package dependencies, then writes the My Space wrapper manifest.

Supported Stash performer action types are now:

- `scrapeJson` for performer name search and URL lookup;
- `scrapeXPath` for performer name search and URL lookup, including common selectors, fixed values, concat/split, cookies/headers, and the common mapped post-process operations used by CommunityScrapers;
- `script` for performer name search and URL lookup, with `execute-script` surfaced as a plugin permission.

The package manager exposes the complete CommunityScrapers develop catalog with pagination instead of truncating the list at 200 packages. Installed packages are inspected to record their Stash content types, per-capability action types, driver requirements, post-processing features, and compatibility status.

Browser-backed driver features such as `useCDP`, `useSurf` and scripted clicks, Stash-to-Stash actions, and JavaScript post-processing are still reported as compatibility blockers. My Space stops with an explicit provider error when execution requires one of those features instead of silently returning incomplete metadata.

## Normalized Character candidate

Provider output is converted into a My Space candidate before the Character UI sees it. The candidate contains provider identity, external id, source URL, name, aliases, gender, dates, country, appearance fields, biography/details, image URLs, and the raw provider payload.

The Character importer can create a new Character or update an existing one. The selected external identity is stored in `character_external_identities`, so later refreshes can target the matched provider identity instead of relying on another name search.

Provider-specific fields that are useful but do not yet have first-class Character columns are stored in `custom_fields`. This keeps the first integration compatible with the planned Data & Fields / Schema Studio work rather than growing hard-coded Character columns for every provider.

## UI flow

Characters now expose `Search Metadata`, and an open Character can launch the same browser in update mode.

The browser provides:

1. provider selection;
2. name search or supported profile-URL lookup;
3. result selection and detail fetch;
4. remote image preview;
5. `Current <-> Incoming` field selection;
6. raw provider payload inspection;
7. create Character or apply selected fields.

Settings now includes a Plugins page for installed plugins, enable/disable state, capabilities, content types, compatibility information, permissions, and paginated browsing/search across the full CommunityScrapers catalog.

## Live verification performed

`WikiData` was installed from the current CommunityScrapers develop index and its checksum was verified. A URL lookup for Wikidata entity `Q2263` returned a normalized Tom Hanks profile including name, birth date, country, gender, image URL and source identity.

The same result was imported into an isolated temporary My Space database. It created Character id `1`, saved metadata into `custom_fields`, and persisted external identity `stash-community.WikiData / Q2263`. The temporary database was deleted after the test.

`IMDB` was also installed with its declared `py_common` dependency and reached its CommunityScraper script successfully. IMDb presented its current AWS WAF challenge; the CommunityScraper then attempted its documented FlareSolverr fallback on `localhost:8191`. No FlareSolverr service was running, so that provider test stopped at the external dependency. This is surfaced as a provider error rather than silently falling back to fabricated data.

One Stash-specific limitation is worth keeping visible: individual CommunityScrapers define their own search scope. For example, the current Stash Wikidata package has a performer-category name query, while direct supported Wikidata profile URLs can still resolve general public figures. My Space does not silently rewrite a CommunityScraper's source query.

## Next extensions

- first-class field mapping policies (`fill if empty`, `replace`, `merge`, `ask`, `never overwrite`);
- source priority and refresh history;
- image download/import policy instead of remote-preview-only artwork;
- browser-backed CDP/click adapters and JavaScript post-processing parity;
- plugin logs, update availability and uninstall;
- Schema Studio mappings between provider fields and user-defined fields;
- additional plugin categories such as capture adapters and job processors.
