# Known Issues & Technical Debt

This document tracks verified bugs, limitations, and planned technical debt discovered through direct source inspection. Items are organized by planned remediation phase.

---

## Completed Phases

- **Phase 1 (Documentation & Security)**: Completed — `docs/`, restrictive WebView CSP, least-privilege Tauri 2 capabilities, `reqwest::Url` external URL validation, `URL` CDN icon validation, `broadcast_event` allowlist, and individual listing ID validation.
- **Phase 2 (Automated Testing & CI)**: Completed — Vitest deterministic frontend test suite (`sykCheck/src/__tests__/`) and Windows CI workflow (`.github/workflows/ci.yml` + test/clippy gates in `release.yml`).
- **Phase 4A (Parser Consistency & Data Correctness)**: Completed — shared cross-language parity fixtures (`sykCheck/shared-fixtures/parser_parity.json`) verified by both Vitest and `cargo test`, aligned Rust/TS roll-range/tag/skill parsing, fixed hyphenated range number extraction (`10-20`), preserved `rustAnalysis` (`defenses` + `hasFractured`) across cold-start metadata re-parse, and added `mutatedMods` / `sanctifiedMods` support on listing cards.
- **Phase 3 (Runtime Stability & Thread Safety)**: Completed — dispatched window show/hide/reposition mutations onto Tauri's main thread while keeping hooks/clipboard/parsers off-thread, replaced per-blur OS thread spawning with async generation-guarded debounce, replaced hardcoded `Shift+Space` DOM fallback with dynamic `matchesDomHotkey`, unified `AppSettings` (`priceCheck.item.*`) with v4/v5 migration, and added bounded rotating diagnostic logging (`src-tauri/src/diagnostics.rs`, 256 KB cap + 1 backup). Existing caches (`static_mem_cache`, 24h disk cache, `localStorage` metadata cache) were audited and intentionally retained.
- **Phase 4B (Feature Polish)**: Completed — bounded exponential-backoff retry (max 2 retries, `500ms -> 1500ms`) in `trade_api.rs` strictly for transient network errors and HTTP `500/502/503/504` (never retrying HTTP `429` or permanent `4xx`, always going through `DynamicRateLimiter`), inline **Retry** button in `ListingTable.tsx` error state (hidden on 429 cooldown errors), and zero-API-call client-side listing sort (`Price`, `iLvl`, `Q%`, `Listed`, plus contextual `DPS`/`Def` chips).
- **Phase 5 (Maintainability Refactoring)**: Completed — split monolithic `App.css` (~3,493 lines) into 7 cascade-preserving stylesheets under `sykCheck/src/styles/` (verified byte-identical production CSS bundle), extracted pure listing logic (`sortListings`, `buildSearchedModMatcher`, `isModMatchedBySearch`, `isRateLimitError`, currency/time helpers) from `ListingTable.tsx` into `sykCheck/src/services/listingHelpers.ts`, and extracted `HotkeyInput`, `PriceCheckSettingsTab`, and `DiagnosticsTab` from `SettingsDrawer.tsx` into `sykCheck/src/components/settings/`. Core parser/Win32/rate-limiter modules (`itemParser.ts`, `parser.rs`, `overlay.rs`, `rate_limiter.rs`, `lib.rs`) were intentionally preserved untouched to avoid unnecessary churn on sensitive invariants.

---

## Remaining Notes & Future Maintenance

- Core backend/parser files (`lib.rs`, `itemParser.ts`, `overlay.rs`, `rate_limiter.rs`, `parser.rs`) remain cohesive single modules by design; only split further if a concrete new feature or bug fix warrants isolating a sub-module.

---

## Operational Notes

- **Windows UIPI**: If Path of Exile 2 runs as Administrator while `sykCheck` runs as a standard user, Windows UIPI blocks `WH_KEYBOARD_LL` and `SendInput`. Settings displays a warning (`poe2_uipi_warning`) when detected.
- **Fullscreen Mode**: Path of Exile 2 must run in **Windowed Fullscreen** or **Windowed** mode for transparent Win32 overlays to render on top of the game.
