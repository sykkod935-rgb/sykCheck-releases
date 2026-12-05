# sykCheck Architecture

**Version:** 0.2.6  
**Target Platform:** Windows 10/11 (primary), with non-Windows fallback stubs for compilation portability.  
**Architecture Style:** Modular Monolith (Tauri 2 + React 19 + TypeScript 6 + Vite 8 + Rust Edition 2024).

---

## 1. High-Level System Overview

```text
Path of Exile 2 (Windowed / Borderless Fullscreen)
  │
  │ User presses hotkey (e.g. Ctrl+D / Alt+M / Shift+Space)
  ▼
┌─────────────────────────────────────────────────────────────┐
│ Rust Backend (sykCheck/src-tauri/src/)                      │
│                                                             │
│  key_hook.rs        WH_KEYBOARD_LL (non-blocking thread)    │
│  clipboard_capture  Win32 SendInput Ctrl+Alt+C / Ctrl+C     │
│  overlay.rs         Win32 HWND positioning, clamped drag,   │
│                     SetWinEventHook foreground sync (0% CPU)│
│  parser.rs          PoE2 net defenses + affix grouping      │
│  trade_api.rs       reqwest keep-alive HTTP + 2-tier cache  │
│  rate_limiter.rs    GGG header sync + 28/30 CF safe guard   │
│  lib.rs             AppState, IPC commands, tray, lifecycle │
└──────────────────────────┬──────────────────────────────────┘
                           │ Tauri 2 IPC (invoke / events)
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ 5 Tauri WebView2 Windows (per-window React.lazy bundles)    │
│                                                             │
│  main        Price Check overlay (App.tsx, usePriceCheck)   │
│  map_tablet  Waystone & Tablet stash regex + Pin On Top     │
│  settings    Settings, hotkeys, diagnostics, auto-update    │
│  toast       Click-through startup / game-linked toast      │
│  highlight   Click-through item cursor highlight ring       │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. Responsibility Boundaries

### Frontend (`sykCheck/src/`)
- **Entry & Code Splitting (`src/main.tsx`)**: Inspects `?mode=` query param and lazy-loads only the bundle needed for each window (`App`, `MapTabletWindow`, `SettingsWindow`, `ToastWindow`, or inline `ItemHighlightOverlay`).
- **Price Check State (`src/hooks/usePriceCheck.ts`)**: Coordinates clipboard item capture events, metadata sync (`StatIndex` + base types), filter state, debounced initial-only search, pagination (`Load +10`), and cooldown banner countdown.
- **Item Parsing & Stat Matching (`src/parser/itemParser.ts`, `src/services/tradeData.ts`)**:
  - Parses PoE 2 `Ctrl+Alt+C` (advanced descriptions) and `Ctrl+C` (plain) item text.
  - Supports Normal, Magic (resolving base type against Trade2 `items` list), Rare, Unique (multi-line explicit mods, `option.options` mods, Mageblood Legacy variants), Skill Gems, and Currency.
  - Matches modifiers against `/api/trade2/data/stats` via a two-tier `StatIndex` (exact template + literal option map, falling back to loose singular/plural/polarity matching).
- **Trade Queries & Listings (`src/services/tradeQuery.ts`, `src/services/listingHelpers.ts`)**: Builds Trade2 search JSON, caches identical searches for 3 minutes in memory (max 80 entries), deduplicates in-flight searches, parses `/fetch` results (including `extended.mods` and `extended.hashes` across top and bottom mod groups), computes min/median price summaries, and provides pure client-side listing sorting, searched-mod highlight matching, and rate-limit error detection.
- **Modular Stylesheets (`src/App.css`, `src/styles/*.css`)**: `App.css` imports 7 focused subsystem stylesheets in exact cascade order (`base-and-header`, `filters-and-mods`, `listings`, `map-tablet-and-marker`, `settings`, `price-check-redesign`, `toast-and-compact-overrides`) so Vite compiles an identical single CSS bundle while keeping each area small and easy to edit.
- **Settings UI (`src/components/SettingsDrawer.tsx`, `src/components/settings/`)**: Modular settings drawer with extracted `HotkeyInput`, `PriceCheckSettingsTab`, and `DiagnosticsTab` sub-components.
- **Map & Tablet Tools (`src/services/waystoneRegex.ts`, `src/services/tabletRegex.ts`)**: Generates compact PoE 2 stash search regex strings from static token definitions in `src/data/waystone.en.json` and `src/data/tablet.en.json`.
- **Settings & Shared Window Hooks (`src/services/settingsStore.ts`)**: Persists `AppSettings` in `localStorage` (`poe2_overlay_settings_v6`), syncs settings to Rust, broadcasts cross-window updates, and manages Space/Esc close + input-focus tracking.
- **URL Safety (`src/services/urlSafety.ts`)**: Validates and normalizes PoE CDN icon URLs (`https://poecdn.com` / `https://*.poecdn.com`) via the standard `URL` parser.

### Rust Backend (`sykCheck/src-tauri/src/`)
- **`lib.rs`**: Owns `AppState`, tray menu, window show/hide coordination, outside-click watcher (parked on `Condvar` for 0% idle CPU when no interactive overlay is open), and all `#[tauri::command]` handlers.
- **`key_hook.rs`**: Dedicated message-pump thread hosting `WH_KEYBOARD_LL`. Never calls blocking locks (`try_lock` only) or cross-process `WM_GETTEXT` so Windows `LowLevelHooksTimeout` never uninstalls the hook. Tracks modifier timestamps (`GetTickCount64`) and suppresses key auto-repeat while auto-recovering missed `WM_KEYUP` states.
- **`overlay.rs`**: Win32 window detection (`POEWindowClass` / `pathofexile*.exe`), UIPI elevation detection, Aero Snap removal (`WS_MAXIMIZEBOX`), clamped drag loop, selective `HWND_TOPMOST` Z-order maintenance, `SetWinEventHook` foreground/minimize sync, and validated `ShellExecuteW` browser opening.
- **`clipboard_capture.rs`**: Global clipboard mutex, Win32 `GetClipboardSequenceNumber()` polling, `SendInput` (`Ctrl+Alt+C` with `Ctrl+C` fallback, restoring previous clipboard contents), and chat macro delivery.
- **`parser.rs`**: Computes exact PoE 2 net defenses (`floor((Base + Flat_Local) * (1 + (%Local + %Rune) / 100) * (1 + Quality / 100))`), plus `Q20` and `No Rune` projections.
- **`trade_api.rs` & `rate_limiter.rs`**: Shared `reqwest::Client` with keep-alive pooling, two-tier static metadata cache (in-memory `Arc<Value>` + 24h JSON files under `app_cache_dir/trade2-static/`), GGG response-header rate-limit tracking (`X-Rate-Limit-*`), HTTP 429 / `Retry-After` handling, Cloudflare Guest IP combined 28/30 per 300s safety cap, and GitHub Releases API fallback check.
- **`models.rs`**: Pure Serde DTOs with zero `tauri::` dependency so `cargo test` runs cleanly without Windows `comctl32.dll` v6 entrypoint issues.

---

## 3. Tauri Windows & IPC Contracts

### Windows (`sykCheck/src-tauri/tauri.conf.json`)
| Window Label | URL Mode | Interactive | Click-Through | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `main` | default | Yes | No | Price Check overlay, auto-positioned beside inventory |
| `map_tablet` | `?mode=map_tablet` | Yes | No | Waystone & Tablet regex, supports Pin On Top |
| `settings` | `?mode=settings` | Yes | No | Centered settings modal; restores prior overlays on close |
| `toast` | `?mode=toast` | No | Yes | Bottom-right status notifications |
| `highlight` | `?mode=highlight` | No | Yes | 68×68 ring around inspected item cursor position |

### Allowed Frontend-to-Frontend Broadcast Events (`broadcast_event`)
`broadcast_event` enforces a strict allowlist in `src-tauri/src/lib.rs`:
- `poe2:settings-updated`
- `poe2:meta-summary`
- `poe2:test-item`
- `poe2:read-clipboard`
- `poe2:refresh-metadata`
- `poe2:clear-cache`

### Backend-Emitted Events
- `poe2:item-captured` (Rust → `main`)
- `poe2:capture-error` (Rust → `main`)
- `poe2:game-status` (Rust → `main`)
- `rate-limit-status` (Rust → `main`)
- `sykcheck:toast` (Rust → `toast`)

---

## 4. Security Model

- **Zero Game Intrusion**: No process memory reading, no DLL injection, no automated gameplay clicking. All item inspection uses user-initiated clipboard capture (`Ctrl+Alt+C` / `Ctrl+C`).
- **WebView CSP (`tauri.conf.json`)**: Restrictive production CSP allowing `'self'` scripts/fonts, `'self' 'unsafe-inline'` styles (required for React `style={{ zoom }}`), `'self' data: https://web.poecdn.com https://*.poecdn.com` images, and `'self' ipc: http://ipc.localhost` IPC connections, with `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`.
- **Tauri 2 Least-Privilege Capabilities (`src-tauri/capabilities/`)**:
  - `default.json` (`main`, `map_tablet`, `settings`, `toast`): `core:event:allow-listen`, `core:event:allow-unlisten`
  - `interactive.json` (`main`, `map_tablet`, `settings`): `core:window:allow-start-resize-dragging`
  - `updater.json` (`main`, `settings`): `updater:default`, `core:resources:default`, `process:allow-restart`
  - `highlight`: no capabilities granted.
- **External URL & Input Validation**:
  - `open_external_url` validates URLs via `reqwest::Url` (strict `https`, no credentials, no custom port, exact allowlisted hosts: `pathofexile.com`, `www.pathofexile.com`, `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`).
  - `fetch_listings` validates every listing ID and `query_id` individually as safe ASCII tokens (`[A-Za-z0-9_-]{1,128}`).
  - Item/currency icon URLs from untrusted Trade API responses are validated via `sanitizePoeCdnIconUrl()` using the standard `URL` parser (`https://poecdn.com` / `https://*.poecdn.com`).
- **Auto-Update Distribution**: Releases are built from private source CI and published exclusively to the public repository `sykkod935-rgb/sykCheck-releases` (`latest.json`, signed `*-setup.exe`, `.sig`, portable `sykCheck.exe`) without exposing source code or personal metadata.
