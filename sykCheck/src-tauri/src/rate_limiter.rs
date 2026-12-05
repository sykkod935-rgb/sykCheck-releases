use crate::models::{PolicyStatus, RateLimitEvent};
use reqwest::header::HeaderMap;
use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RatePolicy {
    Search,
    Exchange,
    Fetch,
    Data,
}

impl RatePolicy {
    pub fn as_str(&self) -> &'static str {
        match self {
            RatePolicy::Search => "search",
            RatePolicy::Exchange => "exchange",
            RatePolicy::Fetch => "fetch",
            RatePolicy::Data => "data",
        }
    }
}

/// Extra clock-skew / network latency cushion added to every GGG rate-limit window,
/// matching Exiled Exchange 2's `apiLatencySeconds` (`DESYNC_FIX`).
const DESYNC_FIX_SECS: u64 = 2;

/// Maximum time `acquire` will sleep waiting for a slot before failing fast (like EE2's
/// `preventQueueCreation`), preventing queued requests from piling up or firing into a 429/600s ban.
const MAX_SYNC_WAIT_SECS: u64 = 5;

/// Single server rate-limit tier (e.g. `5:10:60` or `15:60:120` or `30:300:600`),
/// tracking exact per-request release timestamps (EE2 `RateLimiter` sliding window).
#[derive(Debug, Clone)]
struct TierLimiter {
    max_hits: u32,
    raw_period_secs: u64,
    effective_window: Duration,
    #[allow(dead_code)]
    penalty_secs: u64,
    /// Monotonically ordered release timestamps (`borrowed_at + effective_window`)
    releases: VecDeque<Instant>,
}

impl TierLimiter {
    fn new(max_hits: u32, raw_period_secs: u64, penalty_secs: u64) -> Self {
        Self {
            max_hits: max_hits.max(1),
            raw_period_secs,
            effective_window: Duration::from_secs(raw_period_secs.saturating_add(DESYNC_FIX_SECS)),
            penalty_secs,
            releases: VecDeque::new(),
        }
    }

    fn matches_server(&self, max_hits: u32, raw_period_secs: u64) -> bool {
        self.max_hits == max_hits.max(1) && self.raw_period_secs == raw_period_secs
    }

    fn prune(&mut self, now: Instant) {
        while let Some(&front) = self.releases.front() {
            if front <= now {
                self.releases.pop_front();
            } else {
                break;
            }
        }
    }

    fn used(&mut self, now: Instant) -> u32 {
        self.prune(now);
        self.releases.len() as u32
    }

    fn available(&mut self, now: Instant) -> u32 {
        self.max_hits.saturating_sub(self.used(now))
    }

    /// Exact time until at least 1 slot opens in this tier (zero if a slot is available now).
    fn wait_for_slot(&mut self, now: Instant) -> Duration {
        self.prune(now);
        if (self.releases.len() as u32) < self.max_hits {
            return Duration::ZERO;
        }
        // Oldest active slot releases at `front`; wait until it expires
        self.releases
            .front()
            .copied()
            .map(|r| r.saturating_duration_since(now))
            .unwrap_or(Duration::ZERO)
    }

    fn borrow(&mut self, now: Instant) {
        self.prune(now);
        self.releases.push_back(now + self.effective_window);
    }

    /// Reconciles local sliding window with the server's reported `X-Rate-Limit-*-State` hit count
    /// (exact match to EE2's `adjustRateLimits`: if server state > local, backfill the difference!).
    fn reconcile_server_state(&mut self, server_hits: u32, now: Instant) {
        self.prune(now);
        let local = self.releases.len() as u32;
        if server_hits > local {
            let delta = (server_hits - local) as usize;
            let avail = self.available(now) as usize;
            // Push missing hits conservatively so we never overrun the real server counter
            for _ in 0..delta.min(avail.max(delta)) {
                self.releases.push_back(now + self.effective_window);
            }
        }
    }
}

#[derive(Debug)]
struct PolicyBucket {
    tiers: Vec<TierLimiter>,
    blocked_until: Option<Instant>,
    last_request: Option<Instant>,
    min_spacing: Duration,
}

impl PolicyBucket {
    /// Conservative EE2-style startup rule (`1 request / 5s`) until the very first GGG response
    /// supplies the exact live `X-Rate-Limit-*` tiers for this endpoint.
    fn new_conservative(min_spacing_ms: u64) -> Self {
        Self {
            tiers: vec![TierLimiter::new(1, 5, 10)],
            blocked_until: None,
            last_request: None,
            min_spacing: Duration::from_millis(min_spacing_ms),
        }
    }

    fn compute_wait(&mut self, now: Instant) -> (Duration, bool) {
        let mut ban_wait = Duration::ZERO;
        if let Some(until) = self.blocked_until {
            if until > now {
                ban_wait = until - now;
            } else {
                self.blocked_until = None;
            }
        }

        let mut tier_wait = Duration::ZERO;
        for tier in &mut self.tiers {
            tier_wait = tier_wait.max(tier.wait_for_slot(now));
        }

        let mut spacing_wait = Duration::ZERO;
        if let Some(last) = self.last_request {
            let elapsed = now.saturating_duration_since(last);
            if elapsed < self.min_spacing {
                spacing_wait = self.min_spacing - elapsed;
            }
        }

        let total = ban_wait.max(tier_wait).max(spacing_wait);
        let is_ban = !ban_wait.is_zero() && ban_wait >= tier_wait;
        (total, is_ban)
    }

    fn borrow_all(&mut self, now: Instant) {
        for tier in &mut self.tiers {
            tier.borrow(now);
        }
        self.last_request = Some(now);
    }

    fn block_for(&mut self, now: Instant, secs: u64) {
        let until = now + Duration::from_secs(secs);
        self.blocked_until = Some(match self.blocked_until {
            Some(prev) => prev.max(until),
            None => until,
        });
    }

    /// Parses ALL GGG `X-Rate-Limit-Rules` (`Ip`, `Account`, `Client`, etc.) and updates
    /// every tier's sliding-window state identically to Exiled Exchange 2's `adjustRateLimits`.
    fn sync_from_headers(
        &mut self,
        policy_name: &str,
        status_code: u16,
        headers: &HeaderMap,
        now: Instant,
    ) {
        let retry_after_hdr = headers
            .get("retry-after")
            .and_then(|v| v.to_str().ok());
        let rules_hdr = headers
            .get("x-rate-limit-rules")
            .and_then(|v| v.to_str().ok());

        #[cfg(debug_assertions)]
        {
            let ip_limit_hdr = headers.get("x-rate-limit-ip").and_then(|v| v.to_str().ok());
            let ip_state_hdr = headers
                .get("x-rate-limit-ip-state")
                .and_then(|v| v.to_str().ok());
            eprintln!(
                "[sykCheck RateLimit] policy={policy_name} status={status_code} rules={rules_hdr:?} ip={ip_limit_hdr:?} state={ip_state_hdr:?} retry={retry_after_hdr:?}"
            );
        }
        #[cfg(not(debug_assertions))]
        let _ = (policy_name, status_code);

        if let Some(retry_secs) = retry_after_hdr
            .and_then(|s| s.trim().parse::<u64>().ok())
            .filter(|&s| s > 0)
        {
            self.block_for(now, retry_secs + DESYNC_FIX_SECS);
        }

        let Some(rules_raw) = rules_hdr else {
            return;
        };

        let rule_names: Vec<String> = rules_raw
            .split(',')
            .map(|p| p.trim().to_ascii_lowercase())
            .filter(|p| !p.is_empty())
            .collect();

        let mut server_specs: Vec<(u32, u64, u64, u32)> = Vec::new();

        for rule_name in rule_names {
            let limit_key = format!("x-rate-limit-{rule_name}");
            let state_key = format!("x-rate-limit-{rule_name}-state");

            let Some(l_str) = headers.get(limit_key.as_str()).and_then(|v| v.to_str().ok()) else {
                continue;
            };
            let state_parts: Vec<&str> = headers
                .get(state_key.as_str())
                .and_then(|v| v.to_str().ok())
                .map(|s| s.split(',').collect())
                .unwrap_or_default();

            for (idx, l_entry) in l_str.split(',').enumerate() {
                let nums: Vec<u64> = l_entry
                    .trim()
                    .split(':')
                    .filter_map(|x| x.parse::<u64>().ok())
                    .collect();
                if nums.len() < 3 {
                    continue;
                }
                let max_hits = (nums[0] as u32).max(1);
                let period_secs = nums[1].max(1);
                let penalty_secs = nums[2];
                let mut current_hits = 0u32;

                if let Some(s_entry) = state_parts.get(idx) {
                    let s_nums: Vec<u64> = s_entry
                        .trim()
                        .split(':')
                        .filter_map(|x| x.parse::<u64>().ok())
                        .collect();
                    if s_nums.len() >= 3 {
                        current_hits = s_nums[0] as u32;
                        let active_ban = s_nums[2];
                        if active_ban > 0 {
                            self.block_for(now, active_ban + DESYNC_FIX_SECS);
                        }
                    }
                }
                server_specs.push((max_hits, period_secs, penalty_secs, current_hits));
            }
        }

        if server_specs.is_empty() {
            return;
        }

        // 1. Keep only tiers still present on the server
        let mut next_tiers: Vec<TierLimiter> = Vec::with_capacity(server_specs.len());
        for (max_hits, period_secs, penalty_secs, current_hits) in server_specs {
            if let Some(pos) = self
                .tiers
                .iter()
                .position(|t| t.matches_server(max_hits, period_secs))
            {
                let mut existing = self.tiers.remove(pos);
                existing.penalty_secs = penalty_secs;
                existing.reconcile_server_state(current_hits, now);
                next_tiers.push(existing);
            } else {
                let mut created = TierLimiter::new(max_hits, period_secs, penalty_secs);
                created.reconcile_server_state(current_hits, now);
                next_tiers.push(created);
            }
        }

        next_tiers.sort_by_key(|t| t.raw_period_secs);
        self.tiers = next_tiers;
    }

    fn status(&mut self, name: &str, global_block: Option<Instant>, now: Instant) -> PolicyStatus {
        let (mut wait, _) = self.compute_wait(now);
        if let Some(until) = global_block
            && until > now
        {
            wait = wait.max(until - now);
        }

        // Display the most constrained tier (highest utilization ratio) so the footer pill accurately reflects headroom
        let mut best_used = 0u32;
        let mut best_max = 0u32;
        let mut best_ratio = -1.0f64;
        for tier in &mut self.tiers {
            let u = tier.used(now);
            let m = tier.max_hits;
            let ratio = (u as f64) / (m.max(1) as f64);
            if ratio > best_ratio {
                best_ratio = ratio;
                best_used = u;
                best_max = m;
            }
        }

        PolicyStatus {
            policy: name.to_string(),
            wait_ms: wait.as_millis() as u64,
            used_hits: best_used,
            max_hits: best_max,
        }
    }
}

struct LimiterState {
    buckets: HashMap<RatePolicy, PolicyBucket>,
    global_blocked_until: Option<Instant>,
    global_block_is_cloudflare: bool,
}

pub struct DynamicRateLimiter {
    inner: Mutex<LimiterState>,
}

impl DynamicRateLimiter {
    pub fn new() -> Self {
        let mut buckets = HashMap::new();
        // Start with EE2's conservative 1/5s per-policy defaults until first GGG headers arrive
        buckets.insert(RatePolicy::Search, PolicyBucket::new_conservative(350));
        buckets.insert(RatePolicy::Exchange, PolicyBucket::new_conservative(350));
        buckets.insert(RatePolicy::Fetch, PolicyBucket::new_conservative(250));
        buckets.insert(RatePolicy::Data, PolicyBucket::new_conservative(200));

        Self {
            inner: Mutex::new(LimiterState {
                buckets,
                global_blocked_until: None,
                global_block_is_cloudflare: false,
            }),
        }
    }

    fn emit_status(on_status: Option<&dyn Fn(RateLimitEvent)>, evt: RateLimitEvent) {
        if let Some(cb) = on_status {
            cb(evt);
        }
    }

    /// Acquires a request slot using EE2's exact multi-tier sliding window + `preventQueueCreation`:
    /// - Respects EVERY server tier (short AND long windows like 60s / 300s) with `+2s` desync buffer.
    /// - For `Search`, also checks that `Fetch` isn't blocked > `MAX_SYNC_WAIT_SECS` before burning a Search hit!
    /// - Waits smoothly when delay <= 5s; FAILS FAST immediately when delay > 5s so we NEVER fire into a 429/600s ban!
    pub async fn acquire(
        &self,
        policy: RatePolicy,
        on_status: Option<&(dyn Fn(RateLimitEvent) + Send + Sync)>,
    ) -> Result<(), String> {
        let mut emitted_wait = false;

        loop {
            let (wait, is_429_ban, is_cf_ban, fail_fast_msg) = {
                let mut state = self.inner.lock().await;
                let now = Instant::now();

                let mut global_wait = Duration::ZERO;
                let mut is_cf = false;
                if let Some(until) = state.global_blocked_until {
                    if until > now {
                        global_wait = until - now;
                        is_cf = state.global_block_is_cloudflare;
                    } else {
                        state.global_blocked_until = None;
                        state.global_block_is_cloudflare = false;
                    }
                }

                // EE2 `preventQueueCreation`: before spending a Search hit, ensure Fetch also won't fail long!
                let fetch_pre_wait = if policy == RatePolicy::Search {
                    state
                        .buckets
                        .get_mut(&RatePolicy::Fetch)
                        .map(|b| b.compute_wait(now).0)
                        .unwrap_or(Duration::ZERO)
                } else {
                    Duration::ZERO
                };

                let bucket = state
                    .buckets
                    .get_mut(&policy)
                    .ok_or_else(|| format!("Unknown rate limit policy: {}", policy.as_str()))?;
                let (policy_wait, policy_is_ban) = bucket.compute_wait(now);

                let total_wait = policy_wait.max(global_wait).max(fetch_pre_wait);
                let is_ban = !global_wait.is_zero() || policy_is_ban;

                if total_wait.is_zero() {
                    bucket.borrow_all(now);
                    (Duration::ZERO, false, false, None)
                } else if total_wait > Duration::from_secs(MAX_SYNC_WAIT_SECS) {
                    let secs = total_wait.as_secs().max(1);
                    let msg = if is_ban {
                        let src = if is_cf { "Cloudflare" } else { "GGG" };
                        format!(
                            "Rate limited by {src} (HTTP 429): รอ {secs} วินาทีก่อนค้นหาใหม่"
                        )
                    } else {
                        format!(
                            "Rate Limit Guard: รอ {secs} วินาทีแล้วกดค้นหาใหม่ (ป้องกันบล็อก 600 วิ)"
                        )
                    };
                    (total_wait, is_ban, is_cf, Some(msg))
                } else {
                    (total_wait, is_ban, is_cf, None)
                }
            };

            if let Some(err_msg) = fail_fast_msg {
                let secs = wait.as_secs().max(1);
                let banner = if is_429_ban {
                    let src = if is_cf_ban { "Cloudflare" } else { "GGG" };
                    format!("{src} Cooldown (429): รอ {secs} วินาที...")
                } else {
                    format!("Rate Limit Guard: รอ {secs} วินาที...")
                };
                Self::emit_status(
                    on_status.map(|f| f as &dyn Fn(RateLimitEvent)),
                    RateLimitEvent {
                        active: true,
                        policy: policy.as_str().to_string(),
                        wait_secs: secs,
                        is_429: is_429_ban,
                        message: banner,
                    },
                );
                return Err(err_msg);
            }

            if wait.is_zero() {
                if emitted_wait {
                    Self::emit_status(
                        on_status.map(|f| f as &dyn Fn(RateLimitEvent)),
                        RateLimitEvent {
                            active: false,
                            policy: policy.as_str().to_string(),
                            wait_secs: 0,
                            is_429: false,
                            message: String::new(),
                        },
                    );
                }
                return Ok(());
            }

            let wait_secs = wait.as_secs().max(1);
            if wait >= Duration::from_millis(800) {
                emitted_wait = true;
                Self::emit_status(
                    on_status.map(|f| f as &dyn Fn(RateLimitEvent)),
                    RateLimitEvent {
                        active: true,
                        policy: policy.as_str().to_string(),
                        wait_secs,
                        is_429: is_429_ban,
                        message: format!("API Cooldown: รอ {wait_secs} วินาที..."),
                    },
                );
                tokio::time::sleep(wait.min(Duration::from_secs(1))).await;
            } else {
                tokio::time::sleep(wait).await;
            }
        }
    }

    pub async fn sync_headers(&self, policy: RatePolicy, status_code: u16, headers: &HeaderMap) {
        let mut state = self.inner.lock().await;
        let now = Instant::now();
        if let Some(bucket) = state.buckets.get_mut(&policy) {
            bucket.sync_from_headers(policy.as_str(), status_code, headers, now);
        }
    }

    /// Handles `429 Too Many Requests`: respects exact `Retry-After` (default 60s when absent),
    /// syncs all server headers, and only blocks globally if Cloudflare issued the 429 without GGG rules.
    pub async fn handle_429(
        &self,
        policy: RatePolicy,
        headers: &HeaderMap,
        on_status: Option<&(dyn Fn(RateLimitEvent) + Send + Sync)>,
    ) -> u64 {
        let retry_secs = headers
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .filter(|&s| s > 0)
            .unwrap_or(60);

        let is_cloudflare = headers.get("x-rate-limit-ip").is_none()
            && headers.get("x-rate-limit-rules").is_none();

        {
            let mut state = self.inner.lock().await;
            let now = Instant::now();
            if is_cloudflare {
                let until = now + Duration::from_secs(retry_secs + DESYNC_FIX_SECS);
                state.global_blocked_until = Some(match state.global_blocked_until {
                    Some(prev) => prev.max(until),
                    None => until,
                });
                state.global_block_is_cloudflare = true;
            }
            if let Some(bucket) = state.buckets.get_mut(&policy) {
                bucket.sync_from_headers(policy.as_str(), 429, headers, now);
                bucket.block_for(now, retry_secs + DESYNC_FIX_SECS);
            }
        }

        let source_lbl = if is_cloudflare { "Cloudflare" } else { "GGG" };
        Self::emit_status(
            on_status.map(|f| f as &dyn Fn(RateLimitEvent)),
            RateLimitEvent {
                active: true,
                policy: policy.as_str().to_string(),
                wait_secs: retry_secs,
                is_429: true,
                message: format!("{source_lbl} Cooldown (429): รอ {retry_secs} วินาที..."),
            },
        );

        retry_secs
    }

    pub async fn get_status(&self) -> Vec<PolicyStatus> {
        let mut state = self.inner.lock().await;
        let now = Instant::now();
        let global_block = state.global_blocked_until;
        [
            RatePolicy::Search,
            RatePolicy::Exchange,
            RatePolicy::Fetch,
            RatePolicy::Data,
        ]
        .iter()
        .filter_map(|p| {
            state
                .buckets
                .get_mut(p)
                .map(|b| b.status(p.as_str(), global_block, now))
        })
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::HeaderValue;

    fn run_async<F: std::future::Future>(fut: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .expect("tokio current_thread runtime")
            .block_on(fut)
    }

    #[test]
    fn parses_ggg_rate_limit_headers_and_syncs_exact_server_state() {
        run_async(async {
            let limiter = DynamicRateLimiter::new();
            let mut headers = HeaderMap::new();
            headers.insert("x-rate-limit-rules", HeaderValue::from_static("Ip"));
            headers.insert(
                "x-rate-limit-ip",
                HeaderValue::from_static("5:10:60,15:60:120"),
            );
            headers.insert(
                "x-rate-limit-ip-state",
                HeaderValue::from_static("4:10:0,4:60:0"),
            );

            limiter.sync_headers(RatePolicy::Search, 200, &headers).await;
            let statuses = limiter.get_status().await;
            let search = statuses
                .iter()
                .find(|s| s.policy == "search")
                .expect("search status");
            assert_eq!(search.max_hits, 5);
            assert_eq!(search.used_hits, 4);
            // 4/5 used means 1 slot is STILL open -> zero wait (no premature blocking!)
            assert_eq!(search.wait_ms, 0);
        });
    }

    #[test]
    fn fails_fast_when_long_window_tier_is_full_to_prevent_600s_ban() {
        run_async(async {
            let limiter = DynamicRateLimiter::new();
            let mut headers = HeaderMap::new();
            headers.insert("x-rate-limit-rules", HeaderValue::from_static("Ip"));
            headers.insert(
                "x-rate-limit-ip",
                HeaderValue::from_static("5:10:60,15:60:120,30:300:600"),
            );
            headers.insert(
                "x-rate-limit-ip-state",
                HeaderValue::from_static("1:10:0,15:60:0,15:300:0"),
            );

            limiter.sync_headers(RatePolicy::Search, 200, &headers).await;
            // 15/15 used in 60s tier -> MUST fail fast instead of firing request #16 into a 120s/600s ban!
            let res = limiter.acquire(RatePolicy::Search, None).await;
            assert!(res.is_err(), "Expected fail-fast guard when 15/15 tier is full");
        });
    }

    #[test]
    fn exchange_policy_has_independent_bucket_from_search() {
        run_async(async {
            let limiter = DynamicRateLimiter::new();
            let mut full_search = HeaderMap::new();
            full_search.insert("x-rate-limit-rules", HeaderValue::from_static("Ip"));
            full_search.insert("x-rate-limit-ip", HeaderValue::from_static("5:10:60"));
            full_search.insert("x-rate-limit-ip-state", HeaderValue::from_static("5:10:0"));
            limiter
                .sync_headers(RatePolicy::Search, 200, &full_search)
                .await;

            // Search is full, but Exchange has its own independent bucket
            assert!(limiter.acquire(RatePolicy::Search, None).await.is_err());
            assert!(limiter.acquire(RatePolicy::Exchange, None).await.is_ok());
        });
    }

    #[test]
    fn handles_cloudflare_429_globally_and_ggg_429_per_policy() {
        run_async(async {
            let limiter = DynamicRateLimiter::new();
            let cf_headers = HeaderMap::new(); // No x-rate-limit-ip -> Cloudflare 429
            let secs = limiter
                .handle_429(RatePolicy::Search, &cf_headers, None)
                .await;
            assert_eq!(secs, 60);

            let statuses = limiter.get_status().await;
            let fetch = statuses
                .iter()
                .find(|s| s.policy == "fetch")
                .expect("fetch status");
            assert!(fetch.wait_ms >= 58_000);
        });
    }
}
