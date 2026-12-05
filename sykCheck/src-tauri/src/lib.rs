mod clipboard_capture;
mod diagnostics;
mod key_hook;
mod models;
mod overlay;
mod parser;
mod rate_limiter;
mod trade_api;

use key_hook::{parse_hotkey_string, HookAction, HookBinding, HookContext};
use models::{
    CaptureErrorEvent, CapturedItemEvent, ChatCommandConfig, GameStatusEvent, GithubUpdateCheck,
    HotkeyBundleConfig, HotkeyDebugInfo, PolicyStatus, RustItemAnalysis, ToastEventPayload,
};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Condvar, Mutex,
};
use std::time::{Duration, Instant};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalSize, State,
};
use trade_api::TradeClient;

pub struct AppState {
    pub trade: TradeClient,
    pub only_in_game: Arc<AtomicBool>,
    pub poe2_or_overlay_active: Arc<AtomicBool>,
    pub any_overlay_visible: Arc<AtomicBool>,
    /// True only when at least one Space/Esc-closable overlay is visible (excludes pinned map_tablet
    /// so Spacebar Dodge Roll & Esc in PoE 2 are never swallowed while Map/Tablet is pinned!).
    pub has_closable_overlay: Arc<AtomicBool>,
    pub typing_in_input: Arc<AtomicBool>,
    pub hook_paused: Arc<AtomicBool>,
    pub hook_installed: Arc<AtomicBool>,
    pub capturing_clipboard: Arc<AtomicBool>,
    pub user_released_lctrl: Arc<AtomicBool>,
    pub last_hotkey_event: Arc<Mutex<String>>,
    pub is_capturing: Arc<AtomicBool>,
    pub is_sending_chat: Arc<AtomicBool>,
    pub lock_to_game: AtomicBool,
    pub auto_hide_on_blur: AtomicBool,
    pub restore_clipboard: AtomicBool,
    pub is_dragging: Arc<AtomicBool>,
    pub user_wants_main_visible: AtomicBool,
    pub user_wants_map_visible: AtomicBool,
    pub map_pinned: AtomicBool,
    pub listing_card_pinned: AtomicBool,
    pub listing_card_hide_seq: AtomicU64,
    pub mod_bounds_open: AtomicBool,
    pub restore_main_after_settings: AtomicBool,
    pub restore_map_after_settings: AtomicBool,
    pub has_positioned_main: AtomicBool,
    pub has_positioned_map: AtomicBool,
    pub has_positioned_settings: AtomicBool,
    pub last_shown_main: Mutex<Instant>,
    pub last_shown_map: Mutex<Instant>,
    pub last_shown_settings: Mutex<Instant>,
    pub blur_debounce_seq: AtomicU64,
    pub last_poe2_active: Mutex<Option<Instant>>,
    /// User-resized physical window dimensions keyed by window label ("main", "map_tablet", "settings").
    pub saved_window_sizes: Arc<Mutex<HashMap<String, overlay::SavedWindowSize>>>,
    /// Saved physical (x, y) position exclusively for the `map_tablet` window.
    pub saved_map_position: Arc<Mutex<Option<(i32, i32)>>>,
    /// Tracks recent programmatic `set_size` calls so Win32 synchronous/queued `Resized` events
    /// are never mistaken for a manual user resize.
    pub last_programmatic_resize: Mutex<HashMap<String, (overlay::SavedWindowSize, Instant)>>,
    pub resize_save_seq: AtomicU64,
    /// Condvar waking the outside-click watcher ONLY while an interactive overlay is visible (0% idle CPU).
    pub click_watch_signal: Arc<(Mutex<bool>, Condvar)>,
    pub hook_bindings: Arc<Mutex<Vec<HookBinding>>>,
}

fn window_sizes_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .ok()
        .map(|dir| dir.join("window_sizes.json"))
}

fn load_window_sizes_from_disk(app: &AppHandle) -> HashMap<String, overlay::SavedWindowSize> {
    let Some(path) = window_sizes_file_path(app) else {
        return HashMap::new();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, overlay::SavedWindowSize>>(&raw).unwrap_or_default()
}

fn save_window_sizes_to_disk(
    app: &AppHandle,
    sizes: &HashMap<String, overlay::SavedWindowSize>,
) {
    let Some(path) = window_sizes_file_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(sizes) {
        let _ = std::fs::write(path, json);
    }
}

fn map_position_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .ok()
        .map(|dir| dir.join("map_position.json"))
}

fn load_map_position_from_disk(app: &AppHandle) -> Option<(i32, i32)> {
    let path = map_position_file_path(app)?;
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<(i32, i32)>(&raw).ok()
}

fn save_map_position_to_disk(app: &AppHandle, pos: (i32, i32)) {
    let Some(path) = map_position_file_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string(&pos) {
        let _ = std::fs::write(path, json);
    }
}

fn apply_window_size_programmatic(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    target: overlay::SavedWindowSize,
) {
    let needs_resize = match window.outer_size() {
        Ok(cur) => {
            (cur.width as i32 - target.width as i32).abs() > 2
                || (cur.height as i32 - target.height as i32).abs() > 2
        }
        Err(_) => true,
    };
    if !needs_resize {
        return;
    }
    let state = app.state::<AppState>();
    if let Ok(mut guard) = state.last_programmatic_resize.lock() {
        guard.insert(window.label().to_string(), (target, Instant::now()));
    }
    let _ = window.set_size(PhysicalSize::new(target.width, target.height));
}

fn position_main_with_saved_size(app: &AppHandle, window: &tauri::WebviewWindow) {
    let state = app.state::<AppState>();
    let saved = state
        .saved_window_sizes
        .lock()
        .ok()
        .and_then(|m| m.get("main").copied());
    let (target_size, x, y) = overlay::compute_price_check_layout(saved);
    apply_window_size_programmatic(app, window, target_size);
    overlay::move_window_if_needed(window, x, y);
}

fn show_main_price_check(app: &AppHandle, window: &tauri::WebviewWindow) {
    position_main_with_saved_size(app, window);
    let _ = overlay::show_price_check_no_activate(window);
}

fn record_user_window_resize(
    app: &AppHandle,
    label: &str,
    new_size: PhysicalSize<u32>,
) {
    if !matches!(label, "main" | "map_tablet" | "settings") {
        return;
    }
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    if !overlay::is_window_really_visible(&window) {
        return;
    }
    let (min_w, min_h) = overlay::window_min_size(label);
    if new_size.width < min_w || new_size.height < min_h {
        return;
    }

    let state = app.state::<AppState>();
    if let Ok(guard) = state.last_programmatic_resize.lock()
        && let Some((prog_size, ts)) = guard.get(label)
        && ts.elapsed() < Duration::from_millis(600)
        && (prog_size.width as i32 - new_size.width as i32).abs() <= 2
        && (prog_size.height as i32 - new_size.height as i32).abs() <= 2
    {
        return;
    }

    let next_size = overlay::SavedWindowSize {
        width: new_size.width,
        height: new_size.height,
    };

    let changed = if let Ok(mut map) = state.saved_window_sizes.lock() {
        if map.get(label).copied() == Some(next_size) {
            false
        } else {
            map.insert(label.to_string(), next_size);
            true
        }
    } else {
        false
    };

    if !changed {
        return;
    }

    let seq = state.resize_save_seq.fetch_add(1, Ordering::Relaxed) + 1;
    let app_clone = app.clone();
    let sizes_ref = Arc::clone(&state.saved_window_sizes);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if app_clone.state::<AppState>().resize_save_seq.load(Ordering::Relaxed) != seq {
            return;
        }
        let snapshot = sizes_ref.lock().ok().map(|m| m.clone());
        if let Some(map) = snapshot {
            save_window_sizes_to_disk(&app_clone, &map);
        }
    });
}

fn trigger_status_toast(app: &AppHandle, title: &str, subtitle: &str, kind: &str) {
    if let Some(toast) = app.get_webview_window("toast") {
        let _ = toast.emit(
            "sykcheck:toast",
            ToastEventPayload {
                title: title.to_string(),
                subtitle: subtitle.to_string(),
                kind: kind.to_string(),
            },
        );
        overlay::show_toast_bottom_center(&toast);
    }
}

fn build_bindings(cfg: &HotkeyBundleConfig) -> Vec<HookBinding> {
    let mut out = Vec::new();
    if let Some(combo) = parse_hotkey_string(&cfg.price_check) {
        out.push(HookBinding {
            label: format!("Price Check ({})", cfg.price_check),
            combo,
            action: HookAction::PriceCheck,
        });
    }
    if let Some(combo) = parse_hotkey_string(&cfg.toggle_overlay) {
        out.push(HookBinding {
            label: format!("Toggle Settings ({})", cfg.toggle_overlay),
            combo,
            action: HookAction::ToggleSettings,
        });
    }
    if let Some(combo) = parse_hotkey_string(&cfg.toggle_map_tablet) {
        out.push(HookBinding {
            label: format!("Map & Tablet ({})", cfg.toggle_map_tablet),
            combo,
            action: HookAction::ToggleMapTablet,
        });
    }
    for cmd in &cfg.chat_commands {
        if cmd.text.trim().is_empty() {
            continue;
        }
        if let Some(combo) = parse_hotkey_string(&cmd.hotkey) {
            out.push(HookBinding {
                label: format!("Chat '{}' ({})", cmd.text, cmd.hotkey),
                combo,
                action: HookAction::ChatMacro {
                    text: cmd.text.clone(),
                    press_enter: cmd.press_enter,
                },
            });
        }
    }
    out
}

fn touch_last_shown(app: &AppHandle, label: &str) {
    let state = app.state::<AppState>();
    state.blur_debounce_seq.fetch_add(1, Ordering::Relaxed);
    let target = match label {
        "map_tablet" => &state.last_shown_map,
        "settings" => &state.last_shown_settings,
        _ => &state.last_shown_main,
    };
    if let Ok(mut guard) = target.lock() {
        *guard = Instant::now();
    }
}

fn elapsed_since_shown(app: &AppHandle, label: &str) -> Duration {
    let state = app.state::<AppState>();
    let target = match label {
        "map_tablet" => &state.last_shown_map,
        "settings" => &state.last_shown_settings,
        _ => &state.last_shown_main,
    };
    target
        .lock()
        .map(|g| g.elapsed())
        .unwrap_or(Duration::from_secs(10))
}

fn set_click_watch_active(state: &AppState, active: bool) {
    let (lock, cvar) = &*state.click_watch_signal;
    if let Ok(mut guard) = lock.lock()
        && *guard != active
    {
        *guard = active;
        if active {
            cvar.notify_one();
        }
    }
}

fn sync_any_overlay_visible(app: &AppHandle) -> bool {
    let main_vis = app
        .get_webview_window("main")
        .map(|w| overlay::is_window_really_visible(&w))
        .unwrap_or(false);
    let map_vis = app
        .get_webview_window("map_tablet")
        .map(|w| overlay::is_window_really_visible(&w))
        .unwrap_or(false);
    let settings_vis = app
        .get_webview_window("settings")
        .map(|w| overlay::is_window_really_visible(&w))
        .unwrap_or(false);

    let state = app.state::<AppState>();
    let map_pinned = state.map_pinned.load(Ordering::Relaxed);
    let any = main_vis || map_vis || settings_vis;
    let closable = main_vis || settings_vis || (map_vis && !map_pinned);
    let needs_click_watch = !settings_vis && (main_vis || (map_vis && !map_pinned));

    state.any_overlay_visible.store(any, Ordering::Relaxed);
    state.has_closable_overlay.store(closable, Ordering::Relaxed);
    set_click_watch_active(&state, needs_click_watch);

    if !any {
        state.typing_in_input.store(false, Ordering::Relaxed);
    }
    any
}

fn hide_listing_card_clean(app: &AppHandle, clear_payload: bool, reset_pin: bool) {
    let state = app.state::<AppState>();
    if reset_pin {
        state.listing_card_pinned.store(false, Ordering::Relaxed);
    }
    state.listing_card_hide_seq.fetch_add(1, Ordering::Relaxed);
    if let Some(card) = app.get_webview_window("listing_card") {
        if reset_pin {
            let _ = card.emit("sykcheck:listing-card-pin", false);
        }
        if clear_payload {
            let _ = card.emit("sykcheck:listing-card-hidden", ());
        }
        overlay::hide_overlay_window(&card);
    }
}

fn hide_mod_bounds_clean(app: &AppHandle, notify_main: bool) {
    let state = app.state::<AppState>();
    let was_open = state.mod_bounds_open.swap(false, Ordering::Relaxed);
    if let Some(bounds) = app.get_webview_window("mod_bounds") {
        let _ = bounds.emit("sykcheck:mod-bounds-hidden", ());
        overlay::hide_overlay_window(&bounds);
    }
    if notify_main
        && was_open
        && let Some(main) = app.get_webview_window("main")
    {
        let _ = main.emit("sykcheck:mod-bounds-closed", ());
    }
}

fn hide_window_by_label(app: &AppHandle, label: &str, refocus_game: bool) {
    let state = app.state::<AppState>();
    match label {
        "main" => {
            state.user_wants_main_visible.store(false, Ordering::Relaxed);
            if let Some(hl) = app.get_webview_window("highlight") {
                overlay::hide_item_highlight(&hl);
            }
            if !state.listing_card_pinned.load(Ordering::Relaxed) {
                hide_listing_card_clean(app, true, false);
            }
            hide_mod_bounds_clean(app, true);
        }
        "map_tablet" => {
            state.user_wants_map_visible.store(false, Ordering::Relaxed);
        }
        "listing_card" => {
            hide_listing_card_clean(app, true, true);
        }
        "mod_bounds" => {
            hide_mod_bounds_clean(app, true);
            return;
        }
        _ => {}
    }

    if let Some(window) = app.get_webview_window(label) {
        overlay::hide_overlay_window(&window);
    }

    // When closing Settings, restore whichever overlay window(s) were open prior to Settings
    if label == "settings" {
        let restore_main = state
            .restore_main_after_settings
            .swap(false, Ordering::Relaxed);
        let restore_map = state
            .restore_map_after_settings
            .swap(false, Ordering::Relaxed);

        if restore_main {
            show_window_internal(app, "main", true);
        }
        if restore_map {
            show_window_internal(app, "map_tablet", true);
        }
        let any_other_visible = sync_any_overlay_visible(app);
        if refocus_game && (!any_other_visible || (restore_main && !restore_map)) {
            if let Ok(mut ts_guard) = state.last_poe2_active.lock() {
                *ts_guard = Some(Instant::now());
            }
            overlay::focus_poe2_window();
            if overlay::is_poe2_running() && !overlay::is_poe2_minimized() {
                state.poe2_or_overlay_active.store(true, Ordering::Relaxed);
            }
        }
        return;
    }

    let any_other_visible = sync_any_overlay_visible(app);
    if refocus_game && !any_other_visible {
        if let Ok(mut ts_guard) = state.last_poe2_active.lock() {
            *ts_guard = Some(Instant::now());
        }
        overlay::focus_poe2_window();
        if overlay::is_poe2_running() && !overlay::is_poe2_minimized() {
            state.poe2_or_overlay_active.store(true, Ordering::Relaxed);
        }
    }
}

fn hide_all_visible_overlays(app: &AppHandle) {
    let state = app.state::<AppState>();
    let map_pinned = state.map_pinned.load(Ordering::Relaxed);
    state.user_wants_main_visible.store(false, Ordering::Relaxed);
    if !map_pinned {
        state.user_wants_map_visible.store(false, Ordering::Relaxed);
    }
    state
        .restore_main_after_settings
        .store(false, Ordering::Relaxed);
    state
        .restore_map_after_settings
        .store(false, Ordering::Relaxed);
    state.typing_in_input.store(false, Ordering::Relaxed);

    if let Some(hl) = app.get_webview_window("highlight") {
        overlay::hide_item_highlight(&hl);
    }
    if !state.listing_card_pinned.load(Ordering::Relaxed) {
        hide_listing_card_clean(app, true, false);
    }
    hide_mod_bounds_clean(app, true);
    for lbl in ["main", "map_tablet", "settings"] {
        if lbl == "map_tablet" && map_pinned {
            continue;
        }
        if let Some(w) = app.get_webview_window(lbl) {
            overlay::hide_overlay_window(&w);
        }
    }
    let _ = sync_any_overlay_visible(app);
    overlay::focus_poe2_window();
}

/// Checks foreground state on demand (zero background polling): returns true only when
/// Path of Exile 2 is running, not minimized, and PoE 2 or our overlay is active.
fn is_in_poe2_game_context(app: &AppHandle, allow_tray_grace: bool) -> bool {
    if !overlay::is_poe2_running() || overlay::is_poe2_minimized() {
        return false;
    }
    if overlay::is_poe2_or_overlay_foreground() {
        return true;
    }
    if allow_tray_grace {
        let state = app.state::<AppState>();
        if let Ok(guard) = state.last_poe2_active.lock()
            && let Some(ts) = *guard
            && ts.elapsed() <= Duration::from_secs(2)
        {
            return true;
        }
    }
    false
}

fn show_window_by_label(app: &AppHandle, label: &str) {
    show_window_internal(app, label, false);
}

fn show_window_internal(app: &AppHandle, label: &str, skip_game_check: bool) {
    // Allow standalone utility windows (`settings` and `map_tablet`) to open even when PoE 2
    // is not running; only the Price Check overlay (`main`) requires an active PoE 2 context.
    let requires_game = label == "main";
    if requires_game && !skip_game_check && !is_in_poe2_game_context(app, true) {
        trigger_status_toast(
            app,
            "Path of Exile 2 Required",
            "Price Check opens only while in-game",
            "ready",
        );
        return;
    }

    let state = app.state::<AppState>();
    touch_last_shown(app, label);
    match label {
        "main" => {
            state.user_wants_main_visible.store(true, Ordering::Relaxed);
            if let Some(w) = app.get_webview_window("main") {
                state.has_positioned_main.store(true, Ordering::Relaxed);
                show_main_price_check(app, &w);
            }
        }
        "map_tablet" => {
            state.user_wants_map_visible.store(true, Ordering::Relaxed);
            if let Some(w) = app.get_webview_window("map_tablet") {
                state.has_positioned_map.store(true, Ordering::Relaxed);
                let saved_pos = state.saved_map_position.lock().ok().and_then(|g| *g);
                overlay::show_standalone_window(&w, saved_pos);
            }
        }
        "settings" => {
            let settings_already_open = app
                .get_webview_window("settings")
                .map(|w| overlay::is_window_really_visible(&w))
                .unwrap_or(false);

            if !settings_already_open {
                let was_main = app
                    .get_webview_window("main")
                    .map(|w| overlay::is_window_really_visible(&w))
                    .unwrap_or(false);
                let was_map = app
                    .get_webview_window("map_tablet")
                    .map(|w| overlay::is_window_really_visible(&w))
                    .unwrap_or(false);

                state
                    .restore_main_after_settings
                    .store(was_main, Ordering::Relaxed);
                state
                    .restore_map_after_settings
                    .store(was_map, Ordering::Relaxed);

                if was_main {
                    state.user_wants_main_visible.store(false, Ordering::Relaxed);
                    if let Some(w) = app.get_webview_window("main") {
                        overlay::hide_overlay_window(&w);
                    }
                    if let Some(hl) = app.get_webview_window("highlight") {
                        overlay::hide_item_highlight(&hl);
                    }
                    if !state.listing_card_pinned.load(Ordering::Relaxed) {
                        hide_listing_card_clean(app, true, false);
                    }
                    hide_mod_bounds_clean(app, true);
                }
                if was_map {
                    state.user_wants_map_visible.store(false, Ordering::Relaxed);
                    if let Some(w) = app.get_webview_window("map_tablet") {
                        overlay::hide_overlay_window(&w);
                    }
                }
            }

            if let Some(w) = app.get_webview_window("settings") {
                state.has_positioned_settings.store(true, Ordering::Relaxed);
                overlay::show_settings_centered(&w);
            }
        }
        _ => {}
    }
    let _ = sync_any_overlay_visible(app);
    state.poe2_or_overlay_active.store(true, Ordering::Relaxed);
}

fn handle_price_check_trigger(app: &AppHandle) {
    // Check GetForegroundWindow() on-demand right at hotkey press (zero background polling)
    if !is_in_poe2_game_context(app, false) {
        return;
    }

    let state = app.state::<AppState>();
    let is_capturing = Arc::clone(&state.is_capturing);
    if is_capturing.swap(true, Ordering::SeqCst) {
        return;
    }
    let capturing_clipboard = Arc::clone(&state.capturing_clipboard);
    let user_released_lctrl = Arc::clone(&state.user_released_lctrl);
    let restore_clipboard = state.restore_clipboard.load(Ordering::Relaxed);

    let app_handle = app.clone();
    std::thread::spawn(move || {
        struct CaptureReset(Arc<AtomicBool>);
        impl Drop for CaptureReset {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _guard = CaptureReset(is_capturing);

        if !overlay::is_poe2_foreground() && overlay::is_poe2_running() {
            overlay::focus_poe2_window();
            std::thread::sleep(Duration::from_millis(45));
            overlay::nudge_cursor_for_hover();
            std::thread::sleep(Duration::from_millis(25));
        }

        let (cx, cy) = overlay::get_cursor_pos();

        match clipboard_capture::capture_item_text(
            &capturing_clipboard,
            &user_released_lctrl,
            restore_clipboard,
        ) {
            Ok(raw_text) => {
                // Keep item parsing on this background thread, then dispatch ONLY window show/emit to main thread.
                let analysis = parser::analyze_poe2_item(&raw_text);
                let app_mt = app_handle.clone();
                let _ = app_handle.run_on_main_thread(move || {
                    if let Some(window) = app_mt.get_webview_window("main") {
                        let state = app_mt.state::<AppState>();
                        state.has_positioned_main.store(true, Ordering::Relaxed);
                        state.user_wants_main_visible.store(true, Ordering::Relaxed);
                        state.poe2_or_overlay_active.store(true, Ordering::Relaxed);
                        touch_last_shown(&app_mt, "main");

                        if let Some(hl) = app_mt.get_webview_window("highlight") {
                            overlay::show_item_highlight_at(&hl, cx, cy);
                        }

                        show_main_price_check(&app_mt, &window);
                        let _ = sync_any_overlay_visible(&app_mt);

                        let _ = app_mt.emit(
                            "poe2:item-captured",
                            CapturedItemEvent {
                                raw_text,
                                cursor_x: cx,
                                cursor_y: cy,
                                analysis,
                            },
                        );
                    }
                });
            }
            Err(err) => {
                if let Some(window) = app_handle.get_webview_window("main")
                    && overlay::is_window_really_visible(&window)
                {
                    let _ =
                        app_handle.emit("poe2:capture-error", CaptureErrorEvent { message: err });
                }
            }
        }
    });
}

fn handle_toggle_window(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        if overlay::is_window_really_visible(&window) {
            hide_window_by_label(app, label, true);
        } else {
            show_window_by_label(app, label);
        }
    }
}

fn handle_chat_macro(app: &AppHandle, text: String, press_enter: bool) {
    let is_sending = Arc::clone(&app.state::<AppState>().is_sending_chat);
    if is_sending.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        struct ChatReset(Arc<AtomicBool>);
        impl Drop for ChatReset {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _guard = ChatReset(is_sending);
        let _ = clipboard_capture::send_chat_command(&text, press_enter);
    });
}

/// Zero-polling foreground/minimize synchronization driven exclusively by Win32 `SetWinEventHook`.
/// Uses 0.00% CPU while playing PoE 2 — reacts immediately on Alt-Tab, minimize, or switching into PoE 2.
fn start_event_driven_game_sync(app: AppHandle) {
    let tracker = Mutex::new((
        false,                        // hidden_main_by_lock
        false,                        // hidden_map_by_lock
        false,                        // hidden_card_by_lock
        None::<GameStatusEvent>,      // last_status
        overlay::is_poe2_running(),   // was_running
    ));

    overlay::start_foreground_event_hook(move || {
        let Ok(mut guard) = tracker.lock() else {
            return;
        };
        let (
            hidden_main_by_lock,
            hidden_map_by_lock,
            hidden_card_by_lock,
            last_status,
            was_running,
        ) = &mut *guard;

        let state = app.state::<AppState>();
        let lock_enabled = state.lock_to_game.load(Ordering::Relaxed);

        let running = overlay::is_poe2_running();
        let became_running = !*was_running && running;
        *was_running = running;

        let in_game_or_overlay = overlay::is_poe2_or_overlay_foreground();
        let minimized = overlay::is_poe2_minimized();
        let active_in_game = running && in_game_or_overlay && !minimized;
        if active_in_game
            && let Ok(mut ts_guard) = state.last_poe2_active.lock()
        {
            *ts_guard = Some(Instant::now());
        }

        state
            .poe2_or_overlay_active
            .store(active_in_game, Ordering::Relaxed);

        let cur_status = GameStatusEvent {
            running,
            active: active_in_game,
        };
        if last_status.as_ref() != Some(&cur_status) {
            let _ = app.emit("poe2:game-status", cur_status.clone());
            *last_status = Some(cur_status);
        }

        let main_win = app.get_webview_window("main");
        let map_win = app.get_webview_window("map_tablet");
        let settings_win = app.get_webview_window("settings");
        let card_win = app.get_webview_window("listing_card");

        let main_vis = main_win
            .as_ref()
            .map(overlay::is_window_really_visible)
            .unwrap_or(false);
        let map_vis = map_win
            .as_ref()
            .map(overlay::is_window_really_visible)
            .unwrap_or(false);
        let settings_vis = settings_win
            .as_ref()
            .map(overlay::is_window_really_visible)
            .unwrap_or(false);
        let card_vis = card_win
            .as_ref()
            .map(overlay::is_window_really_visible)
            .unwrap_or(false);
        let card_pinned = state.listing_card_pinned.load(Ordering::Relaxed);

        let mut actions: Vec<&'static str> = Vec::new();
        if became_running {
            actions.push("toast_linked");
        }
        if !main_vis {
            actions.push("hide_hl");
        }

        if !lock_enabled {
            if *hidden_main_by_lock && state.user_wants_main_visible.load(Ordering::Relaxed) {
                actions.push("show_main_noact");
                *hidden_main_by_lock = false;
            }
            if *hidden_map_by_lock && state.user_wants_map_visible.load(Ordering::Relaxed) {
                actions.push("show_map_noact");
                *hidden_map_by_lock = false;
            }
            if *hidden_card_by_lock {
                if card_pinned {
                    actions.push("show_card_noact");
                }
                *hidden_card_by_lock = false;
            }
            if map_vis && state.map_pinned.load(Ordering::Relaxed) {
                actions.push("topmost_map");
            }
            if card_vis && card_pinned {
                actions.push("topmost_card");
            }
        } else if !active_in_game {
            if main_vis {
                actions.push("hide_main");
                *hidden_main_by_lock = true;
            }
            if card_vis {
                if card_pinned {
                    actions.push("hide_card_lock");
                    *hidden_card_by_lock = true;
                } else {
                    actions.push("hide_card_clean");
                }
            }
            // Only lock-hide `map_tablet` and `settings` when PoE 2 IS running (user Alt-Tabbed out).
            // When PoE 2 is not running at all, allow both windows to stay open freely on desktop.
            if running {
                if map_vis {
                    actions.push("hide_map");
                    *hidden_map_by_lock = true;
                }
                if settings_vis
                    && elapsed_since_shown(&app, "settings") >= Duration::from_millis(450)
                {
                    actions.push("hide_settings");
                }
            }
        } else {
            if *hidden_main_by_lock && state.user_wants_main_visible.load(Ordering::Relaxed) {
                actions.push("restore_main_locked");
                *hidden_main_by_lock = false;
            }
            if *hidden_map_by_lock && state.user_wants_map_visible.load(Ordering::Relaxed) {
                actions.push("show_map_noact");
                *hidden_map_by_lock = false;
            }
            if *hidden_card_by_lock {
                if card_pinned {
                    actions.push("show_card_noact");
                }
                *hidden_card_by_lock = false;
            }
            actions.push("enforce_topmost_visible");
        }

        let app_mt = app.clone();
        let _ = app.run_on_main_thread(move || {
            for act in actions {
                match act {
                    "toast_linked" => trigger_status_toast(
                        &app_mt,
                        "PoE2 Connected",
                        "sykCheck linked to Path of Exile 2",
                        "linked",
                    ),
                    "hide_hl" => {
                        if let Some(hl) = app_mt.get_webview_window("highlight") {
                            overlay::hide_item_highlight(&hl);
                        }
                    }
                    "show_main_noact" => {
                        touch_last_shown(&app_mt, "main");
                        if let Some(w) = app_mt.get_webview_window("main") {
                            overlay::show_window_no_activate(&w);
                        }
                    }
                    "restore_main_locked" => {
                        touch_last_shown(&app_mt, "main");
                        if let Some(w) = app_mt.get_webview_window("main") {
                            position_main_with_saved_size(&app_mt, &w);
                            overlay::show_window_no_activate(&w);
                        }
                    }
                    "show_map_noact" => {
                        touch_last_shown(&app_mt, "map_tablet");
                        if let Some(w) = app_mt.get_webview_window("map_tablet") {
                            overlay::show_window_no_activate(&w);
                        }
                    }
                    "topmost_map" => {
                        if let Some(w) = app_mt.get_webview_window("map_tablet") {
                            overlay::enforce_topmost_if_needed(&w);
                        }
                    }
                    "show_card_noact" => {
                        if let Some(w) = app_mt.get_webview_window("listing_card") {
                            overlay::show_window_no_activate(&w);
                        }
                    }
                    "topmost_card" => {
                        if let Some(w) = app_mt.get_webview_window("listing_card") {
                            overlay::enforce_topmost_if_needed(&w);
                        }
                    }
                    "hide_card_lock" => {
                        if let Some(w) = app_mt.get_webview_window("listing_card") {
                            overlay::hide_overlay_window(&w);
                        }
                    }
                    "hide_card_clean" => {
                        hide_listing_card_clean(&app_mt, true, false);
                    }
                    "hide_main" => {
                        if let Some(w) = app_mt.get_webview_window("main") {
                            overlay::hide_overlay_window(&w);
                        }
                        if let Some(hl) = app_mt.get_webview_window("highlight") {
                            overlay::hide_item_highlight(&hl);
                        }
                        hide_mod_bounds_clean(&app_mt, true);
                    }
                    "hide_map" => {
                        if let Some(w) = app_mt.get_webview_window("map_tablet") {
                            overlay::hide_overlay_window(&w);
                        }
                    }
                    "hide_settings" => {
                        if let Some(w) = app_mt.get_webview_window("settings") {
                            overlay::hide_overlay_window(&w);
                        }
                    }
                    "enforce_topmost_visible" => {
                        let main_w = app_mt.get_webview_window("main");
                        let map_w = app_mt.get_webview_window("map_tablet");
                        let settings_w = app_mt.get_webview_window("settings");
                        let card_w = app_mt.get_webview_window("listing_card");
                        let bounds_w = app_mt.get_webview_window("mod_bounds");
                        let mut visible_wins: Vec<&tauri::WebviewWindow> =
                            [&main_w, &map_w, &settings_w, &card_w, &bounds_w]
                                .into_iter()
                                .flatten()
                                .filter(|w| overlay::is_window_really_visible(w))
                                .collect();
                        visible_wins.sort_by_key(|w| w.is_focused().unwrap_or(false));
                        for w in visible_wins {
                            overlay::enforce_topmost_if_needed(w);
                        }
                    }
                    _ => {}
                }
            }
            let _ = sync_any_overlay_visible(&app_mt);
        });
    });
}

/// Condvar-parked outside-click watcher: consumes 0.00% CPU while playing PoE 2 (sleeps in OS kernel
/// `Condvar::wait` whenever no overlay is visible). Wakes ONLY during the brief window while `main`
/// or unpinned `map_tablet` is open on screen so clicking back into PoE 2 hides it immediately.
fn spawn_outside_click_watcher(app: AppHandle, signal: Arc<(Mutex<bool>, Condvar)>) {
    std::thread::spawn(move || {
        let mut prev_down = false;
        loop {
            {
                let (lock, cvar) = &*signal;
                let mut active = lock.lock().unwrap_or_else(|e| e.into_inner());
                while !*active {
                    active = cvar.wait(active).unwrap_or_else(|e| e.into_inner());
                    prev_down = overlay::is_mouse_button_down();
                }
            }

            std::thread::sleep(Duration::from_millis(35));
            let state = app.state::<AppState>();
            if !state.auto_hide_on_blur.load(Ordering::Relaxed)
                || state.is_dragging.load(Ordering::Relaxed)
            {
                prev_down = overlay::is_mouse_button_down();
                continue;
            }

            let cur_down = overlay::is_mouse_button_down();
            let just_clicked = cur_down && !prev_down;
            prev_down = cur_down;
            if !just_clicked {
                continue;
            }

            let settings_vis = app
                .get_webview_window("settings")
                .map(|w| overlay::is_window_really_visible(&w))
                .unwrap_or(false);
            if settings_vis {
                continue;
            }

            let main_win = app.get_webview_window("main");
            let map_win = app.get_webview_window("map_tablet");
            let card_win = app.get_webview_window("listing_card");
            let bounds_win = app.get_webview_window("mod_bounds");
            let main_vis = main_win
                .as_ref()
                .map(overlay::is_window_really_visible)
                .unwrap_or(false);
            let map_vis = map_win
                .as_ref()
                .map(overlay::is_window_really_visible)
                .unwrap_or(false);
            let card_vis = card_win
                .as_ref()
                .map(overlay::is_window_really_visible)
                .unwrap_or(false);
            let bounds_vis = bounds_win
                .as_ref()
                .map(overlay::is_window_really_visible)
                .unwrap_or(false);

            if !main_vis && !map_vis {
                set_click_watch_active(&state, false);
                continue;
            }

            let (cx, cy) = overlay::get_cursor_pos();
            let in_main = main_vis
                && main_win
                    .as_ref()
                    .map(|w| overlay::is_point_in_window(w, cx, cy))
                    .unwrap_or(false);
            let in_map = map_vis
                && map_win
                    .as_ref()
                    .map(|w| overlay::is_point_in_window(w, cx, cy))
                    .unwrap_or(false);
            let in_card = card_vis
                && card_win
                    .as_ref()
                    .map(|w| overlay::is_point_in_window(w, cx, cy))
                    .unwrap_or(false);
            let in_bounds = bounds_vis
                && bounds_win
                    .as_ref()
                    .map(|w| overlay::is_point_in_window(w, cx, cy))
                    .unwrap_or(false);

            if !in_main && !in_map && !in_card && !in_bounds {
                let hide_main =
                    main_vis && elapsed_since_shown(&app, "main") >= Duration::from_millis(260);
                // Outside-click auto-hide for map_tablet only applies while PoE 2 is running
                let hide_map = map_vis
                    && overlay::is_poe2_running()
                    && !state.map_pinned.load(Ordering::Relaxed)
                    && elapsed_since_shown(&app, "map_tablet") >= Duration::from_millis(260);
                if hide_main || hide_map {
                    let app_mt = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        if hide_main {
                            hide_window_by_label(&app_mt, "main", false);
                        }
                        if hide_map {
                            hide_window_by_label(&app_mt, "map_tablet", false);
                        }
                    });
                }
            }
        }
    });
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ListingCardHoverState {
    alt_pressed: bool,
    cursor_in_card: bool,
    cursor_in_main: bool,
    pinned: bool,
}

#[tauri::command]
fn show_listing_card(
    app: AppHandle,
    payload: Value,
    anchor_y_ratio: Option<f64>,
    force_update: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let is_pinned = state.listing_card_pinned.load(Ordering::Relaxed);
    if is_pinned && !force_update.unwrap_or(false) {
        return Ok(());
    }
    state.listing_card_hide_seq.fetch_add(1, Ordering::Relaxed);

    let Some(card) = app.get_webview_window("listing_card") else {
        return Ok(());
    };
    let _ = card.emit("sykcheck:listing-card-data", payload);
    if let Some(main) = app.get_webview_window("main") {
        overlay::show_listing_card_beside_main(
            &card,
            &main,
            anchor_y_ratio.unwrap_or(0.55),
            is_pinned,
        );
    }
    Ok(())
}

#[tauri::command]
fn hide_listing_card(
    app: AppHandle,
    force: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let forced = force.unwrap_or(false);
    if forced {
        hide_listing_card_clean(&app, true, true);
        return Ok(());
    }

    if state.listing_card_pinned.load(Ordering::Relaxed) {
        return Ok(());
    }

    let seq = state.listing_card_hide_seq.fetch_add(1, Ordering::Relaxed) + 1;
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(180)).await;
        let app_mt = app_clone.clone();
        let _ = app_clone.run_on_main_thread(move || {
            let st = app_mt.state::<AppState>();
            if st.listing_card_hide_seq.load(Ordering::Relaxed) != seq {
                return;
            }
            if st.listing_card_pinned.load(Ordering::Relaxed) || overlay::is_alt_key_down() {
                return;
            }
            if let Some(card) = app_mt.get_webview_window("listing_card") {
                let (cx, cy) = overlay::get_cursor_pos();
                if overlay::is_point_in_window(&card, cx, cy) {
                    return;
                }
                hide_listing_card_clean(&app_mt, true, false);
            }
        });
    });
    Ok(())
}

#[tauri::command]
fn set_listing_card_pinned(
    app: AppHandle,
    pinned: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.listing_card_pinned.store(pinned, Ordering::Relaxed);
    state.listing_card_hide_seq.fetch_add(1, Ordering::Relaxed);
    if let Some(card) = app.get_webview_window("listing_card") {
        let _ = card.emit("sykcheck:listing-card-pin", pinned);
        if pinned {
            overlay::set_window_topmost_pinned(&card);
        }
    }
    Ok(())
}

#[tauri::command]
fn get_listing_card_hover_state(
    app: AppHandle,
    state: State<'_, AppState>,
) -> ListingCardHoverState {
    let (cx, cy) = overlay::get_cursor_pos();
    let cursor_in_card = app
        .get_webview_window("listing_card")
        .map(|w| overlay::is_window_really_visible(&w) && overlay::is_point_in_window(&w, cx, cy))
        .unwrap_or(false);
    let cursor_in_main = app
        .get_webview_window("main")
        .map(|w| overlay::is_window_really_visible(&w) && overlay::is_point_in_window(&w, cx, cy))
        .unwrap_or(false);
    ListingCardHoverState {
        alt_pressed: overlay::is_alt_key_down(),
        cursor_in_card,
        cursor_in_main,
        pinned: state.listing_card_pinned.load(Ordering::Relaxed),
    }
}

#[tauri::command]
fn resize_listing_card(app: AppHandle, height: u32) -> Result<(), String> {
    if let Some(card) = app.get_webview_window("listing_card") {
        let (_, _, _, bh) = overlay::get_game_or_screen_bounds();
        let max_h = (bh - 32).max(320) as u32;
        let clamped_h = height.clamp(220, max_h.min(780));
        let cur_w = card
            .outer_size()
            .map(|s| s.width.max(360))
            .unwrap_or(384);
        let needs_resize = card
            .outer_size()
            .map(|s| (s.height as i32 - clamped_h as i32).abs() > 4)
            .unwrap_or(true);
        if needs_resize {
            let _ = card.set_size(PhysicalSize::new(cur_w, clamped_h));
            overlay::clamp_overlay_to_bounds(&card);
        }
    }
    Ok(())
}

#[tauri::command]
fn show_mod_bounds(
    app: AppHandle,
    payload: Value,
    open_if_hidden: Option<bool>,
    anchor_top_offset: Option<i32>,
    target_height: Option<u32>,
    target_width: Option<u32>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let want_open = open_if_hidden.unwrap_or(true);
    let already_open = state.mod_bounds_open.load(Ordering::Relaxed);
    if !want_open && !already_open {
        return Ok(());
    }

    let Some(bounds) = app.get_webview_window("mod_bounds") else {
        return Ok(());
    };
    let _ = bounds.emit("sykcheck:mod-bounds-data", payload);
    state.mod_bounds_open.store(true, Ordering::Relaxed);

    if let Some(main) = app.get_webview_window("main") {
        overlay::show_mod_bounds_beside_main(
            &bounds,
            &main,
            anchor_top_offset,
            target_height,
            target_width,
        );
    }
    Ok(())
}

#[tauri::command]
fn hide_mod_bounds(app: AppHandle) -> Result<(), String> {
    hide_mod_bounds_clean(&app, true);
    Ok(())
}

#[tauri::command]
fn set_mod_bounds_width(
    app: AppHandle,
    target_width: u32,
    anchor_top_offset: Option<i32>,
    target_height: Option<u32>,
) -> Result<(), String> {
    if let (Some(bounds), Some(main)) = (
        app.get_webview_window("mod_bounds"),
        app.get_webview_window("main"),
    ) {
        overlay::show_mod_bounds_beside_main(
            &bounds,
            &main,
            anchor_top_offset,
            target_height,
            Some(target_width),
        );
    }
    Ok(())
}

#[tauri::command]
fn resize_mod_bounds(app: AppHandle, height: u32) -> Result<(), String> {
    if let Some(bounds) = app.get_webview_window("mod_bounds") {
        let (_, _, _, bh) = overlay::get_game_or_screen_bounds();
        let max_h = (bh - 48).max(240) as u32;
        let clamped_h = height.clamp(160, max_h.min(620));
        let cur_w = bounds
            .outer_size()
            .map(|s| s.width.max(210))
            .unwrap_or(248);
        let needs_resize = bounds
            .outer_size()
            .map(|s| (s.height as i32 - clamped_h as i32).abs() > 4)
            .unwrap_or(true);
        if needs_resize {
            let _ = bounds.set_size(PhysicalSize::new(cur_w, clamped_h));
            overlay::clamp_overlay_to_bounds(&bounds);
        }
    }
    Ok(())
}

#[tauri::command]
fn hide_overlay(app: AppHandle) -> Result<(), String> {
    hide_window_by_label(&app, "main", true);
    Ok(())
}

#[tauri::command]
fn hide_window(app: AppHandle, label: String, refocus_game: Option<bool>) -> Result<(), String> {
    hide_window_by_label(&app, &label, refocus_game.unwrap_or(true));
    Ok(())
}

#[tauri::command]
fn show_overlay(app: AppHandle) -> Result<(), String> {
    show_window_by_label(&app, "main");
    Ok(())
}

#[tauri::command]
fn open_window(app: AppHandle, label: String) -> Result<(), String> {
    show_window_by_label(&app, &label);
    Ok(())
}

const ALLOWED_BROADCAST_EVENTS: &[&str] = &[
    "poe2:settings-updated",
    "poe2:meta-summary",
    "poe2:test-item",
    "poe2:read-clipboard",
    "poe2:refresh-metadata",
    "poe2:clear-cache",
    "poe2:mod-bound-update",
    "poe2:mod-roll-percent",
    "poe2:mod-bounds-search",
    "poe2:patch-data-updated",
];

fn is_allowed_broadcast_event(event: &str) -> bool {
    ALLOWED_BROADCAST_EVENTS.contains(&event)
}

#[tauri::command]
fn broadcast_event(app: AppHandle, event: String, payload: Value) -> Result<(), String> {
    if !is_allowed_broadcast_event(&event) {
        return Err(format!("Unsupported broadcast event: {event}"));
    }
    let _ = app.emit(&event, payload);
    Ok(())
}

#[tauri::command]
fn set_only_in_game(enabled: bool, state: State<'_, AppState>) {
    state.only_in_game.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_lock_to_game(enabled: bool, state: State<'_, AppState>) {
    state.lock_to_game.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_auto_hide_on_blur(enabled: bool, state: State<'_, AppState>) {
    state.auto_hide_on_blur.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_restore_clipboard(enabled: bool, state: State<'_, AppState>) {
    state.restore_clipboard.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_map_pinned(pinned: bool, app: AppHandle, state: State<'_, AppState>) {
    state.map_pinned.store(pinned, Ordering::Relaxed);
    if pinned
        && let Some(w) = app.get_webview_window("map_tablet")
        && overlay::is_window_really_visible(&w)
    {
        overlay::set_window_topmost_pinned(&w);
    }
    let _ = sync_any_overlay_visible(&app);
}

#[tauri::command]
fn get_map_pinned(state: State<'_, AppState>) -> bool {
    state.map_pinned.load(Ordering::Relaxed)
}

#[tauri::command]
fn set_hook_paused(paused: bool, state: State<'_, AppState>) {
    state.hook_paused.store(paused, Ordering::Relaxed);
}

#[tauri::command]
fn set_typing_in_input(typing: bool, state: State<'_, AppState>) {
    state.typing_in_input.store(typing, Ordering::Relaxed);
}

#[tauri::command]
fn start_overlay_drag(app: AppHandle, label: Option<String>, state: State<'_, AppState>) {
    let target = label.as_deref().unwrap_or("main");
    if let Some(window) = app.get_webview_window(target) {
        let free_desktop = target == "settings" || target == "map_tablet";
        let on_finish: Option<Box<dyn FnOnce(i32, i32) + Send>> = if target == "map_tablet" {
            let app_clone = app.clone();
            let pos_store = Arc::clone(&state.saved_map_position);
            Some(Box::new(move |x: i32, y: i32| {
                if let Ok(mut guard) = pos_store.lock() {
                    *guard = Some((x, y));
                }
                save_map_position_to_disk(&app_clone, (x, y));
            }))
        } else {
            None
        };
        overlay::start_clamped_drag(window, Arc::clone(&state.is_dragging), free_desktop, on_finish);
    }
}

#[tauri::command]
fn get_game_status() -> GameStatusEvent {
    GameStatusEvent {
        running: overlay::is_poe2_running(),
        active: overlay::is_poe2_or_overlay_foreground() && !overlay::is_poe2_minimized(),
    }
}

#[tauri::command]
fn get_hotkey_debug_info(state: State<'_, AppState>) -> HotkeyDebugInfo {
    let bindings = state
        .hook_bindings
        .lock()
        .map(|g| {
            g.iter()
                .map(|b| format!("{} [VK=0x{:02X}]", b.label, b.combo.vk))
                .collect()
        })
        .unwrap_or_default();
    let last_event = state
        .last_hotkey_event
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();
    HotkeyDebugInfo {
        hook_installed: state.hook_installed.load(Ordering::Relaxed),
        paused: state.hook_paused.load(Ordering::Relaxed),
        only_in_game: state.only_in_game.load(Ordering::Relaxed),
        poe2_uipi_warning: overlay::is_poe2_uipi_blocked(),
        bindings,
        last_event,
    }
}

#[tauri::command]
fn sync_hotkeys(config: HotkeyBundleConfig, state: State<'_, AppState>) -> Result<(), String> {
    let next = build_bindings(&config);
    if let Ok(mut guard) = state.hook_bindings.lock() {
        *guard = next;
    }
    Ok(())
}

#[tauri::command]
fn parse_item_rust(raw_text: String) -> RustItemAnalysis {
    parser::analyze_poe2_item(&raw_text)
}

#[tauri::command]
fn read_clipboard() -> Result<String, String> {
    clipboard_capture::read_clipboard_text()
}

#[tauri::command]
fn copy_to_clipboard(text: String) -> Result<(), String> {
    clipboard_capture::write_clipboard_text(&text)
}

#[tauri::command]
fn get_active_window_title() -> String {
    overlay::get_foreground_window_title()
}

#[tauri::command]
fn toast_window_ready(app: AppHandle) {
    if overlay::is_poe2_running() {
        trigger_status_toast(
            &app,
            "sykCheck Ready",
            "Connected to Path of Exile 2",
            "linked",
        );
    } else {
        trigger_status_toast(
            &app,
            "sykCheck Started",
            "Waiting for Path of Exile 2",
            "ready",
        );
    }
}

#[tauri::command]
fn hide_toast_window(app: AppHandle) {
    if let Some(toast) = app.get_webview_window("toast") {
        overlay::hide_toast_window(&toast);
    }
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
async fn check_github_update(state: State<'_, AppState>) -> Result<GithubUpdateCheck, String> {
    state.trade.check_github_release().await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    overlay::open_https_url(&url)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    key_hook::stop_keyboard_hook();
    overlay::stop_foreground_event_hook();
    app.exit(0);
}

#[tauri::command]
async fn fetch_trade_data(
    app: AppHandle,
    resource: String,
    force_refresh: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Arc<Value>, String> {
    state
        .trade
        .fetch_data(&app, &resource, force_refresh.unwrap_or(false))
        .await
}

#[tauri::command]
async fn fetch_patch_data_pack(
    app: AppHandle,
    force_refresh: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Option<Arc<Value>>, String> {
    state
        .trade
        .fetch_patch_data_pack(&app, force_refresh.unwrap_or(false))
        .await
}

#[tauri::command]
async fn trade_search(
    app: AppHandle,
    league: String,
    query: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.trade.search(&app, &league, &query).await
}

#[tauri::command]
async fn trade_exchange(
    app: AppHandle,
    league: String,
    query: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.trade.exchange(&app, &league, &query).await
}

#[tauri::command]
async fn fetch_ninja_overview(
    app: AppHandle,
    league: String,
    category: String,
    force: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let val = state
        .trade
        .fetch_ninja_overview(&app, &league, &category, force.unwrap_or(false))
        .await?;
    Ok((*val).clone())
}

#[tauri::command]
async fn trade_fetch(
    app: AppHandle,
    ids: Vec<String>,
    query_id: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.trade.fetch_listings(&app, &ids, &query_id).await
}

#[tauri::command]
async fn get_rate_limit_status(state: State<'_, AppState>) -> Result<Vec<PolicyStatus>, String> {
    Ok(state.trade.get_rate_limit_status().await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let default_hotkeys = HotkeyBundleConfig {
        price_check: "Ctrl+D".to_string(),
        toggle_overlay: "Shift+Space".to_string(),
        toggle_map_tablet: "Alt+M".to_string(),
        chat_commands: vec![
            ChatCommandConfig {
                id: "hideout".to_string(),
                text: "/hideout".to_string(),
                hotkey: "F5".to_string(),
                press_enter: true,
            },
            ChatCommandConfig {
                id: "exit".to_string(),
                text: "/exit".to_string(),
                hotkey: "F9".to_string(),
                press_enter: true,
            },
        ],
    };

    let hook_bindings = Arc::new(Mutex::new(build_bindings(&default_hotkeys)));
    let only_in_game = Arc::new(AtomicBool::new(true));
    let poe2_or_overlay_active = Arc::new(AtomicBool::new(false));
    let any_overlay_visible = Arc::new(AtomicBool::new(false));
    let has_closable_overlay = Arc::new(AtomicBool::new(false));
    let typing_in_input = Arc::new(AtomicBool::new(false));
    let hook_paused = Arc::new(AtomicBool::new(false));
    let hook_installed = Arc::new(AtomicBool::new(false));
    let capturing_clipboard = Arc::new(AtomicBool::new(false));
    let user_released_lctrl = Arc::new(AtomicBool::new(false));
    let last_hotkey_event = Arc::new(Mutex::new(String::from("(none yet)")));
    let click_watch_signal = Arc::new((Mutex::new(false), Condvar::new()));

    let hook_bindings_clone = Arc::clone(&hook_bindings);
    let only_in_game_clone = Arc::clone(&only_in_game);
    let poe2_active_clone = Arc::clone(&poe2_or_overlay_active);
    let has_closable_overlay_clone = Arc::clone(&has_closable_overlay);
    let typing_in_input_clone = Arc::clone(&typing_in_input);
    let hook_paused_clone = Arc::clone(&hook_paused);
    let capturing_clipboard_clone = Arc::clone(&capturing_clipboard);
    let user_released_lctrl_clone = Arc::clone(&user_released_lctrl);
    let hook_installed_clone = Arc::clone(&hook_installed);
    let last_hotkey_event_clone = Arc::clone(&last_hotkey_event);
    let click_watch_signal_clone = Arc::clone(&click_watch_signal);

    let now = Instant::now();

    let run_res = tauri::Builder::default()
        .manage(AppState {
            trade: TradeClient::new(),
            only_in_game,
            poe2_or_overlay_active,
            any_overlay_visible,
            has_closable_overlay,
            typing_in_input,
            hook_paused,
            hook_installed,
            capturing_clipboard,
            user_released_lctrl,
            last_hotkey_event,
            is_capturing: Arc::new(AtomicBool::new(false)),
            is_sending_chat: Arc::new(AtomicBool::new(false)),
            lock_to_game: AtomicBool::new(true),
            auto_hide_on_blur: AtomicBool::new(true),
            restore_clipboard: AtomicBool::new(true),
            is_dragging: Arc::new(AtomicBool::new(false)),
            user_wants_main_visible: AtomicBool::new(false),
            user_wants_map_visible: AtomicBool::new(false),
            map_pinned: AtomicBool::new(false),
            listing_card_pinned: AtomicBool::new(false),
            listing_card_hide_seq: AtomicU64::new(0),
            mod_bounds_open: AtomicBool::new(false),
            restore_main_after_settings: AtomicBool::new(false),
            restore_map_after_settings: AtomicBool::new(false),
            has_positioned_main: AtomicBool::new(false),
            has_positioned_map: AtomicBool::new(false),
            has_positioned_settings: AtomicBool::new(false),
            last_shown_main: Mutex::new(now),
            last_shown_map: Mutex::new(now),
            last_shown_settings: Mutex::new(now),
            blur_debounce_seq: AtomicU64::new(0),
            last_poe2_active: Mutex::new(None),
            saved_window_sizes: Arc::new(Mutex::new(HashMap::new())),
            saved_map_position: Arc::new(Mutex::new(None)),
            last_programmatic_resize: Mutex::new(HashMap::new()),
            resize_save_seq: AtomicU64::new(0),
            click_watch_signal,
            hook_bindings,
        })
        .on_window_event(|window, event| {
            let label = window.label().to_string();
            if label == "highlight" || label == "toast" {
                return;
            }
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    hide_window_by_label(window.app_handle(), &label, true);
                }
                tauri::WindowEvent::Resized(new_size) => {
                    record_user_window_resize(window.app_handle(), &label, *new_size);
                }
                tauri::WindowEvent::Focused(false) => {
                    if label == "settings" || label == "listing_card" || label == "mod_bounds" {
                        return;
                    }
                    let app = window.app_handle().clone();
                    let state = app.state::<AppState>();
                    if label == "map_tablet"
                        && (state.map_pinned.load(Ordering::Relaxed) || !overlay::is_poe2_running())
                    {
                        return;
                    }
                    if !state.auto_hide_on_blur.load(Ordering::Relaxed)
                        || state.is_dragging.load(Ordering::Relaxed)
                    {
                        return;
                    }
                    if elapsed_since_shown(&app, &label) < Duration::from_millis(400) {
                        return;
                    }
                    let seq = state.blur_debounce_seq.fetch_add(1, Ordering::Relaxed) + 1;
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(80)).await;
                        let app_mt = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            let st = app_mt.state::<AppState>();
                            if st.blur_debounce_seq.load(Ordering::Relaxed) != seq {
                                return;
                            }
                            if !st.auto_hide_on_blur.load(Ordering::Relaxed)
                                || st.is_dragging.load(Ordering::Relaxed)
                            {
                                return;
                            }
                            if label == "map_tablet"
                                && (st.map_pinned.load(Ordering::Relaxed)
                                    || !overlay::is_poe2_running())
                            {
                                return;
                            }
                            let settings_focused = app_mt
                                .get_webview_window("settings")
                                .and_then(|w| w.is_focused().ok())
                                .unwrap_or(false);
                            let card_focused = app_mt
                                .get_webview_window("listing_card")
                                .and_then(|w| w.is_focused().ok())
                                .unwrap_or(false);
                            let bounds_focused = app_mt
                                .get_webview_window("mod_bounds")
                                .and_then(|w| w.is_focused().ok())
                                .unwrap_or(false);
                            if settings_focused || card_focused || bounds_focused {
                                return;
                            }
                            if let Some(target_win) = app_mt.get_webview_window(&label)
                                && !target_win.is_focused().unwrap_or(false)
                                && overlay::is_window_really_visible(&target_win)
                            {
                                hide_window_by_label(&app_mt, &label, false);
                            }
                        });
                    });
                }
                _ => {}
            }
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(move |app| {
            if let Ok(log_dir) = app.path().app_log_dir() {
                diagnostics::init_log_file(log_dir.join("sykcheck.log"));
                diagnostics::log_event(
                    "INFO",
                    "app",
                    &format!("sykCheck v{} starting", env!("CARGO_PKG_VERSION")),
                );
            }
            let disk_sizes = load_window_sizes_from_disk(app.handle());
            if !disk_sizes.is_empty()
                && let Ok(mut guard) = app.state::<AppState>().saved_window_sizes.lock()
            {
                *guard = disk_sizes.clone();
            }
            if let Some(saved_map_pos) = load_map_position_from_disk(app.handle())
                && let Ok(mut guard) = app.state::<AppState>().saved_map_position.lock()
            {
                *guard = Some(saved_map_pos);
            }
            let (_, _, bounds_w, bounds_h) = overlay::get_game_or_screen_bounds();
            for lbl in ["main", "map_tablet", "settings"] {
                if let Some(w) = app.get_webview_window(lbl) {
                    overlay::disable_aero_snap(&w);
                    if let Some(saved) = disk_sizes.get(lbl).copied() {
                        let clamped =
                            overlay::clamp_saved_window_size(lbl, saved, bounds_w, bounds_h);
                        apply_window_size_programmatic(app.handle(), &w, clamped);
                    }
                }
            }

            if let Some(card) = app.get_webview_window("listing_card") {
                overlay::disable_aero_snap(&card);
            }
            if let Some(bounds) = app.get_webview_window("mod_bounds") {
                overlay::disable_aero_snap(&bounds);
            }
            if let Some(hl) = app.get_webview_window("highlight") {
                let _ = hl.set_ignore_cursor_events(true);
            }
            if let Some(toast) = app.get_webview_window("toast") {
                let _ = toast.set_ignore_cursor_events(true);
            }

            let app_for_hook = app.handle().clone();
            key_hook::start_keyboard_hook(
                HookContext {
                    bindings: hook_bindings_clone,
                    only_in_game: only_in_game_clone,
                    poe2_or_overlay_active: poe2_active_clone,
                    any_overlay_visible: has_closable_overlay_clone,
                    typing_in_input: typing_in_input_clone,
                    paused: hook_paused_clone,
                    capturing_clipboard: capturing_clipboard_clone,
                    user_released_lctrl: user_released_lctrl_clone,
                    hook_installed: hook_installed_clone,
                    last_event: last_hotkey_event_clone,
                },
                move |action| match action {
                    HookAction::PriceCheck => handle_price_check_trigger(&app_for_hook),
                    HookAction::ToggleSettings => {
                        let app_mt = app_for_hook.clone();
                        let _ = app_for_hook.run_on_main_thread(move || {
                            handle_toggle_window(&app_mt, "settings");
                        });
                    }
                    HookAction::ToggleMapTablet => {
                        let app_mt = app_for_hook.clone();
                        let _ = app_for_hook.run_on_main_thread(move || {
                            handle_toggle_window(&app_mt, "map_tablet");
                        });
                    }
                    HookAction::CloseVisibleOverlays => {
                        let app_mt = app_for_hook.clone();
                        let _ = app_for_hook.run_on_main_thread(move || {
                            let settings_vis = app_mt
                                .get_webview_window("settings")
                                .map(|w| overlay::is_window_really_visible(&w))
                                .unwrap_or(false);
                            if settings_vis {
                                hide_window_by_label(&app_mt, "settings", true);
                            } else {
                                hide_all_visible_overlays(&app_mt);
                            }
                        });
                    }
                    HookAction::ChatMacro { text, press_enter } => {
                        handle_chat_macro(&app_for_hook, text, press_enter)
                    }
                },
            );

            start_event_driven_game_sync(app.handle().clone());
            spawn_outside_click_watcher(app.handle().clone(), click_watch_signal_clone);

            if let (Ok(price_i), Ok(map_i), Ok(settings_i), Ok(quit_i)) = (
                MenuItem::with_id(app, "price", "Price Check", true, None::<&str>),
                MenuItem::with_id(app, "map_tablet", "Map & Tablet", true, None::<&str>),
                MenuItem::with_id(app, "settings", "Settings", true, None::<&str>),
                MenuItem::with_id(app, "quit", "Quit sykCheck", true, None::<&str>),
            ) && let Ok(menu) =
                Menu::with_items(app, &[&price_i, &map_i, &settings_i, &quit_i])
            {
                let mut tray_builder = TrayIconBuilder::new()
                    .menu(&menu)
                    .tooltip("sykCheck")
                    .on_menu_event(|app_handle, event| match event.id.as_ref() {
                        "price" => show_window_by_label(app_handle, "main"),
                        "map_tablet" => show_window_by_label(app_handle, "map_tablet"),
                        "settings" => show_window_by_label(app_handle, "settings"),
                        "quit" => {
                            key_hook::stop_keyboard_hook();
                            overlay::stop_foreground_event_hook();
                            app_handle.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_window_by_label(tray.app_handle(), "main");
                        }
                    });

                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                let _ = tray_builder.build(app);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            hide_overlay,
            hide_window,
            show_overlay,
            open_window,
            show_listing_card,
            hide_listing_card,
            set_listing_card_pinned,
            get_listing_card_hover_state,
            resize_listing_card,
            show_mod_bounds,
            hide_mod_bounds,
            set_mod_bounds_width,
            resize_mod_bounds,
            broadcast_event,
            set_only_in_game,
            set_lock_to_game,
            set_auto_hide_on_blur,
            set_restore_clipboard,
            set_map_pinned,
            get_map_pinned,
            set_hook_paused,
            set_typing_in_input,
            start_overlay_drag,
            get_game_status,
            get_hotkey_debug_info,
            sync_hotkeys,
            parse_item_rust,
            read_clipboard,
            copy_to_clipboard,
            get_active_window_title,
            toast_window_ready,
            hide_toast_window,
            get_app_version,
            check_github_update,
            open_external_url,
            quit_app,
            fetch_trade_data,
            fetch_patch_data_pack,
            trade_search,
            trade_exchange,
            fetch_ninja_overview,
            trade_fetch,
            get_rate_limit_status,
        ])
        .run(tauri::generate_context!());

    key_hook::stop_keyboard_hook();
    overlay::stop_foreground_event_hook();
    if let Err(err) = run_res {
        diagnostics::log_event("ERROR", "app", &format!("runtime exit error: {err}"));
        #[cfg(debug_assertions)]
        eprintln!("sykCheck exited with error: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::is_allowed_broadcast_event;

    #[test]
    fn allows_known_internal_broadcast_events_only() {
        for evt in [
            "poe2:settings-updated",
            "poe2:meta-summary",
            "poe2:test-item",
            "poe2:read-clipboard",
            "poe2:refresh-metadata",
            "poe2:clear-cache",
            "poe2:mod-bound-update",
            "poe2:mod-roll-percent",
            "poe2:mod-bounds-search",
            "poe2:patch-data-updated",
        ] {
            assert!(is_allowed_broadcast_event(evt), "expected {evt} to be allowed");
        }
        assert!(!is_allowed_broadcast_event(""));
        assert!(!is_allowed_broadcast_event("poe2:item-captured"));
        assert!(!is_allowed_broadcast_event("sykcheck:toast"));
        assert!(!is_allowed_broadcast_event("tauri://close-requested"));
    }
}
