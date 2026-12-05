# AI Developer Context — sykCheck

This file is designed so any AI coding model (including local models such as **Qwen3.6 via llama.cpp** as well as cloud models) can safely understand, debug, and extend **sykCheck** using repository files alone, without relying on prior chat history.

---

## 1. Project Identity & Hard Constraints

- **App:** `sykCheck` (v0.2.6) — lightweight native Windows 10/11 desktop overlay for **Path of Exile 2**.
- **Stack:** Tauri 2.12 + React 19 + TypeScript 6 (`strict: true`) + Vite 8 + Rust Edition 2024.
- **Core Scope:** Price Checker, Item Information/Parsing, Overlay Window Management, Map & Tablet Stash Regex, Settings, Auto-Updater.
- **Explicit Non-Goals:** No custom widget/visual UI editor framework, no third-party plugin runtime, no cloud AI runtime dependency, no microservices, no database.
- **Hard Security & GGG Compliance Rules:**
  - Never read game memory, inject DLLs, automate gameplay clicks, or bypass game protections.
  - All item inspection must remain user-initiated clipboard capture.
  - Never commit personal emails, private signing keys, or tokens.
  - Keep WebView CSP restrictive and Tauri 2 capabilities minimal (no Tauri v1 allowlist patterns).
  - Never fabricate PoE 2 item formats or Trade2 API fields; verify against actual code/fixtures.

---

## 2. Fast File Navigation Map

Use this map to jump directly to the right file without reading the entire repository:

| Task / Subsystem | Primary Files |
| :--- | :--- |
| Item text parsing, Unique mods, DPS, Mageblood variants | `sykCheck/src/parser/itemParser.ts`, `sykCheck/src/types/poe2.ts` |
| PoE2 Trade2 stat lookup, option stats, multi-line normalization | `sykCheck/src/services/tradeData.ts` |
| Trade2 search payload, `/fetch` mapping, search cache | `sykCheck/src/services/tradeQuery.ts` |
| Price check state, auto-search, hot-reload of `statIndex` | `sykCheck/src/hooks/usePriceCheck.ts` |
| Price check UI (header, summary, filters, mods, listing cards) | `sykCheck/src/App.tsx`, `sykCheck/src/components/{OverlayHeader,ItemSummary,FilterPanel,ModList,ListingTable}.tsx`, `sykCheck/src/services/listingHelpers.ts` |
| Stylesheets (split by feature, cascade order preserved) | `sykCheck/src/App.css`, `sykCheck/src/styles/{base-and-header,filters-and-mods,listings,map-tablet-and-marker,settings,price-check-redesign,toast-and-compact-overrides}.css` |
| Waystone & Tablet stash regex + UI | `sykCheck/src/services/{waystoneRegex,tabletRegex}.ts`, `sykCheck/src/components/{MapTabletWindow,MapCheckPanel,TabletCheckPanel}.tsx` |
| Settings persistence, hotkeys, Space/Esc close hook | `sykCheck/src/services/settingsStore.ts`, `sykCheck/src/components/{SettingsWindow,SettingsDrawer}.tsx`, `sykCheck/src/components/settings/{HotkeyInput,PriceCheckSettingsTab,DiagnosticsTab}.tsx` |
| CDN icon URL validation | `sykCheck/src/services/urlSafety.ts` |
| Rust net defense math (`No Rune`, `Q20`, local+rune+quality) | `sykCheck/src-tauri/src/parser.rs` |
| Rust Trade2 HTTP client, 2-tier static cache, listing ID validation | `sykCheck/src-tauri/src/trade_api.rs` |
| GGG dynamic rate limiter & Cloudflare 28/30 safe guard | `sykCheck/src-tauri/src/rate_limiter.rs` |
| Win32 low-level keyboard hook (`WH_KEYBOARD_LL`) | `sykCheck/src-tauri/src/key_hook.rs` |
| Win32 clipboard capture (`Ctrl+Alt+C` / `Ctrl+C`) & chat macros | `sykCheck/src-tauri/src/clipboard_capture.rs` |
| Win32 window positioning, clamped drag, `SetWinEventHook`, URL opening | `sykCheck/src-tauri/src/overlay.rs` |
| Tauri app setup, `AppState`, IPC commands, tray, `broadcast_event` | `sykCheck/src-tauri/src/lib.rs` |
| Tauri 2 config, CSP, capabilities, release workflow | `sykCheck/src-tauri/tauri.conf.json`, `sykCheck/src-tauri/capabilities/*.json`, `.github/workflows/release.yml` |

---

## 3. Critical Architectural Invariants (Do Not Break)

1. **Zero Idle CPU Overlay Design**:
   - Foreground/minimize sync uses Win32 `SetWinEventHook` (`overlay.rs`), NOT polling loops.
   - Outside-click dismissal (`lib.rs`) parks on a `Condvar` when no interactive overlay is open.
2. **`WH_KEYBOARD_LL` Non-Blocking Requirement (`key_hook.rs`)**:
   - Never call blocking `Mutex::lock()` (always `try_lock()`) or cross-process `GetWindowTextW()` inside `ll_keyboard_proc`. Doing so risks exceeding Windows `LowLevelHooksTimeout` (~300ms), which silently uninstalls the hook.
   - Modifier keys (`Ctrl`/`Shift`/`Alt`) are tracked in both `GetAsyncKeyState` and hook-stream timestamps (`GetTickCount64`) to prevent fast-combo races like `Shift+Space`.
3. **Pinned Map/Tablet Window Must Not Block PoE 2 Space/Esc**:
   - `AppState.has_closable_overlay` intentionally excludes `map_tablet` when `map_pinned == true` so PoE 2 Dodge Roll (`Space`) and menu (`Esc`) pass through untouched.
4. **Windows `cargo test` Link Invariant**:
   - Keep `src-tauri/src/models.rs` and `src-tauri/src/rate_limiter.rs` free of `tauri::` imports where practical, and avoid invoking GUI-dependent Tauri runtime calls in unit tests (prevents `comctl32.dll` v6 entrypoint errors on Windows).
5. **Cloudflare 28/30 Safe Guard (`rate_limiter.rs` & `trade_api.rs`)**:
   - Unauthenticated PoE 2 Trade API requests share a strict Cloudflare combined IP cap (~30 requests / 300s). `sykCheck` self-limits at `28/30`, fetches at most 10 listings per single `/fetch` request, caches search results for 3 minutes, and auto-searches ONLY once on initial `Ctrl+D` capture.
6. **Unique Item Parsing Invariants (`itemParser.ts` & `parser.rs`)**:
   - PoE 2 `Ctrl+Alt+C` on Unique items often includes `{ Implicit Modifier }` or `{ Rune Modifier }` headers while leaving the Unique Explicit section unheaded. Therefore `hasAnyAdvancedHeader` must **never** drop unheaded sections when `rarity === "Unique"`.
   - Unique explicit matching relies on: (a) 2–3 line multi-line template merging (`matchMultiLine`), (b) `entry.option.options` indexing (`optionId`, `optionOnly`), (c) stripping PoE 2 tags including `(mutated)`, `(sanctified)`, `(corrupted)`, `— Unscalable Value`, and standalone `(...)` reminder lines.
7. **Listing Card Mod Highlight Isolation (`ListingTable.tsx`)**:
   - `rune`, `enchant`, and `implicit` buckets are strictly isolated from affix buckets (`explicit`, `crafted`, `desecrated`, `fractured`) so searching Explicit `+1 to Level of all Spell Skills` never highlights a Rune `+1 to Level of all Spell Skills` on the same item. Exception: `Can have # additional Crafted Modifier(s)` may appear in `runeMods` on Trade2 listings.
8. **Private Source / Public Release Split**:
   - Updater endpoints in `tauri.conf.json` and `trade_api.rs` point to `https://github.com/sykkod935-rgb/sykCheck-releases`. Do not point them back to the private source repo or enable `generate_release_notes: true` in `.github/workflows/release.yml`.

---

## 4. Verification Protocol

After every change, verify with the real commands (never claim success without executing them):

```powershell
# Frontend
cd sykCheck
npm test
npm run build

# Rust (pass --offline if working without network)
cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
```

On Windows PowerShell 5.1, chain commands with `; if ($LASTEXITCODE -eq 0) { ... }` rather than `&&`.

---

## 5. Current Roadmap Status

1. **Phase 1 — Documentation & Security**: Completed (`docs/`, CSP, Tauri 2 least-privilege capabilities, IPC/URL/listing-ID/icon validation + unit tests).
2. **Phase 2 — Automated Testing & CI**: Completed (Vitest deterministic frontend test suites in `sykCheck/src/__tests__/` + Windows CI workflow `.github/workflows/ci.yml`).
3. **Phase 4A — Parser Consistency & Data Correctness**: Completed (`shared-fixtures/parser_parity.json` verified in both TS & Rust, hyphenated range extraction fix, cold-start `rustAnalysis` preservation, `mutatedMods`/`sanctifiedMods` card display & highlight).
4. **Phase 3 — Runtime Stability & Thread Safety**: Completed (main-thread window mutation dispatch, async blur debounce, dynamic `matchesDomHotkey`, unified `AppSettings` with legacy migration, bounded rotating `diagnostics.rs` log).
5. **Phase 4B — Feature Polish**: Completed (bounded exponential-backoff retry in `trade_api.rs` for transient network/5xx only, inline `Retry` button for non-429 errors, and zero-API-call client-side listing sorting in `ListingTable.tsx`).
6. **Phase 5 — Maintainability Refactoring**: Completed (`App.css` split into 7 cascade-preserving stylesheets under `src/styles/`, pure listing logic extracted to `src/services/listingHelpers.ts`, and `SettingsDrawer.tsx` split into `src/components/settings/{HotkeyInput,PriceCheckSettingsTab,DiagnosticsTab}.tsx`). All 6 roadmap phases are complete.

See `docs/KNOWN_ISSUES.md` for exact line-level debt items mapped to each phase.
