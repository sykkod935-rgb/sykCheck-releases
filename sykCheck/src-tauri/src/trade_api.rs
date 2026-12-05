use crate::models::{GithubUpdateCheck, PolicyStatus, RateLimitEvent};
use crate::rate_limiter::{DynamicRateLimiter, RatePolicy};
use reqwest::header::{
    HeaderMap, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, COOKIE, SET_COOKIE, USER_AGENT,
};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::RwLock;

const BASE_API: &str = "https://www.pathofexile.com/api/trade2";
const NINJA_BASE_API: &str = "https://poe.ninja/poe2/api/economy/exchange/current/overview";
const PATCH_DATA_PACK_URL: &str =
    "https://raw.githubusercontent.com/sykkod935-rgb/sykCheck-releases/main/poe2-patch-data.json";
const PATCH_DATA_CACHE_KEY: &str = "patch-data-pack";
const MAX_PATCH_DATA_PACK_BYTES: usize = 2 * 1024 * 1024; // 2 MB strict cap
const STATIC_CACHE_TTL: Duration = Duration::from_secs(24 * 60 * 60); // 24 hours
const NINJA_CACHE_TTL: Duration = Duration::from_secs(30 * 60); // 30 minutes
const MAX_FETCH_ITEMS_PER_REQUEST: usize = 10; // Strictly cap each /fetch call to 10 items (1 request)

const ALLOWED_NINJA_CATEGORIES: &[&str] = &[
    "Currency",
    "Fragments",
    "Essences",
    "SoulCores",
    "Runes",
    "Delirium",
    "Breach",
    "Ritual",
    "Expedition",
    "UncutGems",
];

fn is_allowed_ninja_category(category: &str) -> bool {
    ALLOWED_NINJA_CATEGORIES.contains(&category)
}

fn sanitize_cache_segment(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect()
}
const MAX_TRANSIENT_RETRIES: usize = 2; // At most 2 retries (3 total attempts) for transient errors
const RETRY_BACKOFF_MS: [u64; MAX_TRANSIENT_RETRIES] = [500, 1500];

/// Returns true only for transient server errors where a bounded retry is safe.
/// Explicitly excludes HTTP 429 (handled by RateLimiter cooldown) and permanent 4xx errors.
fn is_retryable_http_status(status: u16) -> bool {
    matches!(status, 500 | 502 | 503 | 504)
}

fn is_retryable_reqwest_error(err: &reqwest::Error) -> bool {
    err.is_timeout() || err.is_connect()
}

/// Returns the exponential backoff delay for retry index `0..MAX_TRANSIENT_RETRIES`,
/// or `None` once the retry budget is exhausted.
fn retry_backoff_duration(retry_index: usize) -> Option<Duration> {
    RETRY_BACKOFF_MS
        .get(retry_index)
        .copied()
        .map(Duration::from_millis)
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub struct TradeClient {
    http: reqwest::Client,
    limiter: DynamicRateLimiter,
    /// In-memory Arc cache for Trade2 static dictionaries (`leagues`, `stats`, `static`, `items`)
    /// so JSON files are never re-read or re-parsed from disk on repeated requests.
    static_mem_cache: RwLock<HashMap<String, (Instant, Arc<Value>)>>,
    /// Lightweight session cookie jar for `www.pathofexile.com` (preserves Cloudflare `__cf_bm` /
    /// session cookies across requests just like EE2's `useSessionCookies: true`, stripping `Partitioned`).
    session_cookies: RwLock<HashMap<String, String>>,
}

/// Parses `Set-Cookie` headers into `(name, value)` pairs, ignoring cookie attributes like `Partitioned`.
fn extract_cookie_pairs(headers: &HeaderMap) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for val in headers.get_all(SET_COOKIE) {
        let Ok(raw) = val.to_str() else {
            continue;
        };
        let Some(first_segment) = raw.split(';').next() else {
            continue;
        };
        let Some((name, value)) = first_segment.split_once('=') else {
            continue;
        };
        let k = name.trim();
        let v = value.trim();
        if !k.is_empty() && !k.chars().any(|c| c.is_control()) && !v.chars().any(|c| c.is_control())
        {
            out.push((k.to_string(), v.to_string()));
        }
    }
    out
}

impl TradeClient {
    /// Builds a single shared `reqwest::Client` stored in Tauri Managed State,
    /// using a clean non-OAuth `User-Agent` and persistent keep-alive connections
    /// to avoid repeated TLS handshakes that trigger Cloudflare Guest IP rate limits.
    pub fn new() -> Self {
        let _ = rustls::crypto::ring::default_provider().install_default();

        let user_agent = format!(
            "sykCheck/{} (+https://github.com/sykkod935-rgb/sykCheck-releases)",
            env!("CARGO_PKG_VERSION")
        );

        let mut headers = HeaderMap::new();
        if let Ok(val) = HeaderValue::from_str(&user_agent) {
            headers.insert(USER_AGENT, val);
        }
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(
            ACCEPT_LANGUAGE,
            HeaderValue::from_static("en-US,en;q=0.9"),
        );

        let http = reqwest::Client::builder()
            .default_headers(headers)
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            http,
            limiter: DynamicRateLimiter::new(),
            static_mem_cache: RwLock::new(HashMap::new()),
            session_cookies: RwLock::new(HashMap::new()),
        }
    }

    async fn store_response_cookies(&self, headers: &HeaderMap) {
        let pairs = extract_cookie_pairs(headers);
        if pairs.is_empty() {
            return;
        }
        let mut guard = self.session_cookies.write().await;
        for (k, v) in pairs {
            if v.is_empty() {
                guard.remove(&k);
            } else {
                guard.insert(k, v);
            }
        }
    }

    async fn build_cookie_header(&self) -> Option<HeaderValue> {
        let guard = self.session_cookies.read().await;
        if guard.is_empty() {
            return None;
        }
        let joined: String = guard
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; ");
        HeaderValue::from_str(&joined).ok()
    }

    pub async fn get_rate_limit_status(&self) -> Vec<PolicyStatus> {
        self.limiter.get_status().await
    }

    fn cache_file_path(app: &AppHandle, resource: &str) -> Option<PathBuf> {
        let dir = app.path().app_cache_dir().ok()?.join("trade2-static");
        Some(dir.join(format!("{resource}.json")))
    }

    fn read_fresh_cache_with_ttl(
        app: &AppHandle,
        resource: &str,
        ttl: Duration,
    ) -> Option<Value> {
        let path = Self::cache_file_path(app, resource)?;
        let meta = std::fs::metadata(&path).ok()?;
        let modified = meta.modified().ok()?;
        let age = SystemTime::now().duration_since(modified).ok()?;
        if age > ttl {
            return None;
        }
        let raw = std::fs::read(&path).ok()?;
        serde_json::from_slice::<Value>(&raw).ok()
    }

    fn read_fresh_cache(app: &AppHandle, resource: &str) -> Option<Value> {
        Self::read_fresh_cache_with_ttl(app, resource, STATIC_CACHE_TTL)
    }

    fn read_any_cache(app: &AppHandle, resource: &str) -> Option<Value> {
        let path = Self::cache_file_path(app, resource)?;
        let raw = std::fs::read(&path).ok()?;
        serde_json::from_slice::<Value>(&raw).ok()
    }

    fn write_cache(app: &AppHandle, resource: &str, value: &Value) {
        let Some(path) = Self::cache_file_path(app, resource) else {
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(bytes) = serde_json::to_vec(value) {
            let _ = std::fs::write(path, bytes);
        }
    }

    async fn get_json(
        &self,
        policy: RatePolicy,
        url: &str,
        app: Option<&AppHandle>,
    ) -> Result<Value, String> {
        let emit_cb = |evt: RateLimitEvent| {
            if let Some(h) = app {
                let _ = h.emit("rate-limit-status", evt);
            }
        };

        let mut attempt: usize = 0;
        loop {
            self.limiter.acquire(policy, Some(&emit_cb)).await?;

            let mut req = self.http.get(url);
            if let Some(cookie_hdr) = self.build_cookie_header().await {
                req = req.header(COOKIE, cookie_hdr);
            }
            let resp = match req.send().await {
                Ok(r) => r,
                Err(e) => {
                    if is_retryable_reqwest_error(&e)
                        && let Some(delay) = retry_backoff_duration(attempt)
                    {
                        crate::diagnostics::log_event(
                            "WARN",
                            "trade_api",
                            &format!(
                                "GET policy={} transient network error, retry {}/{} in {}ms",
                                policy.as_str(),
                                attempt + 1,
                                MAX_TRANSIENT_RETRIES,
                                delay.as_millis()
                            ),
                        );
                        tokio::time::sleep(delay).await;
                        attempt += 1;
                        continue;
                    }
                    return Err(format!("Network error: {e}"));
                }
            };

            let status = resp.status();
            let status_code = status.as_u16();
            let headers = resp.headers().clone();
            self.store_response_cookies(&headers).await;

            if status_code == 429 {
                let retry_secs = self.limiter.handle_429(policy, &headers, Some(&emit_cb)).await;
                crate::diagnostics::log_event(
                    "WARN",
                    "trade_api",
                    &format!("GET policy={} HTTP 429 cooldown={}s", policy.as_str(), retry_secs),
                );
                return Err(format!(
                    "Rate limited by Path of Exile Trade API (HTTP 429). Cooling down for {retry_secs}s."
                ));
            }

            self.limiter
                .sync_headers(policy, status_code, &headers)
                .await;

            if !status.is_success() {
                if is_retryable_http_status(status_code)
                    && let Some(delay) = retry_backoff_duration(attempt)
                {
                    crate::diagnostics::log_event(
                        "WARN",
                        "trade_api",
                        &format!(
                            "GET policy={} HTTP {}, retry {}/{} in {}ms",
                            policy.as_str(),
                            status_code,
                            attempt + 1,
                            MAX_TRANSIENT_RETRIES,
                            delay.as_millis()
                        ),
                    );
                    tokio::time::sleep(delay).await;
                    attempt += 1;
                    continue;
                }
                crate::diagnostics::log_event(
                    "WARN",
                    "trade_api",
                    &format!("GET policy={} HTTP {}", policy.as_str(), status_code),
                );
                let body = resp.text().await.unwrap_or_default();
                return Err(format!("GGG API HTTP {}: {}", status_code, body));
            }

            return resp
                .json::<Value>()
                .await
                .map_err(|e| format!("Invalid JSON response: {e}"));
        }
    }

    async fn post_json(
        &self,
        policy: RatePolicy,
        url: &str,
        payload: &Value,
        app: Option<&AppHandle>,
    ) -> Result<Value, String> {
        let emit_cb = |evt: RateLimitEvent| {
            if let Some(h) = app {
                let _ = h.emit("rate-limit-status", evt);
            }
        };

        let mut attempt: usize = 0;
        loop {
            self.limiter.acquire(policy, Some(&emit_cb)).await?;

            let mut req = self
                .http
                .post(url)
                .header(CONTENT_TYPE, "application/json")
                .json(payload);
            if let Some(cookie_hdr) = self.build_cookie_header().await {
                req = req.header(COOKIE, cookie_hdr);
            }
            let resp = match req.send().await {
                Ok(r) => r,
                Err(e) => {
                    if is_retryable_reqwest_error(&e)
                        && let Some(delay) = retry_backoff_duration(attempt)
                    {
                        crate::diagnostics::log_event(
                            "WARN",
                            "trade_api",
                            &format!(
                                "POST policy={} transient network error, retry {}/{} in {}ms",
                                policy.as_str(),
                                attempt + 1,
                                MAX_TRANSIENT_RETRIES,
                                delay.as_millis()
                            ),
                        );
                        tokio::time::sleep(delay).await;
                        attempt += 1;
                        continue;
                    }
                    return Err(format!("Network error: {e}"));
                }
            };

            let status = resp.status();
            let status_code = status.as_u16();
            let headers = resp.headers().clone();
            self.store_response_cookies(&headers).await;

            if status_code == 429 {
                let retry_secs = self.limiter.handle_429(policy, &headers, Some(&emit_cb)).await;
                crate::diagnostics::log_event(
                    "WARN",
                    "trade_api",
                    &format!("POST policy={} HTTP 429 cooldown={}s", policy.as_str(), retry_secs),
                );
                return Err(format!(
                    "Rate limited by Path of Exile Trade API (HTTP 429). Cooling down for {retry_secs}s."
                ));
            }

            self.limiter
                .sync_headers(policy, status_code, &headers)
                .await;

            if !status.is_success() {
                if is_retryable_http_status(status_code)
                    && let Some(delay) = retry_backoff_duration(attempt)
                {
                    crate::diagnostics::log_event(
                        "WARN",
                        "trade_api",
                        &format!(
                            "POST policy={} HTTP {}, retry {}/{} in {}ms",
                            policy.as_str(),
                            status_code,
                            attempt + 1,
                            MAX_TRANSIENT_RETRIES,
                            delay.as_millis()
                        ),
                    );
                    tokio::time::sleep(delay).await;
                    attempt += 1;
                    continue;
                }
                crate::diagnostics::log_event(
                    "WARN",
                    "trade_api",
                    &format!("POST policy={} HTTP {}", policy.as_str(), status_code),
                );
                let body = resp.text().await.unwrap_or_default();
                return Err(format!("GGG Trade Search HTTP {}: {}", status_code, body));
            }

            return resp
                .json::<Value>()
                .await
                .map_err(|e| format!("Invalid search JSON: {e}"));
        }
    }

    /// Fetches `/api/trade2/data/{resource}` with two-tier caching:
    /// 1. Zero-I/O in-memory `Arc<Value>` cache in Tauri Managed State
    /// 2. 24-hour local JSON cache inside `app_cache_dir()`
    pub async fn fetch_data(
        &self,
        app: &AppHandle,
        resource: &str,
        force_refresh: bool,
    ) -> Result<Arc<Value>, String> {
        match resource {
            "leagues" | "stats" | "static" | "items" => {
                if !force_refresh {
                    {
                        let guard = self.static_mem_cache.read().await;
                        if let Some((cached_at, arc_val)) = guard.get(resource)
                            && cached_at.elapsed() < STATIC_CACHE_TTL
                        {
                            return Ok(Arc::clone(arc_val));
                        }
                    }
                    if let Some(disk_val) = Self::read_fresh_cache(app, resource) {
                        let arc_val = Arc::new(disk_val);
                        let mut guard = self.static_mem_cache.write().await;
                        guard.insert(resource.to_string(), (Instant::now(), Arc::clone(&arc_val)));
                        return Ok(arc_val);
                    }
                }
                let url = format!("{BASE_API}/data/{resource}");
                let val = match self.get_json(RatePolicy::Data, &url, Some(app)).await {
                    Ok(v) => {
                        Self::write_cache(app, resource, &v);
                        v
                    }
                    Err(err) => {
                        if !force_refresh
                            && let Some(stale) = Self::read_any_cache(app, resource)
                        {
                            crate::diagnostics::log_event(
                                "WARN",
                                "trade_api",
                                &format!(
                                    "data/{resource} live refresh failed, serving stale disk cache"
                                ),
                            );
                            stale
                        } else {
                            return Err(err);
                        }
                    }
                };
                let arc_val = Arc::new(val);
                {
                    let mut guard = self.static_mem_cache.write().await;
                    guard.insert(resource.to_string(), (Instant::now(), Arc::clone(&arc_val)));
                }
                Ok(arc_val)
            }
            _ => Err(format!("Unsupported Trade2 data resource: {resource}")),
        }
    }

    pub async fn search(
        &self,
        app: &AppHandle,
        league: &str,
        query: &Value,
    ) -> Result<Value, String> {
        let encoded_league = percent_encode(league);
        let url = format!("{BASE_API}/search/poe2/{encoded_league}");
        self.post_json(RatePolicy::Search, &url, query, Some(app))
            .await
    }

    pub async fn exchange(
        &self,
        app: &AppHandle,
        league: &str,
        query: &Value,
    ) -> Result<Value, String> {
        let encoded_league = percent_encode(league);
        let url = format!("{BASE_API}/exchange/poe2/{encoded_league}");
        self.post_json(RatePolicy::Exchange, &url, query, Some(app))
            .await
    }

    /// Fetches a poe.ninja PoE 2 economy overview with a 30-minute memory + disk cache.
    /// Does NOT touch GGG's `DynamicRateLimiter` budget (0 GGG API hits).
    pub async fn fetch_ninja_overview(
        &self,
        app: &AppHandle,
        league: &str,
        category: &str,
        force_refresh: bool,
    ) -> Result<Arc<Value>, String> {
        if !is_allowed_ninja_category(category) {
            return Err(format!("Unsupported poe.ninja category: {category}"));
        }
        let league_trimmed = league.trim();
        if league_trimmed.is_empty() || league_trimmed.len() > 80 {
            return Err("Invalid league for poe.ninja overview".to_string());
        }

        let cache_key = format!(
            "ninja_{}_{}",
            sanitize_cache_segment(league_trimmed),
            sanitize_cache_segment(category)
        );

        if !force_refresh {
            {
                let guard = self.static_mem_cache.read().await;
                if let Some((cached_at, arc_val)) = guard.get(&cache_key)
                    && cached_at.elapsed() < NINJA_CACHE_TTL
                {
                    return Ok(Arc::clone(arc_val));
                }
            }
            if let Some(disk_val) =
                Self::read_fresh_cache_with_ttl(app, &cache_key, NINJA_CACHE_TTL)
            {
                let arc_val = Arc::new(disk_val);
                let mut guard = self.static_mem_cache.write().await;
                guard.insert(cache_key, (Instant::now(), Arc::clone(&arc_val)));
                return Ok(arc_val);
            }
        }

        let encoded_league = percent_encode(league_trimmed);
        let url = format!("{NINJA_BASE_API}?league={encoded_league}&type={category}");

        let resp = self
            .http
            .get(&url)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| format!("poe.ninja network error: {e}"))?;

        let status = resp.status();
        if !status.is_success() {
            return Err(format!("poe.ninja HTTP {}", status.as_u16()));
        }

        let val: Value = resp
            .json()
            .await
            .map_err(|e| format!("Invalid poe.ninja JSON: {e}"))?;
        Self::write_cache(app, &cache_key, &val);
        let arc_val = Arc::new(val);
        {
            let mut guard = self.static_mem_cache.write().await;
            guard.insert(cache_key, (Instant::now(), Arc::clone(&arc_val)));
        }
        Ok(arc_val)
    }

    pub async fn fetch_listings(
        &self,
        app: &AppHandle,
        ids: &[String],
        query_id: &str,
    ) -> Result<Value, String> {
        if ids.is_empty() {
            return Ok(serde_json::json!({ "result": [] }));
        }
        let validated_query_id = validate_query_id(query_id)?;
        let joined = build_fetch_ids_path(ids)?;
        let url = match validated_query_id {
            Some(qid) => {
                let encoded_q = percent_encode(qid);
                format!("{BASE_API}/fetch/{joined}?query={encoded_q}&realm=poe2")
            }
            None => format!("{BASE_API}/fetch/{joined}?realm=poe2"),
        };
        self.get_json(RatePolicy::Fetch, &url, Some(app)).await
    }

    /// Fallback update check against GitHub Releases API when Tauri's signed `latest.json`
    /// endpoint is unavailable (e.g. prerelease, unsigned release, or missing `latest.json`).
    pub async fn check_github_release(&self) -> Result<GithubUpdateCheck, String> {
        const RELEASES_API: &str =
            "https://api.github.com/repos/sykkod935-rgb/sykCheck-releases/releases?per_page=5";
        let current_version = env!("CARGO_PKG_VERSION").to_string();

        let resp = self
            .http
            .get(RELEASES_API)
            .header(ACCEPT, "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?;

        let status = resp.status();
        if !status.is_success() {
            return Err(format!("GitHub API HTTP {}", status.as_u16()));
        }

        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("Invalid GitHub JSON: {e}"))?;
        let releases = body
            .as_array()
            .ok_or_else(|| "Unexpected GitHub releases response".to_string())?;

        // Prefer the newest non-draft release
        let latest = releases
            .iter()
            .find(|r| !r.get("draft").and_then(|v| v.as_bool()).unwrap_or(false))
            .ok_or_else(|| "No published GitHub releases found".to_string())?;

        let raw_tag = latest
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or(&current_version);
        let latest_version = raw_tag.trim_start_matches(['v', 'V']).to_string();
        let release_url = latest
            .get("html_url")
            .and_then(|v| v.as_str())
            .unwrap_or("https://github.com/sykkod935-rgb/sykCheck-releases/releases")
            .to_string();

        let download_url = latest
            .get("assets")
            .and_then(|a| a.as_array())
            .and_then(|assets| {
                assets
                    .iter()
                    .find(|a| {
                        a.get("name")
                            .and_then(|n| n.as_str())
                            .map(|n| n.ends_with("-setup.exe"))
                            .unwrap_or(false)
                    })
                    .or_else(|| {
                        assets.iter().find(|a| {
                            a.get("name")
                                .and_then(|n| n.as_str())
                                .map(|n| n.ends_with(".exe"))
                                .unwrap_or(false)
                        })
                    })
            })
            .and_then(|a| a.get("browser_download_url"))
            .and_then(|u| u.as_str())
            .map(|s| s.to_string());

        let has_update = is_newer_version(&latest_version, &current_version);
        Ok(GithubUpdateCheck {
            current_version,
            latest_version,
            has_update,
            release_url,
            download_url,
        })
    }

    /// Fetches the optional GitHub-hosted PoE 2 Patch Data Pack (`poe2-patch-data.json`)
    /// containing updated Waystone/Tablet regex tokens, extra bulk currency tags, and
    /// unique variant fallbacks so new PoE 2 patches can be supported without releasing a new `.exe`.
    /// - Strictly pinned to `PATCH_DATA_PACK_URL` (0 GGG rate-limiter usage, 2 MB max body).
    /// - Caches for 24h in memory + disk (`trade2-static/patch-data-pack.json`).
    /// - Returns `Ok(None)` cleanly on HTTP 404 (pack not published yet) or falls back to stale
    ///   disk cache when offline so startup never breaks.
    pub async fn fetch_patch_data_pack(
        &self,
        app: &AppHandle,
        force_refresh: bool,
    ) -> Result<Option<Arc<Value>>, String> {
        if !force_refresh {
            {
                let guard = self.static_mem_cache.read().await;
                if let Some((cached_at, arc_val)) = guard.get(PATCH_DATA_CACHE_KEY)
                    && cached_at.elapsed() < STATIC_CACHE_TTL
                {
                    return Ok(Some(Arc::clone(arc_val)));
                }
            }
            if let Some(disk_val) = Self::read_fresh_cache(app, PATCH_DATA_CACHE_KEY)
                && validate_patch_data_pack(&disk_val).is_ok()
            {
                let arc_val = Arc::new(disk_val);
                let mut guard = self.static_mem_cache.write().await;
                guard.insert(
                    PATCH_DATA_CACHE_KEY.to_string(),
                    (Instant::now(), Arc::clone(&arc_val)),
                );
                return Ok(Some(arc_val));
            }
        }

        let resp = match self
            .http
            .get(PATCH_DATA_PACK_URL)
            .timeout(Duration::from_secs(10))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                crate::diagnostics::log_event(
                    "WARN",
                    "trade_api",
                    &format!("patch-data-pack network fetch failed: {e}"),
                );
                if let Some(stale) = Self::read_any_cache(app, PATCH_DATA_CACHE_KEY)
                    && validate_patch_data_pack(&stale).is_ok()
                {
                    return Ok(Some(Arc::new(stale)));
                }
                return Ok(None);
            }
        };

        let status = resp.status();
        if status.as_u16() == 404 {
            crate::diagnostics::log_event(
                "INFO",
                "trade_api",
                "patch-data-pack not published yet (HTTP 404); using bundled PoE 2 data",
            );
            return Ok(None);
        }
        if !status.is_success() {
            crate::diagnostics::log_event(
                "WARN",
                "trade_api",
                &format!("patch-data-pack HTTP {}; falling back to cache/bundled", status.as_u16()),
            );
            if let Some(stale) = Self::read_any_cache(app, PATCH_DATA_CACHE_KEY)
                && validate_patch_data_pack(&stale).is_ok()
            {
                return Ok(Some(Arc::new(stale)));
            }
            return Ok(None);
        }

        if let Some(len) = resp.content_length()
            && len > MAX_PATCH_DATA_PACK_BYTES as u64
        {
            return Err(format!("Patch data pack exceeds maximum size ({len} bytes)"));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed to read patch data pack body: {e}"))?;
        if bytes.len() > MAX_PATCH_DATA_PACK_BYTES {
            return Err(format!(
                "Patch data pack exceeds maximum size ({} bytes)",
                bytes.len()
            ));
        }

        let val: Value = serde_json::from_slice(&bytes)
            .map_err(|e| format!("Invalid patch data pack JSON: {e}"))?;
        validate_patch_data_pack(&val)?;

        Self::write_cache(app, PATCH_DATA_CACHE_KEY, &val);
        let arc_val = Arc::new(val);
        {
            let mut guard = self.static_mem_cache.write().await;
            guard.insert(
                PATCH_DATA_CACHE_KEY.to_string(),
                (Instant::now(), Arc::clone(&arc_val)),
            );
        }
        Ok(Some(arc_val))
    }
}

fn validate_patch_token_array(arr: &[Value], field_name: &str) -> Result<(), String> {
    if arr.len() > 2000 {
        return Err(format!("Patch data pack {field_name} exceeds 2000 entries"));
    }
    for (idx, item) in arr.iter().enumerate() {
        let obj = item
            .as_object()
            .ok_or_else(|| format!("Patch data pack {field_name}[{idx}] must be an object"))?;
        if obj.get("id").and_then(|v| v.as_i64()).is_none() {
            return Err(format!(
                "Patch data pack {field_name}[{idx}] missing integer id"
            ));
        }
        let regex_ok = obj
            .get("regex")
            .and_then(|v| v.as_str())
            .is_some_and(|s| !s.trim().is_empty() && s.len() <= 256);
        if !regex_ok {
            return Err(format!(
                "Patch data pack {field_name}[{idx}] missing valid regex"
            ));
        }
        let raw_ok = obj
            .get("rawText")
            .and_then(|v| v.as_str())
            .is_some_and(|s| !s.trim().is_empty() && s.len() <= 512);
        if !raw_ok {
            return Err(format!(
                "Patch data pack {field_name}[{idx}] missing valid rawText"
            ));
        }
    }
    Ok(())
}

/// Strictly validates the structure and bounds of `poe2-patch-data.json` (schemaVersion 1).
fn validate_patch_data_pack(val: &Value) -> Result<(), String> {
    let root = val
        .as_object()
        .ok_or_else(|| "Patch data pack must be a JSON object".to_string())?;
    match root.get("schemaVersion").and_then(|v| v.as_u64()) {
        Some(1) => {}
        other => {
            return Err(format!(
                "Unsupported patch data pack schemaVersion: {other:?}"
            ));
        }
    }
    if let Some(pv) = root.get("patchVersion") {
        let ok = pv
            .as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.len() <= 64);
        if !ok {
            return Err("Patch data pack patchVersion must be a short non-empty string".to_string());
        }
    }
    if let Some(updated) = root.get("updatedAt") {
        let ok = updated.as_str().is_some_and(|s| s.len() <= 64);
        if !ok {
            return Err("Patch data pack updatedAt must be a short string".to_string());
        }
    }

    for section_name in ["waystone", "tablet"] {
        if let Some(section) = root.get(section_name) {
            let sec_obj = section
                .as_object()
                .ok_or_else(|| format!("Patch data pack {section_name} must be an object"))?;
            if let Some(tokens) = sec_obj.get("tokens") {
                let arr = tokens.as_array().ok_or_else(|| {
                    format!("Patch data pack {section_name}.tokens must be an array")
                })?;
                validate_patch_token_array(arr, &format!("{section_name}.tokens"))?;
            }
            if let Some(extra) = sec_obj.get("extraTokens") {
                let arr = extra.as_array().ok_or_else(|| {
                    format!("Patch data pack {section_name}.extraTokens must be an array")
                })?;
                validate_patch_token_array(arr, &format!("{section_name}.extraTokens"))?;
            }
        }
    }

    if let Some(bulk_tags) = root.get("bulkTags") {
        let obj = bulk_tags
            .as_object()
            .ok_or_else(|| "Patch data pack bulkTags must be an object".to_string())?;
        if obj.len() > 2000 {
            return Err("Patch data pack bulkTags exceeds 2000 entries".to_string());
        }
        for (k, v) in obj {
            let key_ok = !k.trim().is_empty() && k.len() <= 128;
            let val_ok = v
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.len() <= 128);
            if !key_ok || !val_ok {
                return Err(format!("Invalid bulkTags entry for key '{k}'"));
            }
        }
    }

    if let Some(legacies) = root.get("magebloodLegacies") {
        let arr = legacies
            .as_array()
            .ok_or_else(|| "Patch data pack magebloodLegacies must be an array".to_string())?;
        if arr.len() > 200 {
            return Err("Patch data pack magebloodLegacies exceeds 200 entries".to_string());
        }
        for (idx, item) in arr.iter().enumerate() {
            let obj = item.as_object().ok_or_else(|| {
                format!("Patch data pack magebloodLegacies[{idx}] must be an object")
            })?;
            let id_ok = obj
                .get("statId")
                .and_then(|v| v.as_str())
                .is_some_and(|s| !s.trim().is_empty() && s.len() <= 128);
            let label_ok = obj
                .get("label")
                .and_then(|v| v.as_str())
                .is_some_and(|s| !s.trim().is_empty() && s.len() <= 160);
            if !id_ok || !label_ok {
                return Err(format!(
                    "Patch data pack magebloodLegacies[{idx}] requires non-empty statId and label"
                ));
            }
        }
    }

    Ok(())
}

const MAX_LISTING_ID_LEN: usize = 256;
const MAX_QUERY_ID_LEN: usize = 4096;

/// Validates a single Trade2 API listing ID inserted into the `/fetch/{ids}` URL path.
/// Accepts opaque ASCII URL-safe tokens (`A-Z`, `a-z`, `0-9`, `-`, `_`) up to 256 chars,
/// preserving legitimate GGG SHA-256 hex listing IDs while rejecting path traversal (`..`, `/`, `\`),
/// separator smuggling (`,`, `?`, `#`, `&`, `%`), whitespace, and control characters.
fn validate_listing_id(raw: &str) -> Result<&str, String> {
    if raw.is_empty() || raw.len() > MAX_LISTING_ID_LEN {
        return Err(format!(
            "Invalid Trade2 listing id: invalid length ({})",
            raw.len()
        ));
    }
    if !raw
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Invalid Trade2 listing id: contains disallowed characters".to_string());
    }
    Ok(raw)
}

/// Validates the optional Trade2 `query_id` passed as a percent-encoded `?query=...` parameter.
/// - Empty string returns `Ok(None)` so `/fetch` cleanly omits `?query=` when GGG omits an ID.
/// - Accepts longer opaque/base64url/JWT-like query tokens (up to 4096 chars) while still
///   rejecting traversal (`..`), path/query separators (`/`, `\`, `?`, `#`, `&`, `%`, `,`),
///   whitespace, and control characters.
fn validate_query_id(raw: &str) -> Result<Option<&str>, String> {
    if raw.is_empty() {
        return Ok(None);
    }
    if raw.len() > MAX_QUERY_ID_LEN {
        return Err(format!(
            "Invalid Trade2 query_id: invalid length ({})",
            raw.len()
        ));
    }
    if raw.contains("..")
        || !raw.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'=' | b'.' | b'~')
        })
    {
        return Err("Invalid Trade2 query_id: contains disallowed characters".to_string());
    }
    Ok(Some(raw))
}

/// Validates up to `MAX_FETCH_ITEMS_PER_REQUEST` listing IDs individually and joins them with `,`.
fn build_fetch_ids_path(ids: &[String]) -> Result<String, String> {
    let mut validated: Vec<&str> = Vec::with_capacity(ids.len().min(MAX_FETCH_ITEMS_PER_REQUEST));
    for id in ids.iter().take(MAX_FETCH_ITEMS_PER_REQUEST) {
        validated.push(validate_listing_id(id)?);
    }
    Ok(validated.join(","))
}

fn parse_semver_core(v: &str) -> (u64, u64, u64, bool) {
    let trimmed = v.trim().trim_start_matches(['v', 'V']);
    let (core, is_pre) = match trimmed.split_once('-') {
        Some((c, _)) => (c, true),
        None => (trimmed, false),
    };
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor, patch, is_pre)
}

fn is_newer_version(candidate: &str, current: &str) -> bool {
    let (c_maj, c_min, c_pat, c_pre) = parse_semver_core(candidate);
    let (cur_maj, cur_min, cur_pat, cur_pre) = parse_semver_core(current);
    match (c_maj, c_min, c_pat).cmp(&(cur_maj, cur_min, cur_pat)) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => cur_pre && !c_pre,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_fetch_ids_path, is_allowed_ninja_category, is_newer_version,
        is_retryable_http_status, retry_backoff_duration, sanitize_cache_segment,
        validate_listing_id, validate_patch_data_pack, validate_query_id,
    };
    use std::time::Duration;

    #[test]
    fn retry_policy_retries_only_transient_5xx_statuses() {
        for retryable in [500, 502, 503, 504] {
            assert!(
                is_retryable_http_status(retryable),
                "expected HTTP {retryable} to be retryable"
            );
        }
        // Must NEVER retry HTTP 429 (cooldown handled by RateLimiter) or permanent 4xx errors
        for non_retryable in [200, 204, 301, 400, 401, 403, 404, 422, 429, 501] {
            assert!(
                !is_retryable_http_status(non_retryable),
                "expected HTTP {non_retryable} NOT to be retryable"
            );
        }
    }

    #[test]
    fn retry_backoff_is_bounded_and_exponentially_increasing() {
        assert_eq!(retry_backoff_duration(0), Some(Duration::from_millis(500)));
        assert_eq!(retry_backoff_duration(1), Some(Duration::from_millis(1500)));
        assert_eq!(retry_backoff_duration(2), None);
        assert_eq!(retry_backoff_duration(99), None);
    }

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.2.1", "0.2.0"));
        assert!(is_newer_version("v0.3.0", "0.2.0"));
        assert!(is_newer_version("0.2.0", "0.2.0-alpha"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("0.1.9", "0.2.0"));
        assert!(!is_newer_version("0.2.0-alpha", "0.2.0"));
    }

    #[test]
    fn validates_legitimate_trade2_listing_ids_and_query_tokens() {
        let sha256_id = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        assert_eq!(validate_listing_id(sha256_id).unwrap(), sha256_id);
        assert_eq!(
            validate_query_id("AbCdEf1234-_99").unwrap(),
            Some("AbCdEf1234-_99")
        );
        // Empty query_id cleanly omits ?query=
        assert_eq!(validate_query_id("").unwrap(), None);
        // Longer opaque / base64url / JWT-style query_id tokens (>128 chars) are accepted
        let long_qid = format!("{}==.{}_~", "aB09-_".repeat(30), "xYz123".repeat(10));
        assert!(long_qid.len() > 128);
        assert_eq!(validate_query_id(&long_qid).unwrap(), Some(long_qid.as_str()));

        let ids = vec![sha256_id.to_string(), "fedcba9876543210".to_string()];
        assert_eq!(
            build_fetch_ids_path(&ids).unwrap(),
            format!("{sha256_id},fedcba9876543210")
        );
    }

    #[test]
    fn rejects_malformed_or_traversal_trade2_listing_ids_and_query_ids() {
        let overlong_listing = "a".repeat(257);
        for bad in [
            "",
            "../search/poe2",
            "abc/def",
            "abc\\def",
            "id1,id2",
            "abc?realm=pc",
            "abc#frag",
            "abc%2fdef",
            "abc def",
            "abc\ndef",
            overlong_listing.as_str(),
        ] {
            assert!(
                validate_listing_id(bad).is_err(),
                "expected listing id to be rejected: {bad:?}"
            );
        }

        let overlong_qid = "a".repeat(4097);
        for bad_qid in [
            "../search/poe2",
            "abc..def",
            "abc/def",
            "abc\\def",
            "q1&realm=pc",
            "q1?x=1",
            "q1#frag",
            "q1%2f",
            "q1 q2",
            "q1\nq2",
            overlong_qid.as_str(),
        ] {
            assert!(
                validate_query_id(bad_qid).is_err(),
                "expected query_id to be rejected: {bad_qid:?}"
            );
        }

        let mixed = vec!["valid123".to_string(), "bad/traversal".to_string()];
        assert!(build_fetch_ids_path(&mixed).is_err());
    }

    #[test]
    fn validates_ninja_categories_and_sanitizes_cache_keys() {
        assert!(is_allowed_ninja_category("Currency"));
        assert!(is_allowed_ninja_category("SoulCores"));
        assert!(is_allowed_ninja_category("Fragments"));
        assert!(!is_allowed_ninja_category("../etc/passwd"));
        assert!(!is_allowed_ninja_category("Currency&foo=bar"));
        assert_eq!(
            sanitize_cache_segment("Fate of the Vaal"),
            "fate_of_the_vaal"
        );
    }

    #[test]
    fn extracts_session_cookies_and_strips_partitioned_attributes() {
        use reqwest::header::{HeaderMap, HeaderValue, SET_COOKIE};

        let mut headers = HeaderMap::new();
        headers.append(
            SET_COOKIE,
            HeaderValue::from_static(
                "__cf_bm=abc123.xyz; path=/; expires=Mon, 01-Jan-2030 00:00:00 GMT; domain=.pathofexile.com; HttpOnly; Secure; SameSite=None; Partitioned",
            ),
        );
        headers.append(
            SET_COOKIE,
            HeaderValue::from_static("POESESSID=deadbeef; Path=/; HttpOnly"),
        );
        headers.append(
            SET_COOKIE,
            HeaderValue::from_static("malformed_no_equals"),
        );

        let pairs = super::extract_cookie_pairs(&headers);
        assert_eq!(
            pairs,
            vec![
                ("__cf_bm".to_string(), "abc123.xyz".to_string()),
                ("POESESSID".to_string(), "deadbeef".to_string()),
            ]
        );
    }

    #[test]
    fn validates_valid_patch_data_pack_and_rejects_malformed_packs() {
        let valid_full = serde_json::json!({
            "schemaVersion": 1,
            "patchVersion": "0.3.0",
            "updatedAt": "2026-12-03",
            "waystone": {
                "extraTokens": [
                    { "id": 999, "regex": "newmod", "rawText": "Monsters deal #% extra Chaos Damage" }
                ]
            },
            "tablet": {
                "extraTokens": [
                    { "id": 998, "regex": "breachx", "rawText": "Area contains an additional Breach", "options": { "tags": ["breach"] } }
                ]
            },
            "bulkTags": {
                "greater divine orb": "greater-divine-orb"
            },
            "magebloodLegacies": [
                { "statId": "explicit.stat_264262054|15", "label": "Legacy of Corundum" }
            ]
        });
        assert!(validate_patch_data_pack(&valid_full).is_ok());

        // Minimal partial pack (only bulkTags) is also valid
        let valid_partial = serde_json::json!({
            "schemaVersion": 1,
            "bulkTags": { "new orb": "new-orb" }
        });
        assert!(validate_patch_data_pack(&valid_partial).is_ok());

        // Reject wrong schemaVersion
        let bad_version = serde_json::json!({ "schemaVersion": 2 });
        assert!(validate_patch_data_pack(&bad_version).is_err());

        // Reject missing regex in waystone token
        let bad_token = serde_json::json!({
            "schemaVersion": 1,
            "waystone": { "tokens": [{ "id": 1, "regex": "", "rawText": "Valid text" }] }
        });
        assert!(validate_patch_data_pack(&bad_token).is_err());

        // Reject empty bulkTag value
        let bad_bulk = serde_json::json!({
            "schemaVersion": 1,
            "bulkTags": { "divine orb": "" }
        });
        assert!(validate_patch_data_pack(&bad_bulk).is_err());

        // Reject invalid magebloodLegacies entry
        let bad_legacy = serde_json::json!({
            "schemaVersion": 1,
            "magebloodLegacies": [{ "statId": "", "label": "Legacy of Test" }]
        });
        assert!(validate_patch_data_pack(&bad_legacy).is_err());
    }
}
