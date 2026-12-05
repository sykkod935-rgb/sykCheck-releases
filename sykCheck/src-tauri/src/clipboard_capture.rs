#[cfg(not(target_os = "windows"))]
use arboard::Clipboard;
#[cfg(not(target_os = "windows"))]
use enigo::{Direction, Enigo, Key, Keyboard, Settings};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::thread;
use std::time::Duration;

#[cfg(target_os = "windows")]
use windows::Win32::{
    Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND},
    System::{
        DataExchange::{
            CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
            OpenClipboard, SetClipboardData,
        },
        Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
    },
    UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
        KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_C, VK_LCONTROL,
        VK_LMENU, VK_LSHIFT, VK_RETURN, VK_RMENU, VK_RSHIFT, VK_V,
    },
};

#[cfg(target_os = "windows")]
const CF_UNICODETEXT: u32 = 13;

/// Global lock serializing all clipboard reads/writes across Price Check, Chat Macros,
/// and Stash Filter copy so concurrent threads never fight over Windows' single clipboard.
fn clipboard_mutex() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

#[cfg(target_os = "windows")]
struct ClipboardGuard;

#[cfg(target_os = "windows")]
impl ClipboardGuard {
    fn open() -> Result<Self, String> {
        for _ in 0..6 {
            if unsafe { OpenClipboard(HWND(core::ptr::null_mut())) }.is_ok() {
                return Ok(Self);
            }
            thread::sleep(Duration::from_millis(8));
        }
        Err("Failed to open Windows clipboard".to_string())
    }
}

#[cfg(target_os = "windows")]
impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

#[cfg(target_os = "windows")]
fn raw_get_clipboard_text() -> Result<String, String> {
    let _guard = ClipboardGuard::open()?;
    let handle = unsafe { GetClipboardData(CF_UNICODETEXT) }
        .map_err(|_| "Clipboard does not contain text".to_string())?;
    let hglobal = HGLOBAL(handle.0);
    let byte_len = unsafe { GlobalSize(hglobal) };
    if byte_len < 2 {
        return Ok(String::new());
    }
    let ptr = unsafe { GlobalLock(hglobal) } as *const u16;
    if ptr.is_null() {
        return Err("Failed to lock clipboard memory".to_string());
    }
    let max_u16 = byte_len / 2;
    let slice = unsafe { core::slice::from_raw_parts(ptr, max_u16) };
    let nul_pos = slice.iter().position(|&c| c == 0).unwrap_or(max_u16);
    let text = String::from_utf16_lossy(&slice[..nul_pos]);
    unsafe {
        let _ = GlobalUnlock(hglobal);
    }
    Ok(text)
}

#[cfg(target_os = "windows")]
fn raw_set_clipboard_text(text: &str) -> Result<(), String> {
    let _guard = ClipboardGuard::open()?;
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let byte_len = wide.len() * 2;

    let hglobal = unsafe { GlobalAlloc(GMEM_MOVEABLE, byte_len) }
        .map_err(|e| format!("GlobalAlloc failed: {e}"))?;
    let dst = unsafe { GlobalLock(hglobal) } as *mut u16;
    if dst.is_null() {
        unsafe {
            let _ = GlobalFree(hglobal);
        }
        return Err("GlobalLock failed".to_string());
    }
    unsafe {
        core::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
        let _ = GlobalUnlock(hglobal);
        if EmptyClipboard().is_err()
            || SetClipboardData(CF_UNICODETEXT, HANDLE(hglobal.0)).is_err()
        {
            let _ = GlobalFree(hglobal);
            return Err("Failed to write clipboard text".to_string());
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn raw_get_clipboard_text() -> Result<String, String> {
    let mut clipboard = Clipboard::new().map_err(|e| format!("Failed to access clipboard: {e}"))?;
    clipboard
        .get_text()
        .map_err(|e| format!("Clipboard does not contain text: {e}"))
}

#[cfg(not(target_os = "windows"))]
fn raw_set_clipboard_text(text: &str) -> Result<(), String> {
    let mut clipboard = Clipboard::new().map_err(|e| format!("Failed to access clipboard: {e}"))?;
    clipboard
        .set_text(text.to_string())
        .map_err(|e| format!("Failed to write clipboard: {e}"))
}

#[cfg(target_os = "windows")]
fn is_vk_down(vk: VIRTUAL_KEY) -> bool {
    unsafe { (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0 }
}

#[cfg(target_os = "windows")]
fn make_key_input(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
    let scan = unsafe { MapVirtualKeyW(vk.0 as u32, MAPVK_VK_TO_VSC) } as u16;
    let flags = if key_up {
        KEYEVENTF_KEYUP
    } else {
        KEYBD_EVENT_FLAGS(0)
    };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

/// Sends Left Ctrl + Alt + C (or Left Ctrl + C) via Win32 SendInput WITHOUT ever pressing
/// Right Ctrl. Eliminates stuck-key races by:
/// 1. Temporarily releasing Shift if user's custom hotkey included Shift (avoids Ctrl+Alt+Shift+C)
/// 2. Preserving pre-existing Alt state when deciding whether to release Alt
/// 3. Disabling `capturing_clipboard` BEFORE checking `user_released_lctrl` so no physical
///    Left Ctrl KEYUP can be swallowed after the release check!
#[cfg(target_os = "windows")]
fn send_copy_shortcut(
    with_alt: bool,
    capturing_clipboard: &Arc<AtomicBool>,
    user_released_lctrl: &Arc<AtomicBool>,
) {
    let size = std::mem::size_of::<INPUT>() as i32;

    let mut pre_release = Vec::new();
    if is_vk_down(VK_LSHIFT) {
        pre_release.push(make_key_input(VK_LSHIFT, true));
    }
    if is_vk_down(VK_RSHIFT) {
        pre_release.push(make_key_input(VK_RSHIFT, true));
    }
    if !pre_release.is_empty() {
        unsafe {
            let _ = SendInput(&pre_release, size);
        }
        thread::sleep(Duration::from_millis(8));
    }

    user_released_lctrl.store(false, Ordering::SeqCst);
    capturing_clipboard.store(true, Ordering::SeqCst);

    let lctrl_was_down = is_vk_down(VK_LCONTROL);
    let alt_was_down = is_vk_down(VK_LMENU);
    let we_pressed_lctrl = !lctrl_was_down;
    let we_pressed_alt = with_alt && !alt_was_down;

    struct KeySafetyGuard {
        capturing: Arc<AtomicBool>,
        released_lctrl: bool,
        released_alt: bool,
    }
    impl Drop for KeySafetyGuard {
        fn drop(&mut self) {
            self.capturing.store(false, Ordering::SeqCst);
            let size = std::mem::size_of::<INPUT>() as i32;
            unsafe {
                if !self.released_alt {
                    let _ = SendInput(&[make_key_input(VK_LMENU, true)], size);
                }
                if !self.released_lctrl {
                    let _ = SendInput(&[make_key_input(VK_LCONTROL, true)], size);
                }
            }
        }
    }

    let mut guard = KeySafetyGuard {
        capturing: Arc::clone(capturing_clipboard),
        released_lctrl: !we_pressed_lctrl,
        released_alt: !we_pressed_alt,
    };

    let mut down_seq = Vec::with_capacity(2);
    if we_pressed_lctrl {
        down_seq.push(make_key_input(VK_LCONTROL, false));
    }
    if we_pressed_alt {
        down_seq.push(make_key_input(VK_LMENU, false));
    }

    unsafe {
        if !down_seq.is_empty() {
            let _ = SendInput(&down_seq, size);
        }
        thread::sleep(Duration::from_millis(12));
        let _ = SendInput(&[make_key_input(VK_C, false)], size);
        thread::sleep(Duration::from_millis(12));
        let _ = SendInput(&[make_key_input(VK_C, true)], size);
        thread::sleep(Duration::from_millis(10));

        if we_pressed_alt {
            let _ = SendInput(&[make_key_input(VK_LMENU, true)], size);
            guard.released_alt = true;
        }

        capturing_clipboard.store(false, Ordering::SeqCst);
        let deferred_release = user_released_lctrl.swap(false, Ordering::SeqCst);

        if we_pressed_lctrl || deferred_release {
            let _ = SendInput(&[make_key_input(VK_LCONTROL, true)], size);
            guard.released_lctrl = true;
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn send_copy_shortcut(
    with_alt: bool,
    _capturing_clipboard: &Arc<AtomicBool>,
    _user_released_lctrl: &Arc<AtomicBool>,
) {
    if let Ok(mut enigo) = Enigo::new(&Settings::default()) {
        let _ = enigo.key(Key::Control, Direction::Press);
        if with_alt {
            let _ = enigo.key(Key::Alt, Direction::Press);
        }
        thread::sleep(Duration::from_millis(12));
        let _ = enigo.key(Key::Unicode('c'), Direction::Click);
        thread::sleep(Duration::from_millis(12));
        if with_alt {
            let _ = enigo.key(Key::Alt, Direction::Release);
        }
        let _ = enigo.key(Key::Control, Direction::Release);
    }
}

/// Reads the current text from the system clipboard.
pub fn read_clipboard_text() -> Result<String, String> {
    let _lock = clipboard_mutex().lock().unwrap_or_else(|e| e.into_inner());
    raw_get_clipboard_text()
}

/// Detects whether clipboard text is already a Path of Exile 2 item dump
/// so we don't restore stale item text when `restore_clipboard` is enabled.
pub fn is_poe_item_text(text: &str) -> bool {
    let trimmed = text.trim_start();
    trimmed.starts_with("Item Class:")
        || trimmed.starts_with("Rarity:")
        || trimmed.starts_with("ชนิดไอเทม:")
}

/// Simulates Ctrl+Alt+C (PoE2 Advanced Item Description with Prefix/Suffix & Tiers)
/// first, falling back to Ctrl+C if unchanged.
/// Uses Win32 `GetClipboardSequenceNumber()` to detect actual PoE2 clipboard writes
/// without repeatedly calling `OpenClipboard`.
pub fn capture_item_text(
    capturing_clipboard: &Arc<AtomicBool>,
    user_released_lctrl: &Arc<AtomicBool>,
    restore_clipboard: bool,
) -> Result<String, String> {
    let _lock = clipboard_mutex().lock().unwrap_or_else(|e| e.into_inner());
    let previous_text = if restore_clipboard {
        raw_get_clipboard_text()
            .ok()
            .filter(|t| !t.is_empty() && !is_poe_item_text(t))
    } else {
        None
    };

    #[cfg(not(target_os = "windows"))]
    let _ = raw_set_clipboard_text("");

    thread::sleep(Duration::from_millis(25));

    let mut captured = String::new();

    for attempt in 0..2 {
        #[cfg(target_os = "windows")]
        let seq_before = unsafe { GetClipboardSequenceNumber() };

        send_copy_shortcut(attempt == 0, capturing_clipboard, user_released_lctrl);

        #[cfg(target_os = "windows")]
        {
            let mut changed = false;
            for _ in 0..14 {
                thread::sleep(Duration::from_millis(16));
                if unsafe { GetClipboardSequenceNumber() } != seq_before {
                    changed = true;
                    break;
                }
            }
            if changed {
                for _ in 0..4 {
                    if let Ok(text) = raw_get_clipboard_text()
                        && !text.trim().is_empty()
                    {
                        captured = text;
                        break;
                    }
                    thread::sleep(Duration::from_millis(15));
                }
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            for _ in 0..7 {
                thread::sleep(Duration::from_millis(30));
                if let Ok(text) = raw_get_clipboard_text()
                    && !text.trim().is_empty()
                {
                    captured = text;
                    break;
                }
            }
        }

        if !captured.trim().is_empty() {
            break;
        }
    }

    if restore_clipboard
        && !captured.trim().is_empty()
        && let Some(prev) = previous_text
    {
        let _ = raw_set_clipboard_text(&prev);
    }

    if captured.trim().is_empty() {
        return Err(
            "No item text captured from clipboard. Hover an item in Path of Exile 2 (Inventory or Stash) and try again."
                .to_string(),
        );
    }

    Ok(captured)
}

/// Sends a chat command (e.g. "/hideout", "/exit", "@last ty") into Path of Exile 2
/// using Win32 SendInput (Left Ctrl + VK_V, never touching Right Ctrl) under global clipboard lock.
pub fn send_chat_command(command: &str, press_enter: bool) -> Result<(), String> {
    let text = command.trim();
    if text.is_empty() {
        return Ok(());
    }

    let _lock = clipboard_mutex().lock().unwrap_or_else(|e| e.into_inner());
    let previous_text = raw_get_clipboard_text().ok();
    raw_set_clipboard_text(text)?;

    thread::sleep(Duration::from_millis(30));

    #[cfg(target_os = "windows")]
    {
        let size = std::mem::size_of::<INPUT>() as i32;

        // Release any held Alt/Shift from custom chat hotkeys (e.g. Alt+1) BEFORE pressing Enter,
        // so Alt+Enter never toggles Path of Exile 2 out of fullscreen/borderless!
        let mut pre_release = Vec::new();
        for vk in [VK_LMENU, VK_RMENU, VK_LSHIFT, VK_RSHIFT] {
            if is_vk_down(vk) {
                pre_release.push(make_key_input(vk, true));
            }
        }
        if !pre_release.is_empty() {
            unsafe {
                let _ = SendInput(&pre_release, size);
            }
            thread::sleep(Duration::from_millis(12));
        }

        let send_tap = |vk: VIRTUAL_KEY| unsafe {
            let _ = SendInput(&[make_key_input(vk, false)], size);
            thread::sleep(Duration::from_millis(10));
            let _ = SendInput(&[make_key_input(vk, true)], size);
        };

        send_tap(VK_RETURN);
        thread::sleep(Duration::from_millis(35));

        let lctrl_was_down = is_vk_down(VK_LCONTROL);
        unsafe {
            if !lctrl_was_down {
                let _ = SendInput(&[make_key_input(VK_LCONTROL, false)], size);
                thread::sleep(Duration::from_millis(12));
            }
            let _ = SendInput(&[make_key_input(VK_V, false)], size);
            thread::sleep(Duration::from_millis(12));
            let _ = SendInput(&[make_key_input(VK_V, true)], size);
            thread::sleep(Duration::from_millis(10));
            if !lctrl_was_down {
                let _ = SendInput(&[make_key_input(VK_LCONTROL, true)], size);
            }
        }

        if press_enter {
            thread::sleep(Duration::from_millis(30));
            send_tap(VK_RETURN);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut enigo =
            Enigo::new(&Settings::default()).map_err(|e| format!("Failed to init Enigo: {e}"))?;
        let _ = enigo.key(Key::Return, Direction::Click);
        thread::sleep(Duration::from_millis(35));
        let _ = enigo.key(Key::Control, Direction::Press);
        let _ = enigo.key(Key::Unicode('v'), Direction::Click);
        let _ = enigo.key(Key::Control, Direction::Release);
        if press_enter {
            thread::sleep(Duration::from_millis(30));
            let _ = enigo.key(Key::Return, Direction::Click);
        }
    }

    thread::sleep(Duration::from_millis(60));
    if let Some(prev) = previous_text {
        let _ = raw_set_clipboard_text(&prev);
    }

    Ok(())
}

/// Copies plain text to the system clipboard.
pub fn write_clipboard_text(text: &str) -> Result<(), String> {
    let _lock = clipboard_mutex().lock().unwrap_or_else(|e| e.into_inner());
    raw_set_clipboard_text(text)
}

#[cfg(test)]
mod tests {
    use super::is_poe_item_text;

    #[test]
    fn detects_poe_item_text_and_ignores_normal_clipboard_notes() {
        assert!(is_poe_item_text("Item Class: Wands\nRarity: Rare"));
        assert!(is_poe_item_text("  Rarity: Gem\nSpark"));
        assert!(is_poe_item_text("ชนิดไอเทม: Wands"));
        assert!(!is_poe_item_text("~b/o 15 exalted"));
        assert!(!is_poe_item_text("https://pathofexile.com/trade2"));
        assert!(!is_poe_item_text(""));
    }
}
