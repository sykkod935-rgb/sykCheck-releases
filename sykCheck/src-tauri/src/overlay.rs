use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use tauri::{PhysicalPosition, WebviewWindow};

#[cfg(target_os = "windows")]
use windows::Win32::{
    Foundation::{CloseHandle, BOOL, HWND, LPARAM, POINT, RECT},
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_INFORMATION,
        PROCESS_QUERY_LIMITED_INFORMATION,
    },
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_MOVE, MOUSEINPUT,
            VK_LBUTTON, VK_MENU, VK_RBUTTON,
        },
        WindowsAndMessaging::{
            BringWindowToTop, EnumWindows, GetAncestor, GetClassNameW, GetCursorPos,
            GetForegroundWindow, GetSystemMetrics, GetWindow, GetWindowLongW, GetWindowRect,
            GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            SetForegroundWindow, SetWindowLongW, SetWindowPos, ShowWindow, GA_ROOT, GA_ROOTOWNER,
            GWL_EXSTYLE, GWL_STYLE, GW_HWNDPREV, HWND_TOPMOST, SM_CXSCREEN, SM_CXVIRTUALSCREEN,
            SM_CYSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOW, SW_SHOWNOACTIVATE,
            WS_EX_TOPMOST, WS_MAXIMIZEBOX,
        },
    },
};

#[cfg(target_os = "windows")]
fn get_window_title(hwnd: HWND) -> String {
    if hwnd.0.is_null() {
        return String::new();
    }
    unsafe {
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, &mut buf);
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

#[cfg(target_os = "windows")]
fn get_window_class(hwnd: HWND) -> String {
    if hwnd.0.is_null() {
        return String::new();
    }
    unsafe {
        let mut buf = [0u16; 128];
        let len = GetClassNameW(hwnd, &mut buf);
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

#[cfg(target_os = "windows")]
fn get_process_exe_name(hwnd: HWND) -> Option<String> {
    if hwnd.0.is_null() {
        return None;
    }
    let mut pid: u32 = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || len == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        let exe = full.rsplit(['\\', '/']).next().unwrap_or(&full);
        Some(exe.to_lowercase())
    }
}

/// Strictly identifies the real Path of Exile 2 game window using Win32 Window Class
/// (`POEWindowClass`) or executable name (`pathofexile*.exe`) — never matching browser tabs!
#[cfg(target_os = "windows")]
fn is_real_poe2_hwnd(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    let cls = get_window_class(hwnd);
    if cls.eq_ignore_ascii_case("POEWindowClass") {
        return true;
    }
    if let Some(exe) = get_process_exe_name(hwnd)
        && exe.starts_with("pathofexile")
        && exe.ends_with(".exe")
    {
        return true;
    }
    false
}

#[cfg(target_os = "windows")]
pub fn get_foreground_window_title() -> String {
    let hwnd = unsafe { GetForegroundWindow() };
    get_window_title(hwnd)
}

#[cfg(not(target_os = "windows"))]
pub fn get_foreground_window_title() -> String {
    String::new()
}

#[cfg(target_os = "windows")]
pub fn is_poe2_foreground() -> bool {
    let hwnd = unsafe { GetForegroundWindow() };
    is_real_poe2_hwnd(hwnd)
}

#[cfg(not(target_os = "windows"))]
pub fn is_poe2_foreground() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn is_our_process_or_owned_hwnd(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    let self_pid = std::process::id();
    let check_pid = |h: HWND| -> bool {
        if h.0.is_null() {
            return false;
        }
        let mut pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(h, Some(&mut pid));
        }
        pid != 0 && pid == self_pid
    };

    if check_pid(hwnd) {
        return true;
    }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    if check_pid(root) {
        return true;
    }
    let root_owner = unsafe { GetAncestor(hwnd, GA_ROOTOWNER) };
    check_pid(root_owner)
}

#[cfg(target_os = "windows")]
pub fn is_poe2_or_overlay_foreground() -> bool {
    let hwnd = unsafe { GetForegroundWindow() };
    if is_real_poe2_hwnd(hwnd) || is_our_process_or_owned_hwnd(hwnd) {
        return true;
    }
    let title = get_window_title(hwnd).to_lowercase();
    title.starts_with("sykcheck")
}

/// Ultra-fast, non-blocking foreground check safe to call inside `WH_KEYBOARD_LL`:
/// uses ONLY kernel-cached Win32 calls (`GetForegroundWindow`, `GetClassNameW`,
/// `GetWindowThreadProcessId`, `GetAncestor`) — never sends cross-process `WM_GETTEXT`.
#[cfg(target_os = "windows")]
pub fn is_poe2_or_overlay_foreground_fast() -> bool {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return false;
    }
    if is_our_process_or_owned_hwnd(hwnd) {
        return true;
    }
    let cls = get_window_class(hwnd);
    if cls.eq_ignore_ascii_case("POEWindowClass") {
        return true;
    }
    if let Some(exe) = get_process_exe_name(hwnd)
        && exe.starts_with("pathofexile")
        && exe.ends_with(".exe")
    {
        return true;
    }
    false
}

#[cfg(not(target_os = "windows"))]
pub fn is_poe2_or_overlay_foreground() -> bool {
    false
}

#[cfg(not(target_os = "windows"))]
pub fn is_poe2_or_overlay_foreground_fast() -> bool {
    false
}

/// Returns true if PoE2 is running at a higher privilege level (e.g. Administrator)
/// than this overlay, which causes Windows UIPI to block WH_KEYBOARD_LL and SendInput.
#[cfg(target_os = "windows")]
pub fn is_poe2_uipi_blocked() -> bool {
    let Some(hwnd) = find_poe2_hwnd() else {
        return false;
    };
    let mut pid: u32 = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return false;
        }
        match OpenProcess(PROCESS_QUERY_INFORMATION, false, pid) {
            Ok(h) => {
                let _ = CloseHandle(h);
                false
            }
            Err(_) => true,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn is_poe2_uipi_blocked() -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn get_cursor_pos() -> (i32, i32) {
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_ok() {
            (pt.x, pt.y)
        } else {
            (200, 150)
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_cursor_pos() -> (i32, i32) {
    (200, 150)
}

#[cfg(target_os = "windows")]
pub fn get_virtual_screen_bounds() -> (i32, i32, i32, i32) {
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        (
            vx,
            vy,
            if vw > 0 { vw } else { 1920 },
            if vh > 0 { vh } else { 1080 },
        )
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_virtual_screen_bounds() -> (i32, i32, i32, i32) {
    (0, 0, 1920, 1080)
}

/// Returns the PC's primary monitor physical bounds `(0, 0, width, height)` (never spans across multiple monitors).
#[cfg(target_os = "windows")]
pub fn get_primary_screen_bounds() -> (i32, i32, i32, i32) {
    unsafe {
        let w = GetSystemMetrics(SM_CXSCREEN);
        let h = GetSystemMetrics(SM_CYSCREEN);
        (0, 0, if w > 0 { w } else { 1920 }, if h > 0 { h } else { 1080 })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_primary_screen_bounds() -> (i32, i32, i32, i32) {
    (0, 0, 1920, 1080)
}

/// Returns the PC's primary monitor physical bounds `(x, y, width, height)` via Tauri's monitor API,
/// falling back cleanly to Win32 `SM_CXSCREEN` / `SM_CYSCREEN`.
pub fn get_primary_monitor_bounds(window: &WebviewWindow) -> (i32, i32, i32, i32) {
    if let Ok(Some(mon)) = window.primary_monitor() {
        let pos = mon.position();
        let size = mon.size();
        if size.width > 0 && size.height > 0 {
            return (pos.x, pos.y, size.width as i32, size.height as i32);
        }
    }
    get_primary_screen_bounds()
}

/// Returns the PoE2 game window rectangle (x, y, width, height) when PoE2 is running
/// and not minimized, or falls back to the PC's primary monitor bounds.
#[cfg(target_os = "windows")]
pub fn get_game_or_screen_bounds() -> (i32, i32, i32, i32) {
    if let Some(hwnd) = find_poe2_hwnd()
        && !unsafe { IsIconic(hwnd) }.as_bool()
    {
        let mut rect = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut rect) }.is_ok() {
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w > 400 && h > 400 {
                return (rect.left, rect.top, w, h);
            }
        }
    }
    get_primary_screen_bounds()
}

#[cfg(not(target_os = "windows"))]
pub fn get_game_or_screen_bounds() -> (i32, i32, i32, i32) {
    get_primary_screen_bounds()
}

/// Strips WS_MAXIMIZEBOX so Windows 11 Aero Snap / Snap Layouts never trigger on the overlay.
#[cfg(target_os = "windows")]
pub fn disable_aero_snap(window: &WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let style = GetWindowLongW(HWND(hwnd.0), GWL_STYLE);
            let next = style & !(WS_MAXIMIZEBOX.0 as i32);
            if next != style {
                let _ = SetWindowLongW(HWND(hwnd.0), GWL_STYLE, next);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn disable_aero_snap(_window: &WebviewWindow) {}

/// Clamps the overlay window position strictly inside the PoE2 game window (or screen bounds).
pub fn clamp_overlay_to_bounds(window: &WebviewWindow) {
    let (bx, by, bw, bh) = get_game_or_screen_bounds();
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    let win_w = size.width as i32;
    let win_h = size.height as i32;
    let max_x = (bx + bw - win_w).max(bx);
    let max_y = (by + bh - win_h).max(by);
    let clamped_x = pos.x.clamp(bx, max_x);
    let clamped_y = pos.y.clamp(by, max_y);
    if clamped_x != pos.x || clamped_y != pos.y {
        let _ = window.set_position(PhysicalPosition::new(clamped_x, clamped_y));
    }
}

/// Returns `(x, y, width, height)` in physical pixels of the monitor currently containing the
/// mouse cursor, falling back to the primary monitor or game/screen bounds.
pub fn get_cursor_monitor_bounds(window: &WebviewWindow) -> (i32, i32, i32, i32) {
    let (cx, cy) = get_cursor_pos();
    if let Ok(monitors) = window.available_monitors() {
        for m in monitors {
            let pos = m.position();
            let size = m.size();
            let mx = pos.x;
            let my = pos.y;
            let mw = size.width as i32;
            let mh = size.height as i32;
            if cx >= mx && cx < mx + mw && cy >= my && cy < my + mh {
                return (mx, my, mw, mh);
            }
        }
    }
    if let Ok(Some(primary)) = window.primary_monitor() {
        let pos = primary.position();
        let size = primary.size();
        return (pos.x, pos.y, size.width as i32, size.height as i32);
    }
    get_game_or_screen_bounds()
}

/// Custom Win32 drag loop that moves the overlay smoothly with the mouse cursor while clamping
/// inside either the virtual desktop (`free_desktop = true`, for `settings`/`map_tablet`) or the
/// PoE2 game window (`free_desktop = false`). Completely bypasses Windows 11 Aero Snap.
#[cfg(target_os = "windows")]
pub fn start_clamped_drag(
    window: WebviewWindow,
    is_dragging: Arc<AtomicBool>,
    free_desktop: bool,
    on_finish: Option<Box<dyn FnOnce(i32, i32) + Send>>,
) {
    if is_dragging.swap(true, Ordering::SeqCst) {
        return;
    }

    std::thread::spawn(move || {
        struct DragReset(Arc<AtomicBool>);
        impl Drop for DragReset {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _guard = DragReset(is_dragging);

        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(raw_hwnd.0);

        let mut win_rect = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut win_rect) }.is_err() {
            return;
        }
        let start_wx = win_rect.left;
        let start_wy = win_rect.top;
        let win_w = (win_rect.right - win_rect.left).max(100);
        let win_h = (win_rect.bottom - win_rect.top).max(60);
        let (start_cx, start_cy) = get_cursor_pos();

        let (bx, by, bw, bh) = if free_desktop {
            get_virtual_screen_bounds()
        } else {
            get_game_or_screen_bounds()
        };
        let max_x = (bx + bw - win_w).max(bx);
        let max_y = (by + bh - win_h).max(by);

        let mut last_x = start_wx;
        let mut last_y = start_wy;

        // Bring dragged window cleanly above sibling overlays once at drag start
        unsafe {
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }

        // Loop while primary mouse button remains held down (SWP_NOZORDER prevents DWM flicker)
        while unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } < 0 {
            let (cx, cy) = get_cursor_pos();
            let nx = (start_wx + (cx - start_cx)).clamp(bx, max_x);
            let ny = (start_wy + (cy - start_cy)).clamp(by, max_y);

            if nx != last_x || ny != last_y {
                unsafe {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND(core::ptr::null_mut()),
                        nx,
                        ny,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER,
                    );
                }
                last_x = nx;
                last_y = ny;
            }
            std::thread::sleep(Duration::from_millis(6));
        }

        if let Some(cb) = on_finish {
            cb(last_x, last_y);
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn start_clamped_drag(
    _window: WebviewWindow,
    _is_dragging: Arc<AtomicBool>,
    _free_desktop: bool,
    _on_finish: Option<Box<dyn FnOnce(i32, i32) + Send>>,
) {
}

/// Safely brings `target_hwnd` to the foreground WITHOUT calling `AttachThreadInput`
/// (avoiding cross-process UI message queue deadlocks with DirectX games / WebView2).
#[cfg(target_os = "windows")]
fn bring_hwnd_to_front(target_hwnd: HWND) {
    unsafe {
        let _ = BringWindowToTop(target_hwnd);
        let _ = SetForegroundWindow(target_hwnd);
    }
}

/// Checks real Win32 visibility directly (never stale even after raw ShowWindow calls).
pub fn is_window_really_visible(window: &WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        return unsafe { IsWindowVisible(HWND(hwnd.0)) }.as_bool();
    }
    window.is_visible().unwrap_or(false)
}

/// Reliably hides any overlay window using BOTH Win32 `SW_HIDE` and Tauri `hide()`
/// so a window shown via `SW_SHOWNOACTIVATE` can never stay stuck on screen.
pub fn hide_overlay_window(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_HIDE);
        }
    }
    let _ = window.hide();
}

/// Returns true if either Left or Right mouse button is currently pressed down.
#[cfg(target_os = "windows")]
pub fn is_mouse_button_down() -> bool {
    unsafe {
        GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0 || GetAsyncKeyState(VK_RBUTTON.0 as i32) < 0
    }
}

#[cfg(not(target_os = "windows"))]
pub fn is_mouse_button_down() -> bool {
    false
}

/// Returns true if either Alt key is currently held down (works even when PoE 2 holds focus).
#[cfg(target_os = "windows")]
pub fn is_alt_key_down() -> bool {
    unsafe { GetAsyncKeyState(VK_MENU.0 as i32) < 0 }
}

#[cfg(not(target_os = "windows"))]
pub fn is_alt_key_down() -> bool {
    false
}

/// Returns true if the screen point `(x, y)` lies inside `window`'s physical bounding rectangle.
#[cfg(target_os = "windows")]
pub fn is_point_in_window(window: &WebviewWindow, x: i32, y: i32) -> bool {
    if let Ok(raw_hwnd) = window.hwnd() {
        let mut rect = RECT::default();
        if unsafe { GetWindowRect(HWND(raw_hwnd.0), &mut rect) }.is_ok() {
            return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        }
    }
    false
}

#[cfg(not(target_os = "windows"))]
pub fn is_point_in_window(_window: &WebviewWindow, _x: i32, _y: i32) -> bool {
    false
}

/// Nudges the OS mouse input by (+1, 0) then (-1, 0) so PoE2 immediately refreshes
/// its hovered-item tooltip right after regaining foreground focus without moving the cursor.
#[cfg(target_os = "windows")]
pub fn nudge_cursor_for_hover() {
    let make_move = |dx: i32| INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy: 0,
                mouseData: 0,
                dwFlags: MOUSEEVENTF_MOVE,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let size = std::mem::size_of::<INPUT>() as i32;
    unsafe {
        let _ = SendInput(&[make_move(1)], size);
        std::thread::sleep(Duration::from_millis(8));
        let _ = SendInput(&[make_move(-1)], size);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn nudge_cursor_for_hover() {}

/// Saved physical window dimensions persisted across overlay toggles and app restarts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct SavedWindowSize {
    pub width: u32,
    pub height: u32,
}

pub fn window_min_size(label: &str) -> (u32, u32) {
    match label {
        "map_tablet" => (400, 460),
        "settings" => (440, 500),
        _ => (340, 460),
    }
}

pub fn clamp_saved_window_size(
    label: &str,
    size: SavedWindowSize,
    bounds_w: i32,
    bounds_h: i32,
) -> SavedWindowSize {
    let (min_w, min_h) = window_min_size(label);
    let max_w = (bounds_w - 8).max(min_w as i32) as u32;
    let max_h = bounds_h.max(min_h as i32) as u32;
    SavedWindowSize {
        width: size.width.clamp(min_w, max_w),
        height: size.height.clamp(min_h, max_h),
    }
}

/// Pure layout computation for the Price Check (`main`) window:
/// honors the user's saved custom size when present, otherwise uses responsive PoE2 proportions
/// (~0.385 * H wide × ~0.80 * H tall), aligned beside the Inventory panel and flush with the top edge.
pub fn compute_price_check_layout_in_bounds(
    bounds: (i32, i32, i32, i32),
    saved_size: Option<SavedWindowSize>,
) -> (SavedWindowSize, i32, i32) {
    let (bx, by, bw, bh) = bounds;
    let inv_width = ((bh as f64) * 0.606).round() as i32;
    let gap = 8;

    let (target_w, target_h) = if let Some(saved) = saved_size {
        let clamped = clamp_saved_window_size("main", saved, bw, bh);
        (clamped.width as i32, clamped.height as i32)
    } else {
        let max_avail_w = (bw - inv_width - gap - 8).max(340);
        let default_w = (((bh as f64) * 0.385).round() as i32).clamp(340, max_avail_w);
        let default_h = (((bh as f64) * 0.80).round() as i32).clamp(460, bh.max(460));
        (default_w, default_h)
    };

    let inv_left = bx + bw - inv_width;
    let min_x = bx + 4;
    let max_x = (bx + bw - target_w - 4).max(min_x);
    let x = (inv_left - target_w - gap).clamp(min_x, max_x);

    // Flush with the exact top edge of the PoE 2 game window across all resolutions
    let y = by;

    (
        SavedWindowSize {
            width: target_w as u32,
            height: target_h as u32,
        },
        x,
        y,
    )
}

pub fn compute_price_check_layout(
    saved_size: Option<SavedWindowSize>,
) -> (SavedWindowSize, i32, i32) {
    compute_price_check_layout_in_bounds(get_game_or_screen_bounds(), saved_size)
}

/// Applies the computed `(x, y)` position to `window` without altering its size.
pub fn move_window_if_needed(window: &WebviewWindow, x: i32, y: i32) {
    let needs_move = match window.outer_position() {
        Ok(pos) => (pos.x - x).abs() > 1 || (pos.y - y).abs() > 1,
        Err(_) => true,
    };
    if needs_move {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// Shows the Price Check window topmost WITHOUT stealing keyboard/mouse focus from PoE 2
/// (`SW_SHOWNOACTIVATE`), preserving whatever size was already applied.
pub fn show_price_check_no_activate(window: &WebviewWindow) -> (i32, i32) {
    let (cx, cy) = get_cursor_pos();

    let _ = window.unminimize();
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        return (cx, cy);
    }

    let _ = window.set_always_on_top(true);
    let _ = window.show();
    (cx, cy)
}

/// Immediately ensures a pinned overlay window stays strictly topmost over the game.
pub fn set_window_topmost_pinned(window: &WebviewWindow) {
    let _ = window.set_always_on_top(true);
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

/// Centers a window both horizontally and vertically on the monitor currently under the mouse cursor.
pub fn position_centered_on_cursor_monitor(window: &WebviewWindow, fallback_w: i32, fallback_h: i32) {
    let (bx, by, bw, bh) = get_cursor_monitor_bounds(window);
    let (win_w, win_h) = match window.outer_size() {
        Ok(size) if size.width > 100 && size.height > 100 => {
            (size.width as i32, size.height as i32)
        }
        _ => (fallback_w, fallback_h),
    };
    let min_x = bx + 8;
    let max_x = (bx + bw - win_w - 8).max(min_x);
    let min_y = by + 8;
    let max_y = (by + bh - win_h - 8).max(min_y);

    let x = (bx + (bw - win_w) / 2).clamp(min_x, max_x);
    let y = (by + (bh - win_h) / 2).clamp(min_y, max_y);
    move_window_if_needed(window, x, y);
}

/// Shows the Settings window centered on the monitor under the cursor (and freely draggable afterward).
pub fn show_settings_centered(window: &WebviewWindow) {
    position_centered_on_cursor_monitor(window, 540, 640);
    let _ = window.unminimize();
    let _ = window.set_always_on_top(true);
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOW);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE,
            );
        }
        bring_hwnd_to_front(HWND(hwnd.0));
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Shows a standalone overlay window (Map & Tablet):
/// - If a user-saved position exists, restores it (clamped inside the virtual desktop).
/// - Otherwise centers it cleanly on the monitor currently under the mouse cursor.
pub fn show_standalone_window(window: &WebviewWindow, saved_pos: Option<(i32, i32)>) {
    if let Some((sx, sy)) = saved_pos {
        let (bx, by, bw, bh) = get_virtual_screen_bounds();
        let (win_w, win_h) = match window.outer_size() {
            Ok(size) if size.width > 100 && size.height > 100 => {
                (size.width as i32, size.height as i32)
            }
            _ => (500, 680),
        };
        let max_x = (bx + bw - win_w).max(bx);
        let max_y = (by + bh - win_h).max(by);
        move_window_if_needed(window, sx.clamp(bx, max_x), sy.clamp(by, max_y));
    } else {
        position_centered_on_cursor_monitor(window, 500, 680);
    }

    let _ = window.unminimize();
    let _ = window.set_always_on_top(true);
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOW);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE,
            );
        }
        bring_hwnd_to_front(HWND(hwnd.0));
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Positions and shows the click-through highlight marker right over the hovered item
/// using physical DPI-accurate centering and SW_SHOWNOACTIVATE so it never steals focus.
pub fn show_item_highlight_at(highlight: &WebviewWindow, cx: i32, cy: i32) {
    let (half_w, half_h) = match highlight.outer_size() {
        Ok(size) if size.width > 0 && size.height > 0 => {
            ((size.width / 2) as i32, (size.height / 2) as i32)
        }
        _ => (34, 34),
    };

    let _ = highlight.set_ignore_cursor_events(true);
    let _ = highlight.set_position(PhysicalPosition::new(cx - half_w, cy - half_h));

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = highlight.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        return;
    }

    let _ = highlight.set_always_on_top(true);
    let _ = highlight.show();
}

pub fn hide_item_highlight(highlight: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = highlight.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_HIDE);
        }
    }
    let _ = highlight.hide();
}

/// Computes the bottom-center physical position for the status toast inside any monitor/game bounds.
pub fn compute_toast_bottom_center_pos(
    bx: i32,
    by: i32,
    bw: i32,
    bh: i32,
    win_w: i32,
    win_h: i32,
) -> (i32, i32) {
    let x = bx + ((bw - win_w) / 2).max(0);
    let bottom_margin = ((bh as f64) * 0.05).round().clamp(36.0, 72.0) as i32;
    let y = (by + bh - win_h - bottom_margin).max(by + 12);
    (x, y)
}

/// Shows the click-through status toast cleanly at the bottom-center of the PC's primary monitor
/// across all resolutions, using SW_SHOWNOACTIVATE so it never steals focus or interrupts gameplay.
pub fn show_toast_bottom_center(toast: &WebviewWindow) {
    let (bx, by, bw, bh) = get_primary_monitor_bounds(toast);
    let (win_w, win_h) = match toast.outer_size() {
        Ok(size) if size.width > 50 && size.height > 20 => {
            (size.width as i32, size.height as i32)
        }
        _ => (310, 68),
    };
    let (x, y) = compute_toast_bottom_center_pos(bx, by, bw, bh, win_w, win_h);

    let _ = toast.set_ignore_cursor_events(true);
    let _ = toast.set_position(PhysicalPosition::new(x, y));

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = toast.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        return;
    }

    let _ = toast.set_always_on_top(true);
    let _ = toast.show();
}

/// Positions and displays the ultra-compact detached mod min/max strip to the LEFT of `main`,
/// vertically aligned to `anchor_top_offset` (physical px from `main`'s top edge) so every
/// `[ min ] [ max ]` row sits flush with its matching modifier line in `main`.
pub fn show_mod_bounds_beside_main(
    bounds_win: &WebviewWindow,
    main: &WebviewWindow,
    anchor_top_offset: Option<i32>,
    target_height: Option<u32>,
    target_width: Option<u32>,
) {
    let (bx, by, bw, bh) = get_game_or_screen_bounds();

    let desired_w = target_width
        .map(|w| w.clamp(18, 220))
        .unwrap_or_else(|| {
            bounds_win
                .outer_size()
                .map(|s| s.width.clamp(18, 220))
                .unwrap_or(132)
        });
    let max_h = (bh - 24).max(120) as u32;
    let desired_h = target_height
        .map(|h| h.clamp(56, max_h.min(720)))
        .unwrap_or_else(|| {
            bounds_win
                .outer_size()
                .map(|s| s.height.clamp(56, max_h.min(720)))
                .unwrap_or(240)
        });

    let needs_resize = bounds_win
        .outer_size()
        .map(|s| {
            (s.width as i32 - desired_w as i32).abs() > 1
                || (s.height as i32 - desired_h as i32).abs() > 1
        })
        .unwrap_or(true);
    if needs_resize {
        let _ = bounds_win.set_size(tauri::PhysicalSize::new(desired_w, desired_h));
    }

    let panel_w = desired_w as i32;
    let panel_h = desired_h as i32;
    let (main_x, main_y, main_w) = match (main.outer_position(), main.outer_size()) {
        (Ok(p), Ok(s)) => (p.x, p.y, s.width as i32),
        _ => (bx + 200, by, 416),
    };

    // Sit flush against the left edge of `main` so the slide-in/out drawer tucks right into it
    let gap = 0;
    let left_x = main_x - panel_w - gap;
    let right_x = main_x + main_w + gap;
    let min_x = bx + 4;
    let max_x = (bx + bw - panel_w - 4).max(min_x);
    let x = if left_x >= min_x {
        left_x
    } else if right_x <= max_x {
        right_x
    } else {
        left_x.clamp(min_x, max_x)
    };

    let min_y = by + 4;
    let max_y = (by + bh - panel_h - 4).max(min_y);
    let y = (main_y + anchor_top_offset.unwrap_or(44)).clamp(min_y, max_y);
    move_window_if_needed(bounds_win, x, y);

    let _ = bounds_win.unminimize();
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = bounds_win.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        return;
    }
    let _ = bounds_win.set_always_on_top(true);
    let _ = bounds_win.show();
}

pub fn hide_toast_window(toast: &WebviewWindow) {
    hide_item_highlight(toast);
}

/// Positions and displays the detached listing item card window cleanly beside the `main`
/// overlay (preferring the LEFT side of `main`, falling back to RIGHT if near left edge)
/// using `SW_SHOWNOACTIVATE` so hovering rows never steals focus.
pub fn show_listing_card_beside_main(
    card: &WebviewWindow,
    main: &WebviewWindow,
    anchor_y_ratio: f64,
    keep_existing_pos: bool,
) {
    if !keep_existing_pos {
        let (bx, by, bw, bh) = get_game_or_screen_bounds();
        let (card_w, card_h) = match card.outer_size() {
            Ok(s) if s.width > 120 && s.height > 120 => (s.width as i32, s.height as i32),
            _ => (384, 520),
        };
        let (main_x, main_y, main_w, main_h) = match (main.outer_position(), main.outer_size()) {
            (Ok(p), Ok(s)) => (p.x, p.y, s.width as i32, s.height as i32),
            _ => (bx + 200, by, 416, 800),
        };

        let gap = 8;
        let left_x = main_x - card_w - gap;
        let right_x = main_x + main_w + gap;
        let min_x = bx + 4;
        let max_x = (bx + bw - card_w - 4).max(min_x);
        let x = if left_x >= min_x {
            left_x
        } else if right_x <= max_x {
            right_x
        } else {
            left_x.clamp(min_x, max_x)
        };

        let ratio = anchor_y_ratio.clamp(0.0, 1.0);
        let anchor_y = main_y + ((main_h as f64) * ratio).round() as i32 - card_h / 2;
        let min_y = by + 4;
        let max_y = (by + bh - card_h - 4).max(min_y);
        let y = anchor_y.clamp(min_y, max_y);
        move_window_if_needed(card, x, y);
    } else {
        clamp_overlay_to_bounds(card);
    }

    let _ = card.unminimize();
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = card.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        return;
    }
    let _ = card.set_always_on_top(true);
    let _ = card.show();
}

/// Shows an overlay window above PoE2 without stealing keyboard focus (used when restoring
/// after Alt-Tabbing back into PoE2).
pub fn show_window_no_activate(window: &WebviewWindow) {
    clamp_overlay_to_bounds(window);
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(hwnd.0), SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                HWND(hwnd.0),
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        return;
    }
    let _ = window.set_always_on_top(true);
    let _ = window.show();
}



/// Finds the visible Path of Exile 2 game window handle using Window Class / Process EXE.
#[cfg(target_os = "windows")]
pub fn find_poe2_hwnd() -> Option<HWND> {
    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if unsafe { IsWindowVisible(hwnd) }.as_bool() && is_real_poe2_hwnd(hwnd) {
            let target = lparam.0 as *mut isize;
            unsafe {
                *target = hwnd.0 as isize;
            }
            return BOOL(0);
        }
        BOOL(1)
    }

    let mut found: isize = 0;
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut found as *mut isize as isize));
    }
    if found != 0 {
        Some(HWND(found as *mut std::ffi::c_void))
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
pub fn is_poe2_running() -> bool {
    find_poe2_hwnd().is_some()
}

#[cfg(not(target_os = "windows"))]
pub fn is_poe2_running() -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn is_poe2_minimized() -> bool {
    find_poe2_hwnd()
        .map(|h| unsafe { IsIconic(h) }.as_bool())
        .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
pub fn is_poe2_minimized() -> bool {
    false
}

/// Checks whether `window` lost `WS_EX_TOPMOST` or actually fell behind the PoE2 window.
/// Only calls `SetWindowPos(HWND_TOPMOST)` when genuinely needed so overlapping overlay
/// windows never fight over Z-order or flicker!
#[cfg(target_os = "windows")]
pub fn enforce_topmost_if_needed(window: &WebviewWindow) {
    let Ok(raw_hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(raw_hwnd.0);
    let poe2_hwnd = find_poe2_hwnd();

    unsafe {
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        let is_topmost = (ex_style & WS_EX_TOPMOST.0) != 0;

        let mut behind_poe2 = false;
        if let Some(game_hwnd) = poe2_hwnd {
            // Walk up Z-order (GW_HWNDPREV) to see if PoE2 is currently stacked above us
            let mut cur = hwnd;
            for _ in 0..64 {
                match GetWindow(cur, GW_HWNDPREV) {
                    Ok(prev) if !prev.0.is_null() => {
                        if prev == game_hwnd {
                            behind_poe2 = true;
                            break;
                        }
                        cur = prev;
                    }
                    _ => break,
                }
            }
        }

        if !is_topmost || behind_poe2 {
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn enforce_topmost_if_needed(_window: &WebviewWindow) {}

/// Returns focus back to the Path of Exile 2 game window after hiding the overlay.
#[cfg(target_os = "windows")]
pub fn focus_poe2_window() {
    if let Some(hwnd) = find_poe2_hwnd() {
        bring_hwnd_to_front(hwnd);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn focus_poe2_window() {}

const ALLOWED_EXTERNAL_HOSTS: &[&str] = &[
    "pathofexile.com",
    "www.pathofexile.com",
    "poe.ninja",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

/// Validates an external URL using `reqwest::Url` (RFC 3986 / WHATWG parser):
/// - Strict `https` scheme only
/// - Rejects embedded credentials (`user@host`), custom ports, and control chars
/// - Matches exact allowed hostnames only
pub fn validate_external_https_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid external URL".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Malformed external URL".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Only https:// URLs are allowed".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with credentials are not allowed".to_string());
    }
    if parsed.port().is_some() {
        return Err("URLs with explicit ports are not allowed".to_string());
    }
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| "External URL is missing a host".to_string())?;
    if !ALLOWED_EXTERNAL_HOSTS.contains(&host.as_str()) {
        return Err(format!("External host is not allowed: {host}"));
    }
    Ok(parsed.into())
}

/// Opens a validated HTTPS URL in the user's default browser using native Win32 ShellExecuteW.
#[cfg(target_os = "windows")]
pub fn open_https_url(url: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let safe_url = validate_external_https_url(url)?;
    let op: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let target: Vec<u16> = safe_url.encode_utf16().chain(std::iter::once(0)).collect();
    let res = unsafe {
        ShellExecuteW(
            HWND(core::ptr::null_mut()),
            PCWSTR(op.as_ptr()),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err("Failed to open browser URL".to_string());
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn open_https_url(url: &str) -> Result<(), String> {
    let _ = validate_external_https_url(url)?;
    Err("Not supported on this OS".to_string())
}

/// Zero-polling Win32 foreground/minimize event listener (`SetWinEventHook`).
/// Consumes 0.00% CPU while playing PoE 2 — wakes up ONLY when Windows switches
/// the foreground window or minimizes/restores a window (Alt-Tab, launching PoE 2, etc.).
#[cfg(target_os = "windows")]
mod fg_hook {
    use std::sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{self, SyncSender},
        OnceLock,
    };
    use windows::Win32::{
        Foundation::HWND,
        System::Threading::GetCurrentThreadId,
        UI::{
            Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
            WindowsAndMessaging::{
                DispatchMessageW, GetMessageW, PostThreadMessageW, TranslateMessage,
                EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART, MSG,
                WINEVENT_OUTOFCONTEXT, WM_QUIT,
            },
        },
    };

    static EVENT_TX: OnceLock<SyncSender<()>> = OnceLock::new();
    static HOOK_TID: AtomicU32 = AtomicU32::new(0);

    unsafe extern "system" fn win_event_proc(
        _hook: HWINEVENTHOOK,
        event: u32,
        _hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _id_event_thread: u32,
        _dwms_event_time: u32,
    ) {
        if (event == EVENT_SYSTEM_FOREGROUND
            || event == EVENT_SYSTEM_MINIMIZESTART
            || event == EVENT_SYSTEM_MINIMIZEEND)
            && let Some(tx) = EVENT_TX.get()
        {
            let _ = tx.try_send(());
        }
    }

    pub fn start(on_change: impl Fn() + Send + 'static) {
        let (tx, rx) = mpsc::sync_channel::<()>(1);
        let _ = EVENT_TX.set(tx);

        std::thread::spawn(move || {
            // Run once on startup to initialize game status
            on_change();
            while rx.recv().is_ok() {
                on_change();
            }
        });

        std::thread::spawn(move || unsafe {
            let tid = GetCurrentThreadId();
            HOOK_TID.store(tid, Ordering::SeqCst);

            let h_fg = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(win_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            let h_min = SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART,
                EVENT_SYSTEM_MINIMIZEEND,
                None,
                Some(win_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            if !h_fg.is_invalid() {
                let _ = UnhookWinEvent(h_fg);
            }
            if !h_min.is_invalid() {
                let _ = UnhookWinEvent(h_min);
            }
        });
    }

    pub fn stop() {
        let tid = HOOK_TID.swap(0, Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(
                    tid,
                    WM_QUIT,
                    windows::Win32::Foundation::WPARAM(0),
                    windows::Win32::Foundation::LPARAM(0),
                );
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub fn start_foreground_event_hook(on_change: impl Fn() + Send + 'static) {
    fg_hook::start(on_change);
}

#[cfg(target_os = "windows")]
pub fn stop_foreground_event_hook() {
    fg_hook::stop();
}

#[cfg(not(target_os = "windows"))]
pub fn start_foreground_event_hook(on_change: impl Fn() + Send + 'static) {
    on_change();
}

#[cfg(not(target_os = "windows"))]
pub fn stop_foreground_event_hook() {}

#[cfg(test)]
mod tests {
    use super::{
        clamp_saved_window_size, compute_price_check_layout_in_bounds, validate_external_https_url,
        SavedWindowSize,
    };

    #[test]
    fn preserves_user_resized_price_check_dimensions_within_game_bounds() {
        let bounds = (0, 0, 1920, 1080);

        // Without saved size, uses responsive default beside inventory
        let (default_size, _, default_y) = compute_price_check_layout_in_bounds(bounds, None);
        assert_eq!(default_size.width, 416);
        assert_eq!(default_size.height, 864);
        assert_eq!(default_y, 0);

        // With user-saved custom size, honors exact custom dimensions
        let custom = SavedWindowSize {
            width: 560,
            height: 940,
        };
        let (applied, x, y) = compute_price_check_layout_in_bounds(bounds, Some(custom));
        assert_eq!(applied, custom);
        assert!(x >= 4);
        assert_eq!(y, 0);

        // Oversized or undersized saved values clamp safely to min/screen bounds
        let clamped_huge = clamp_saved_window_size(
            "main",
            SavedWindowSize {
                width: 4000,
                height: 3000,
            },
            1920,
            1080,
        );
        assert_eq!(clamped_huge.width, 1912);
        assert_eq!(clamped_huge.height, 1080);

        let clamped_tiny = clamp_saved_window_size(
            "settings",
            SavedWindowSize {
                width: 100,
                height: 100,
            },
            1920,
            1080,
        );
        assert_eq!(clamped_tiny.width, 440);
        assert_eq!(clamped_tiny.height, 500);
    }

    #[test]
    fn accepts_legitimate_poe2_and_github_https_urls() {
        assert!(validate_external_https_url(
            "https://www.pathofexile.com/trade2/search/poe2/Standard/AbCd123"
        )
        .is_ok());
        assert!(validate_external_https_url(
            "https://poe.ninja/poe2/economy/standard/currency"
        )
        .is_ok());
        assert!(validate_external_https_url(
            "https://github.com/sykkod935-rgb/sykCheck-releases/releases/latest"
        )
        .is_ok());
        assert!(validate_external_https_url(
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/installer.exe"
        )
        .is_ok());
        assert!(validate_external_https_url(
            "https://release-assets.githubusercontent.com/github-production-release-asset/installer.exe"
        )
        .is_ok());
    }

    #[test]
    fn rejects_untrusted_schemes_credentials_ports_and_spoofed_hosts() {
        for bad in [
            "",
            "http://www.pathofexile.com/trade2",
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "https://github.com@evil.example/path",
            "https://user:pass@github.com/path",
            "https://github.com.evil.example/path",
            "https://evil-github.com/path",
            "https://www.pathofexile.com:8443/trade2",
            "https://evil.example/https://github.com/foo",
            "not a url",
        ] {
            assert!(
                validate_external_https_url(bad).is_err(),
                "expected URL to be rejected: {bad}"
            );
        }
    }

    #[test]
    fn centers_toast_at_bottom_across_resolutions() {
        use super::compute_toast_bottom_center_pos;
        // 1920x1080
        let (x1080, y1080) = compute_toast_bottom_center_pos(0, 0, 1920, 1080, 310, 68);
        assert_eq!(x1080, (1920 - 310) / 2);
        assert_eq!(y1080, 1080 - 68 - 54);
        // 2560x1440
        let (x1440, y1440) = compute_toast_bottom_center_pos(0, 0, 2560, 1440, 310, 68);
        assert_eq!(x1440, (2560 - 310) / 2);
        assert_eq!(y1440, 1440 - 68 - 72);
        // 3840x2160 (4K)
        let (x4k, y4k) = compute_toast_bottom_center_pos(0, 0, 3840, 2160, 310, 68);
        assert_eq!(x4k, (3840 - 310) / 2);
        assert_eq!(y4k, 2160 - 68 - 72);
        // Secondary offset monitor (3440x1440 at x=1920)
        let (x_uw, _) = compute_toast_bottom_center_pos(1920, 0, 3440, 1440, 310, 68);
        assert_eq!(x_uw, 1920 + (3440 - 310) / 2);
    }
}
