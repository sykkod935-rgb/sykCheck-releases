use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatCommandConfig {
    pub id: String,
    pub text: String,
    pub hotkey: String,
    pub press_enter: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBundleConfig {
    pub price_check: String,
    pub toggle_overlay: String,
    #[serde(default)]
    pub toggle_map_tablet: String,
    pub chat_commands: Vec<ChatCommandConfig>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyDebugInfo {
    pub hook_installed: bool,
    pub paused: bool,
    pub only_in_game: bool,
    pub poe2_uipi_warning: bool,
    pub bindings: Vec<String>,
    pub last_event: String,
}

#[derive(Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GameStatusEvent {
    pub running: bool,
    pub active: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedItemEvent {
    pub raw_text: String,
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub analysis: RustItemAnalysis,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureErrorEvent {
    pub message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastEventPayload {
    pub title: String,
    pub subtitle: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedModEntry {
    pub raw_text: String,
    pub clean_text: String,
    pub mod_type: String,
    pub is_fractured: bool,
    pub affix: Option<String>,
    pub affix_name: Option<String>,
    pub tier: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupedModifiers {
    pub implicit: Vec<ParsedModEntry>,
    pub fractured: Vec<ParsedModEntry>,
    pub prefix: Vec<ParsedModEntry>,
    pub suffix: Vec<ParsedModEntry>,
    pub other: Vec<ParsedModEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DefenseCalcDetail {
    pub base: f64,
    pub flat_local: f64,
    pub flat_rune: f64,
    pub pct_local: f64,
    pub pct_rune: f64,
    pub quality: f64,
    pub displayed: u32,
    pub total: u32,
    pub q20_total: Option<u32>,
    pub no_rune_total: Option<u32>,
    pub no_rune_q20_total: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalculatedDefenses {
    pub armour: Option<DefenseCalcDetail>,
    pub evasion: Option<DefenseCalcDetail>,
    pub energy_shield: Option<DefenseCalcDetail>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RustItemAnalysis {
    pub modifiers: GroupedModifiers,
    pub has_fractured: bool,
    pub quality: u32,
    pub defenses: CalculatedDefenses,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyStatus {
    pub policy: String,
    pub wait_ms: u64,
    pub used_hits: u32,
    pub max_hits: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitEvent {
    pub active: bool,
    pub policy: String,
    pub wait_secs: u64,
    pub is_429: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubUpdateCheck {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub download_url: Option<String>,
}
