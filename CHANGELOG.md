# Changelog

## v0.2.8 (2026-12-04)

### Features & Bug Fixes
- **Ring & Amulet Catalyst Quality Support**: Parsed `Quality (XXX Modifiers): +XX%` in both TypeScript and Rust parsers, displayed `Q (<Catalyst>): +XX%` pills (up to `50%` for Breach Rings), extracted Catalyst Quality on Trade2 market listings (`Q%` column and detached hover cards), and automatically applied active Catalyst Quality to matching `Ctrl+Alt+C` mods and Pseudo totals so values match the in-game tooltip (without double-scaling plain `Ctrl+C`).
- **Full `@20%Q` / `@40%Q` Quality Projection Engine**: Added `qualityProjection.ts` and `catalystQuality.ts` with `Q 20%` (and `Q 40%` for Breach Rings) + Catalyst selector on modifiable Rings & Amulets, `@20%Q` projection for Sceptre Spirit and Runic Ward, plus updated weapon `pDPS`/`minPDps` and flat defense fallbacks.
- **Rite of Passage (Golden Charm) Fix**: Stopped auto-selecting the innate `15% increased Rarity of Items found` line on Rite of Passage while keeping `Possessed by Spirit of the ...` auto-selected and switchable.

## v0.2.7 (2026-12-03)

### Features & UI Revamp
- **Detached Sliding Min/Max Window (`mod_bounds`)**: Moved mod min/max roll inputs into a compact external drawer on the left of Price Check with 1-to-1 pixel alignment matching `ModList` order, auto-opening on numeric-mod captures, and a right-side external toggle arrow (`▶`/`◀`) with smooth slide-in/slide-out animation.
- **GitHub-Hosted PoE 2 Patch Data Pack (`poe2-patch-data.json`)**: Added a zero-cost dynamic patch data updater (`fetch_patch_data_pack`) with 24h disk cache, strict schema validation, and offline fallback so Waystone/Tablet regex mods, extra Bulk Currency tags, and Mageblood Legacy variants can be updated for new PoE 2 patches without rebuilding `.exe`.
- **Standalone Settings & Map/Tablet Outside PoE 2**: Allowed `Settings` and `Map & Tablet` windows to open even when Path of Exile 2 is not running, move freely across monitors, open centered on the active cursor monitor, and persist `Map & Tablet` window position (`map_position.json`).
- **Official 5 PoE 2 Trade Statuses & Centered Mod Layout**: Updated Trade Status selector to all 5 official PoE 2 options (`Instant Buyout and In Person`, `Instant Buyout`, `In Person (Online in League)`, `In Person (Online)`, `Any`), centered modifier rows symmetrically, moved `Pseudo` mods above Prefix/Suffix, and positioned the startup status toast at bottom-center across all resolutions.
- **Item Status Mods & Unique Improvements**: Replaced bottom Corrupted/Fractured/Sanctified pills with clickable status mod rows shown only when present on the item, stopped auto-selecting non-numeric mods on non-Mageblood Uniques, removed duplicate mod merging, made Mageblood Legacy selectors frameless, and added frameless Azmeri Spirit variant switching for *Rite of Passage* Golden Charm.

### Reliability & Documentation
- **Metadata Sync Resilience & Trade2 Token Fix**: Added stale disk/localStorage cache fallback on live metadata fetch failures, made `/data/static` icon fetch non-fatal, surfaced real sync error messages, and relaxed `query_id` validation up to 4096 safe token characters (omitting `?query=` when empty).
- **Thai UI Comments & Guides**: Added concise Thai comments to core UI components plus [UI_GUIDE_TH.md](docs/UI_GUIDE_TH.md) and [PATCH_DATA_UPDATE_TH.md](docs/PATCH_DATA_UPDATE_TH.md).

## v0.2.6 (2026-12-01)

### Features & Improvements
- **EE2-Grade Trade2 Rate Limiter & Cookie Persistence**: Rewrote `rate_limiter.rs` with per-tier sliding windows, `+2s` server-clock desync buffer, fail-fast (`>5s`) protection against GGG 120s/300s/600s penalty bans, dedicated `Exchange` bucket, and persistent Cloudflare session cookie handling (`__cf_bm`) in `trade_api.rs`.
- **poe.ninja Instant Pricing & Bulk Exchange**: Added live PoE 2 `poe.ninja` exchange rates (`1 Div ≈ X ex`), compact single-line `Estimated Value` bar with stack total, underlined short `poe.ninja` link, and Trade2 `/api/trade2/exchange` Bulk Stock table.
- **Detached Hover Listing Card Window (`listing_card`)**: Replaced inline click-to-expand cards with a separate floating item-card window triggered on row hover; hold `Alt` to reveal `Pin` (locks & drags card), with full Alt-Tab game-lock sync and 0% idle CPU.
- **Official In-Game PoE 2 Sprites & Socket Display**: Added official in-game `Runeforged` headers, `Desecrated` header orb, and official socket/socketed augment sprites (`Rune`, `Soul Core`, `Idol/Talisman`) on listing cards (filtering out innate Granted Skill gems), plus `No-AS DPS` and `No Rune Def` summaries.
- **Persistent Window Sizing & UI Polish**: Saved user-resized overlay dimensions across toggles and restarts (`window_sizes.json`), split item status filters into 3 independent toggles (`CORRUPTED`, `FRACTURED`, `SANCTIFIED`), matched in-game mod colors & Desecrated row tint, removed Unique `ROLL %` and bottom league pill, aligned Mageblood's 4 Legacy mods onto 4 separate lines, and fixed Golden Charm (`Rite of Passage`) property parsing.

## v0.2.5 (2026-11-29)

### Features & Bug Fixes
- **Full Crafted Mod Support**: Added dedicated `CRAFTED` section and `CRAFT` badge styling (`#b8dcff`) in `ModList` and `ListingCard`, auto-selection for plain `Ctrl+C` crafted/desecrated mods, and `craftedMods` + `extended.mods/hashes.crafted` parsing from PoE 2 Trade API.
- **Searched Mod Highlighting in Listing Cards**: Highlights every searched modifier directly inside expanded market listing cards with a crisp gold accent, using both Trade2 `extended.hashes` (`statId` + suffix matching across affix pools) and loose/singular-plural normalization.
- **Accurate Rune vs Explicit Highlight Separation**: Strictly separates `rune`, `enchant`, and `implicit` highlight buckets from affix buckets (`explicit` / `crafted` / `desecrated` / `fractured`), while properly matching `Can have # additional Crafted Modifier(s)` across both rune and affix sections.

## v0.2.4 (2026-11-29)

### Bug Fixes & Features
- **Fix Unique Explicit Mod Selection**: Fixed Unique items with `{ Implicit/Rune Modifier }` headers skipping unheaded explicit sections, added multi-line Unique explicit mod merging (2–3 line templates), added Trade2 `option.options` stat matching & query support (e.g. *Megalomaniac*, *Controlled Metamorphosis*, *Prism of Belief*, *Against the Darkness*, *From Nothing*), improved singular/plural/polarity/tag normalization (`(mutated)`, `(sanctified)`, `(corrupted)`, `— Unscalable Value`), and added cold-start metadata re-parsing.
- **Weapon No-Attack-Speed DPS & Armour No-Rune Defense**: Added separated Avg Hit / Base-AS (`NoAS`) DPS display for weapons and `No Rune` (+ `Q20`) defense calculations for armours in `ItemSummary`.
- **League & Rarity Indicators**: Added active Price Check League indicator at bottom-right and color-coded item rarity badge (`Normal` / `Magic` / `Rare` / `Unique`) at top-right of the header.
- **Public Releases Auto-Update Channel**: Dedicated `sykCheck-releases` public repository for signed releases & `latest.json` auto-updates without exposing private source code or personal metadata.

## v0.2.3 (2026-11-29)

### UI Polish
- **Unified Corrupted & Fractured Filter Buttons**: Styled `Corrupted` and `Fractured` filter chips identically in neutral (`Any`) and `No` states, highlighting only when active (`Yes`) or when the item has the property.
- **Improved Font Readability**: Increased font sizes slightly across modifiers (`12.5px`), `min`/`max` bound inputs (`12px`), filter chips, defense pills, and market listing rows, and hid browser number spin-buttons for cleaner input boxes.

## v0.2.2 (2026-11-29)

### Bug Fixes & Reliability
- **Fix Check Update (`Settings → About`)**: Display real app version (`v0.2.2`), add GitHub Releases API fallback (`check_github_update`) when signed `latest.json` is unavailable, include both `windows-x86_64` and `windows-x86_64-nsis` in `latest.json`, and publish releases as `Latest` (`prerelease: false`, `make_latest: true`) so `/releases/latest/download/latest.json` always resolves for 1-click Auto-Update.
- **Fix `Shift + Spacebar` Settings Toggle**: Track modifier states directly in `WH_KEYBOARD_LL` alongside `GetAsyncKeyState`, auto-recover missed `WM_KEYUP` locks, recognize WebView2 child/dropdown HWNDs via `GetAncestor`, run overlay toggles on Tauri's main UI thread, add 450ms open-grace against transient foreground events, and add a DOM `Shift + Spacebar` close fallback inside Settings.

## v0.2.0 (2026-11-28)

### Highlights & Performance
- **Clean Modular Architecture**: Split Rust backend into `models.rs`, `parser.rs`, `trade_api.rs`, `rate_limiter.rs`, and `overlay.rs`, and Frontend into `hooks/` (`usePriceCheck`, `useUpdater`) and memoized `components/` (`OverlayHeader`, `ItemSummary`, `ModList`, `FilterPanel`, `ListingTable`).
- **Zero Background Polling (0% Idle CPU)**: Replaced periodic polling loops with Win32 `SetWinEventHook` for game focus/minimize sync and a `Condvar`-parked outside-click watcher.
- **Lower RAM & GPU Footprint**: Added in-memory `Arc<Value>` static dictionary cache in Rust, per-window `React.lazy` code splitting in `main.tsx`, `React.memo` on heavy overlay components, CSS layout/paint containment, and size-optimized Rust `[profile.release]` (`opt-level = "s"`, `lto = true`, `strip = true`).

### Trade API & Rate-Limit Protection
- **Anti-Cloudflare Safe Guard (28/30 per 5 min)**: Added sliding-window combined `search + fetch` budget guard, clean User-Agent, persistent keep-alive pooling, 3-minute search cache, and 10-item single `/fetch` cap without requiring PoE login.
- **Initial-Only Auto-Search**: Auto-searches only once on initial `Ctrl+D` item capture; editing mods, bounds, corrupted/fractured, level, or quality marks **Search Market •** instead of firing redundant requests.

### UI & Item Parsing Improvements
- **Magic Base Type & Unique Full Name**: Resolves exact Base Types on Magic items using official PoE2 item data and displays full Unique item names in the header.
- **Skill Gem Price Check UI**: Clean 3-card **LEVEL / QUALITY / CORRUPTED** filter layout with Vaal Orb & Fracturing Orb icons.
- **Map & Tablet Window**: Color-coded 8-category Tablet highlights, fixed Waystone Avoid regex (`!"..."`), and **Pin On Top** toggle (without blocking PoE2 `Space`/`Esc`).
- **Window Alignment & Branding**: Flush-top Price Check & Settings overlays, game-only overlay behavior, Vaal Orb `.exe` icon, and bottom-left app icon across all windows.
- **GitHub Auto-Update Pipeline**: Updated `.github/workflows/release.yml` to run `cargo test` and auto-generate `latest.json` for Tauri v2 Updater.
