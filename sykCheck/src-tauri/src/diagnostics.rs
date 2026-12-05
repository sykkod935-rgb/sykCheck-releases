use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Strict per-file size cap (256 KB) with a single rotated backup (`sykcheck.log.1`),
/// bounding total diagnostic disk footprint to ~512 KB.
pub const MAX_LOG_BYTES: u64 = 256 * 1024;
const MAX_MESSAGE_CHARS: usize = 320;

static LOG_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

fn lock() -> &'static Mutex<()> {
    LOG_LOCK.get_or_init(|| Mutex::new(()))
}

/// Initializes the global diagnostic log path (typically `<app_log_dir>/sykcheck.log`).
pub fn init_log_file(path: PathBuf) {
    let _ = LOG_PATH.set(path);
}

/// Sanitizes a log line so newlines, control characters, or excessive payloads
/// never corrupt the log format or blow up disk usage.
pub fn sanitize_log_text(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() > MAX_MESSAGE_CHARS {
        let truncated: String = collapsed.chars().take(MAX_MESSAGE_CHARS).collect();
        format!("{truncated}...")
    } else {
        collapsed
    }
}

/// Appends a single bounded, timestamped diagnostic entry to `path`, rotating to
/// `<path>.1` when the current file would exceed `max_bytes`.
pub fn append_bounded_log(path: &Path, level: &str, scope: &str, message: &str, max_bytes: u64) {
    let _guard = lock().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    let safe_level = sanitize_log_text(level);
    let safe_scope = sanitize_log_text(scope);
    let safe_msg = sanitize_log_text(message);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let line = format!("[{ts}] [{safe_level}] [{safe_scope}] {safe_msg}\n");

    let current_len = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    if current_len + (line.len() as u64) > max_bytes && current_len > 0 {
        let mut rotated = path.as_os_str().to_os_string();
        rotated.push(".1");
        let rotated_path = PathBuf::from(rotated);
        let _ = fs::remove_file(&rotated_path);
        let _ = fs::rename(path, &rotated_path);
    }

    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}

/// Writes an operational diagnostic event to the initialized app log file.
/// Never pass clipboard contents, item text, account names, tokens, or personal paths.
pub fn log_event(level: &str, scope: &str, message: &str) {
    if let Some(path) = LOG_PATH.get() {
        append_bounded_log(path, level, scope, message, MAX_LOG_BYTES);
    }
}

#[cfg(test)]
mod tests {
    use super::{append_bounded_log, sanitize_log_text};
    use std::fs;

    #[test]
    fn sanitizes_control_characters_and_truncates_long_messages() {
        assert_eq!(sanitize_log_text("line1\nline2\r\t\x07ok"), "line1 line2 ok");
        let huge = "x".repeat(400);
        let out = sanitize_log_text(&huge);
        assert!(out.ends_with("..."));
        assert!(out.len() <= 323);
    }

    #[test]
    fn rotates_log_file_when_exceeding_bound() {
        let dir = std::env::temp_dir().join(format!("sykcheck_diag_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let log_path = dir.join("sykcheck.log");
        let backup_path = dir.join("sykcheck.log.1");

        // Tiny bound (120 bytes) to trigger rotation deterministically
        for i in 0..8 {
            append_bounded_log(&log_path, "INFO", "test", &format!("event number {i} payload"), 120);
        }

        assert!(log_path.exists(), "active log should exist");
        assert!(backup_path.exists(), "rotated .1 backup should exist");
        assert!(
            fs::metadata(&log_path).unwrap().len() <= 120,
            "active log must stay within byte bound"
        );
        assert!(
            fs::metadata(&backup_path).unwrap().len() <= 120,
            "rotated backup must stay within byte bound"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
