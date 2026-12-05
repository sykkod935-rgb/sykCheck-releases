use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};

#[derive(Debug, Clone)]
pub struct ParsedKeyCombo {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub vk: u32,
}

#[derive(Debug, Clone)]
pub enum HookAction {
    PriceCheck,
    ToggleSettings,
    ToggleMapTablet,
    CloseVisibleOverlays,
    ChatMacro { text: String, press_enter: bool },
}

#[derive(Clone)]
pub struct HookContext {
    pub bindings: Arc<Mutex<Vec<HookBinding>>>,
    pub only_in_game: Arc<AtomicBool>,
    pub poe2_or_overlay_active: Arc<AtomicBool>,
    pub any_overlay_visible: Arc<AtomicBool>,
    pub typing_in_input: Arc<AtomicBool>,
    pub paused: Arc<AtomicBool>,
    pub capturing_clipboard: Arc<AtomicBool>,
    pub user_released_lctrl: Arc<AtomicBool>,
    pub hook_installed: Arc<AtomicBool>,
    pub last_event: Arc<Mutex<String>>,
}

#[derive(Debug, Clone)]
pub struct HookBinding {
    pub label: String,
    pub combo: ParsedKeyCombo,
    pub action: HookAction,
}

pub fn parse_hotkey_string(input: &str) -> Option<ParsedKeyCombo> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut vk: Option<u32> = None;

    for raw_part in trimmed.split('+') {
        let p = raw_part.trim().to_uppercase();
        match p.as_str() {
            "CTRL" | "CONTROL" => ctrl = true,
            "ALT" => alt = true,
            "SHIFT" => shift = true,
            "SPACE" => vk = Some(0x20),
            "TAB" => vk = Some(0x09),
            "ENTER" | "RETURN" => vk = Some(0x0D),
            "ESC" | "ESCAPE" => vk = Some(0x1B),
            "BACKSPACE" => vk = Some(0x08),
            "DELETE" => vk = Some(0x2E),
            "INSERT" => vk = Some(0x2D),
            "HOME" => vk = Some(0x24),
            "END" => vk = Some(0x23),
            "PAGEUP" => vk = Some(0x21),
            "PAGEDOWN" => vk = Some(0x22),
            "`" | "BACKQUOTE" | "TILDE" => vk = Some(0xC0),
            "-" | "MINUS" => vk = Some(0xBD),
            "=" | "EQUAL" => vk = Some(0xBB),
            "[" | "BRACKETLEFT" => vk = Some(0xDB),
            "]" | "BRACKETRIGHT" => vk = Some(0xDD),
            ";" | "SEMICOLON" => vk = Some(0xBA),
            "'" | "QUOTE" => vk = Some(0xDE),
            "," | "COMMA" => vk = Some(0xBC),
            "." | "PERIOD" => vk = Some(0xBE),
            "/" | "SLASH" => vk = Some(0xBF),
            "\\" | "BACKSLASH" => vk = Some(0xDC),
            s if s.starts_with("NUMPAD") && s.len() == 7 => {
                if let Ok(n) = s[6..].parse::<u32>()
                    && n <= 9
                {
                    vk = Some(0x60 + n);
                }
            }
            s if s.starts_with('F') && s.len() <= 3 => {
                if let Ok(n) = s[1..].parse::<u32>()
                    && (1..=24).contains(&n)
                {
                    vk = Some(0x70 + (n - 1));
                }
            }
            s => {
                let mut chars = s.chars();
                if let (Some(ch), None) = (chars.next(), chars.next())
                    && ch.is_ascii_alphanumeric()
                {
                    vk = Some(ch as u32);
                }
            }
        }
    }

    vk.map(|code| ParsedKeyCombo {
        ctrl,
        alt,
        shift,
        vk: code,
    })
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use crate::overlay;
    use std::sync::mpsc::Sender;
    use windows::Win32::{
        Foundation::{LPARAM, LRESULT, WPARAM},
        System::{SystemInformation::GetTickCount64, Threading::GetCurrentThreadId},
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_MENU,
                VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_SHIFT,
            },
            WindowsAndMessaging::{
                CallNextHookEx, DispatchMessageW, GetMessageW, PostThreadMessageW,
                SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG,
                WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN, WM_SYSKEYUP,
            },
        },
    };

    struct HookGlobals {
        bindings: Arc<Mutex<Vec<HookBinding>>>,
        only_in_game: Arc<AtomicBool>,
        poe2_or_overlay_active: Arc<AtomicBool>,
        any_overlay_visible: Arc<AtomicBool>,
        typing_in_input: Arc<AtomicBool>,
        paused: Arc<AtomicBool>,
        capturing_clipboard: Arc<AtomicBool>,
        user_released_lctrl: Arc<AtomicBool>,
        last_event: Arc<Mutex<String>>,
        swallowed_vks: [AtomicBool; 256],
        swallowed_last_ms: [AtomicU64; 256],
        // Hook-stream modifier timestamps (ms, 0 = released) so fast combos like Shift+Space
        // never race against GetAsyncKeyState lag, while auto-expiring if a KEYUP is ever lost.
        lshift_down_ms: AtomicU64,
        rshift_down_ms: AtomicU64,
        lctrl_down_ms: AtomicU64,
        rctrl_down_ms: AtomicU64,
        lalt_down_ms: AtomicU64,
        ralt_down_ms: AtomicU64,
        tx: Sender<HookAction>,
    }

    static GLOBALS: OnceLock<HookGlobals> = OnceLock::new();
    static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);

    fn now_tick_ms() -> u64 {
        unsafe { GetTickCount64() }
    }

    fn is_vk_down(vk: i32) -> bool {
        unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 }
    }

    fn is_modifier_recently_tracked(down_ms: &AtomicU64, now_ms: u64) -> bool {
        let ts = down_ms.load(Ordering::Relaxed);
        ts != 0 && now_ms.saturating_sub(ts) <= 350
    }

    fn is_ctrl_down(globals: &HookGlobals, now_ms: u64) -> bool {
        is_vk_down(VK_LCONTROL.0 as i32)
            || is_vk_down(VK_RCONTROL.0 as i32)
            || is_vk_down(VK_CONTROL.0 as i32)
            || is_modifier_recently_tracked(&globals.lctrl_down_ms, now_ms)
            || is_modifier_recently_tracked(&globals.rctrl_down_ms, now_ms)
    }

    fn is_shift_down(globals: &HookGlobals, now_ms: u64) -> bool {
        is_vk_down(VK_LSHIFT.0 as i32)
            || is_vk_down(VK_RSHIFT.0 as i32)
            || is_vk_down(VK_SHIFT.0 as i32)
            || is_modifier_recently_tracked(&globals.lshift_down_ms, now_ms)
            || is_modifier_recently_tracked(&globals.rshift_down_ms, now_ms)
    }

    fn is_alt_down(globals: &HookGlobals, kb: &KBDLLHOOKSTRUCT, now_ms: u64) -> bool {
        // LLKHF_ALTDOWN (0x20) is set directly on the hook packet by Windows
        (kb.flags.0 & 0x20) != 0
            || is_vk_down(VK_LMENU.0 as i32)
            || is_vk_down(VK_RMENU.0 as i32)
            || is_vk_down(VK_MENU.0 as i32)
            || is_modifier_recently_tracked(&globals.lalt_down_ms, now_ms)
            || is_modifier_recently_tracked(&globals.ralt_down_ms, now_ms)
    }

    fn update_modifier_track(globals: &HookGlobals, vk: u32, is_down: bool, now_ms: u64) {
        let val = if is_down { now_ms.max(1) } else { 0 };
        match vk {
            x if x == VK_LSHIFT.0 as u32 => globals.lshift_down_ms.store(val, Ordering::Relaxed),
            x if x == VK_RSHIFT.0 as u32 => globals.rshift_down_ms.store(val, Ordering::Relaxed),
            x if x == VK_LCONTROL.0 as u32 => globals.lctrl_down_ms.store(val, Ordering::Relaxed),
            x if x == VK_RCONTROL.0 as u32 => globals.rctrl_down_ms.store(val, Ordering::Relaxed),
            x if x == VK_LMENU.0 as u32 => globals.lalt_down_ms.store(val, Ordering::Relaxed),
            x if x == VK_RMENU.0 as u32 => globals.ralt_down_ms.store(val, Ordering::Relaxed),
            _ => {}
        }
    }

    /// Ultra-fast, non-blocking WH_KEYBOARD_LL callback:
    /// - Never calls blocking Mutex::lock() (uses try_lock())
    /// - Never calls cross-window GetWindowTextW()
    ///
    /// Keeps callback latency minimal so Windows LowLevelHooksTimeout (~300ms) never uninstalls our hook.
    unsafe extern "system" fn ll_keyboard_proc(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code >= 0
            && let Some(globals) = GLOBALS.get()
        {
            let msg = w_param.0 as u32;
            let kb = unsafe { &*(l_param.0 as *const KBDLLHOOKSTRUCT) };
            // Ignore injected keys (like our own SendInput Ctrl+Alt+C / Ctrl+V!)
            let is_injected = (kb.flags.0 & 0x10) != 0;

            if !is_injected {
                let vk = kb.vkCode;
                let vk_idx = (vk & 0xFF) as usize;
                let now_ms = now_tick_ms();

                if msg == WM_KEYUP || msg == WM_SYSKEYUP {
                    update_modifier_track(globals, vk, false, now_ms);
                    // If user lifts physical Left Ctrl right during our ~35ms Ctrl+Alt+C copy,
                    // defer the release until VK_C finishes so bare 'C' never opens Character Stats
                    // (without ever touching Right Ctrl!).
                    if vk == VK_LCONTROL.0 as u32
                        && globals.capturing_clipboard.load(Ordering::SeqCst)
                    {
                        globals.user_released_lctrl.store(true, Ordering::SeqCst);
                        return LRESULT(1);
                    }
                    if globals.swallowed_vks[vk_idx].swap(false, Ordering::Relaxed) {
                        globals.swallowed_last_ms[vk_idx].store(0, Ordering::Relaxed);
                        return LRESULT(1);
                    }
                    return unsafe { CallNextHookEx(None, n_code, w_param, l_param) };
                }

                if msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN {
                    update_modifier_track(globals, vk, true, now_ms);
                }

                if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
                    && !globals.paused.load(Ordering::Relaxed)
                {
                    // Suppress key auto-repeat while a swallowed hotkey is still held down,
                    // while auto-recovering if a KEYUP was ever lost (> 650ms gap since last repeat).
                    if globals.swallowed_vks[vk_idx].load(Ordering::Relaxed) {
                        let last_ms = globals.swallowed_last_ms[vk_idx].load(Ordering::Relaxed);
                        if last_ms != 0 && now_ms.saturating_sub(last_ms) <= 650 {
                            globals.swallowed_last_ms[vk_idx].store(now_ms, Ordering::Relaxed);
                            return LRESULT(1);
                        }
                        globals.swallowed_vks[vk_idx].store(false, Ordering::Relaxed);
                        globals.swallowed_last_ms[vk_idx].store(0, Ordering::Relaxed);
                    }

                    let ctrl = is_ctrl_down(globals, now_ms);
                    let alt = is_alt_down(globals, kb, now_ms);
                    let shift = is_shift_down(globals, now_ms);

                    // Close visible overlay windows on bare Spacebar (like PoE2's Close All UI)
                    // or Escape, even if WebView2 doesn't hold DOM focus, without letting Space
                    // reach PoE2 to dodge-roll! Only active when PoE2 or our overlay is foreground
                    // (so Spacebar in Chrome/Discord is never touched) and never while typing in an input.
                    if !ctrl
                        && !alt
                        && !shift
                        && (vk == 0x20 || vk == 0x1B)
                        && globals.any_overlay_visible.load(Ordering::Relaxed)
                        && (vk == 0x1B || !globals.typing_in_input.load(Ordering::Relaxed))
                    {
                        let fg_ok = globals.poe2_or_overlay_active.load(Ordering::Relaxed)
                            || overlay::is_poe2_or_overlay_foreground_fast();
                        if fg_ok {
                            globals.poe2_or_overlay_active.store(true, Ordering::Relaxed);
                            globals.swallowed_vks[vk_idx].store(true, Ordering::Relaxed);
                            globals.swallowed_last_ms[vk_idx].store(now_ms, Ordering::Relaxed);
                            if let Ok(mut last) = globals.last_event.try_lock() {
                                *last = if vk == 0x20 {
                                    "Close Overlays (Space)".to_string()
                                } else {
                                    "Close Overlays (Esc)".to_string()
                                };
                            }
                            let _ = globals.tx.send(HookAction::CloseVisibleOverlays);
                            return LRESULT(1);
                        }
                    }

                    if let Ok(guard) = globals.bindings.try_lock() {
                        for b in guard.iter() {
                            if b.combo.vk == vk
                                && b.combo.ctrl == ctrl
                                && b.combo.alt == alt
                                && b.combo.shift == shift
                            {
                                let only_in_game = globals.only_in_game.load(Ordering::Relaxed);
                                let is_standalone_toggle = matches!(
                                    b.action,
                                    HookAction::ToggleSettings | HookAction::ToggleMapTablet
                                );
                                let active_ok = is_standalone_toggle
                                    || !only_in_game
                                    || globals.poe2_or_overlay_active.load(Ordering::Relaxed)
                                    || if overlay::is_poe2_or_overlay_foreground_fast() {
                                        globals
                                            .poe2_or_overlay_active
                                            .store(true, Ordering::Relaxed);
                                        true
                                    } else {
                                        false
                                    };

                                if active_ok {
                                    globals.swallowed_vks[vk_idx].store(true, Ordering::Relaxed);
                                    globals.swallowed_last_ms[vk_idx]
                                        .store(now_ms, Ordering::Relaxed);
                                    if let Ok(mut last) = globals.last_event.try_lock() {
                                        *last = format!("{} (VK=0x{:02X})", b.label, vk);
                                    }
                                    let _ = globals.tx.send(b.action.clone());
                                    return LRESULT(1);
                                }
                            }
                        }
                    }
                }
            }
        }

        unsafe { CallNextHookEx(None, n_code, w_param, l_param) }
    }

    pub fn start_keyboard_hook(
        ctx: HookContext,
        on_action: impl Fn(HookAction) + Send + 'static,
    ) {
        let (tx, rx) = std::sync::mpsc::channel::<HookAction>();
        let swallowed_vks = std::array::from_fn(|_| AtomicBool::new(false));
        let swallowed_last_ms = std::array::from_fn(|_| AtomicU64::new(0));
        let hook_installed = Arc::clone(&ctx.hook_installed);
        let _ = GLOBALS.set(HookGlobals {
            bindings: ctx.bindings,
            only_in_game: ctx.only_in_game,
            poe2_or_overlay_active: ctx.poe2_or_overlay_active,
            any_overlay_visible: ctx.any_overlay_visible,
            typing_in_input: ctx.typing_in_input,
            paused: ctx.paused,
            capturing_clipboard: ctx.capturing_clipboard,
            user_released_lctrl: ctx.user_released_lctrl,
            last_event: ctx.last_event,
            swallowed_vks,
            swallowed_last_ms,
            lshift_down_ms: AtomicU64::new(0),
            rshift_down_ms: AtomicU64::new(0),
            lctrl_down_ms: AtomicU64::new(0),
            rctrl_down_ms: AtomicU64::new(0),
            lalt_down_ms: AtomicU64::new(0),
            ralt_down_ms: AtomicU64::new(0),
            tx,
        });

        // Action dispatcher thread (keeps hook callback ultra-fast)
        std::thread::spawn(move || {
            while let Ok(action) = rx.recv() {
                on_action(action);
            }
        });

        // Dedicated Windows message-pump thread for WH_KEYBOARD_LL
        std::thread::spawn(move || unsafe {
            let tid = GetCurrentThreadId();
            HOOK_THREAD_ID.store(tid, Ordering::SeqCst);

            let Ok(hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(ll_keyboard_proc), None, 0)
            else {
                hook_installed.store(false, Ordering::Relaxed);
                crate::diagnostics::log_event(
                    "ERROR",
                    "key_hook",
                    "SetWindowsHookExW(WH_KEYBOARD_LL) failed",
                );
                return;
            };
            hook_installed.store(true, Ordering::Relaxed);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let _ = UnhookWindowsHookEx(hook);
            hook_installed.store(false, Ordering::Relaxed);
        });
    }

    pub fn stop_keyboard_hook() {
        let tid = HOOK_THREAD_ID.swap(0, Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_impl {
    use super::*;
    pub fn start_keyboard_hook(
        _ctx: HookContext,
        _on_action: impl Fn(HookAction) + Send + 'static,
    ) {
    }
    pub fn stop_keyboard_hook() {}
}

pub use win_impl::{start_keyboard_hook, stop_keyboard_hook};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_common_hotkeys() {
        let ctrl_d = parse_hotkey_string("Ctrl+D").unwrap();
        assert!(ctrl_d.ctrl && !ctrl_d.alt && !ctrl_d.shift && ctrl_d.vk == 0x44);

        let shift_space = parse_hotkey_string("Shift+Space").unwrap();
        assert!(!shift_space.ctrl && !shift_space.alt && shift_space.shift && shift_space.vk == 0x20);

        let alt_m = parse_hotkey_string("Alt+M").unwrap();
        assert!(!alt_m.ctrl && alt_m.alt && !alt_m.shift && alt_m.vk == 0x4D);

        let f5 = parse_hotkey_string("F5").unwrap();
        assert!(!f5.ctrl && !f5.alt && !f5.shift && f5.vk == 0x74);

        let shift_1 = parse_hotkey_string("Shift+1").unwrap();
        assert!(shift_1.shift && shift_1.vk == 0x31);

        let num3 = parse_hotkey_string("Ctrl+Numpad3").unwrap();
        assert!(num3.ctrl && num3.vk == 0x63);

        let tilde = parse_hotkey_string("Alt+`").unwrap();
        assert!(tilde.alt && tilde.vk == 0xC0);

        // Non-ASCII characters (e.g. legacy Thai key strings) safely return None without panicking
        assert!(parse_hotkey_string("Ctrl+ก").is_none());
    }
}
