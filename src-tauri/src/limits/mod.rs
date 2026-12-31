//! Plan limits (S73): how much of each subscription's 5-hour session and
//! week is used, and when each resets, for the bottom bar and the phone, as
//! Orca's status bar shows them. Claude's come from its OAuth usage endpoint
//! (claude.rs), Codex's from Codex itself (codex_live.rs), else its own
//! session logs (codex.rs).
//!
//! The server side of Orca's refresh rules lives here: a provider is fetched
//! at most once per 5 minutes, whoever asks (a refresh click included); a
//! failure backs off from 30 s, doubling to 15 minutes; a 429 waits its
//! Retry-After; a refused token isn't sent again for 15 minutes unless the
//! token changes. A window that has reset since it was read is read again
//! without the 5-minute wait, and until then answered as started again at
//! 0. The clients decide when to ask (start, focus, every 15 minutes while
//! the window shows, and when a reset passes); session health asks too, only
//! while a thread is stopped at a limit whose message has no reset time.

mod claude;
mod codex;
mod codex_live;
pub(crate) mod full;
mod gemini;
#[cfg(test)]
mod tests;

use serde::Serialize;
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// The least time between two reads of one provider.
const MIN_GAP_MS: u64 = 5 * 60_000;
const FIRST_BACKOFF_MS: u64 = 30_000;
const MAX_BACKOFF_MS: u64 = 15 * 60_000;
/// A Retry-After past this is taken as a day: a broken header mustn't stop
/// the reads for good.
const MAX_RETRY_AFTER_MS: u64 = 24 * 3_600_000;

/// One of a plan's usage windows.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    /// 0–100.
    pub used_percent: f64,
    /// 300 (5h), 10080 (a week), 43200 (a month).
    pub window_minutes: u64,
    /// Unix ms, when the provider says.
    pub resets_at: Option<u64>,
}

/// Pay-as-you-go use past the plan (Claude's "extra usage").
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Extra {
    pub enabled: bool,
    pub spent: Option<f64>,
    pub limit: Option<f64>,
    pub currency: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Windows {
    pub session: Option<Window>,
    pub weekly: Option<Window>,
    /// Claude's own weekly limit on Fable.
    pub fable_weekly: Option<Window>,
    /// Only when the plan has neither a session nor a week (a spend cap).
    pub monthly: Option<Window>,
    pub extra: Option<Extra>,
}

impl Windows {
    fn each(&self) -> impl Iterator<Item = &Window> {
        [
            &self.session,
            &self.weekly,
            &self.fable_weekly,
            &self.monthly,
        ]
        .into_iter()
        .flatten()
    }

    /// Whether a window read at `read` has reset since: what was read is
    /// no longer how things stand.
    pub(crate) fn reset_since(&self, read: u64, now: u64) -> bool {
        self.each()
            .filter_map(|w| w.resets_at)
            .any(|at| read < at && at <= now)
    }

    /// The windows as they stand at `now`: one whose reset has passed has
    /// started again at 0, as Codex's do (codex.rs).
    pub(crate) fn rolled(mut self, now: u64) -> Self {
        for w in [
            &mut self.session,
            &mut self.weekly,
            &mut self.fable_weekly,
            &mut self.monthly,
        ]
        .into_iter()
        .flatten()
        {
            if w.resets_at.is_some_and(|at| at <= now) {
                w.used_percent = 0.0;
                w.resets_at = None;
            }
        }
        self
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ok,
    /// The last read failed; the windows are the last good ones, if any.
    Error,
    /// Nothing to read on this machine (not signed in, never ran).
    Unavailable,
}

/// One provider's limits as the bar shows them (`src/nebula/planLimits.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub provider: &'static str,
    pub status: Status,
    #[serde(flatten)]
    pub windows: Windows,
    /// "pro", "max_20x", "plus": as the provider names it.
    pub plan: Option<String>,
    pub error: Option<String>,
    /// Unix ms the windows were read; 0 for never.
    pub updated_at: u64,
}

impl Provider {
    fn unavailable(provider: &'static str, why: &str) -> Self {
        Provider {
            provider,
            status: Status::Unavailable,
            windows: Windows::default(),
            plan: None,
            error: Some(why.into()),
            updated_at: 0,
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Report {
    pub providers: Vec<Provider>,
}

/// Why a read failed, for the wait before the next one.
#[derive(Debug, PartialEq)]
pub(crate) enum Failure {
    /// 401 or 403: the token is expired or refused.
    Refused(String),
    /// 429, with how long it asked to be left (ms).
    RateLimited(Option<u64>),
    /// Anything else: the network, a 5xx, an answer that didn't parse.
    Other(String),
}

impl Failure {
    fn message(&self) -> String {
        match self {
            Failure::Refused(m) | Failure::Other(m) => m.clone(),
            Failure::RateLimited(_) => "Claude's usage check is rate limited right now.".into(),
        }
    }
}

/// When a provider may be read again.
#[derive(Default, Debug, PartialEq)]
pub(crate) struct Gate {
    next_at: u64,
    backoff: u64,
    /// The token a 401/403 refused (its fingerprint): a new one goes at once.
    refused: Option<u64>,
}

impl Gate {
    pub(crate) fn due(&self, now: u64, token: u64) -> bool {
        self.refused.is_some_and(|r| r != token) || now >= self.next_at
    }

    pub(crate) fn succeeded(&mut self, now: u64) {
        *self = Gate {
            next_at: now + MIN_GAP_MS,
            backoff: 0,
            refused: None,
        };
    }

    pub(crate) fn failed(&mut self, now: u64, why: &Failure, token: u64) {
        let backoff = if self.backoff == 0 {
            FIRST_BACKOFF_MS
        } else {
            (self.backoff * 2).min(MAX_BACKOFF_MS)
        };
        let wait = match why {
            Failure::Refused(_) => {
                self.refused = Some(token);
                MAX_BACKOFF_MS
            }
            Failure::RateLimited(after) => after.map_or(backoff, |a| a.min(MAX_RETRY_AFTER_MS)),
            Failure::Other(_) => backoff,
        };
        self.backoff = backoff;
        self.next_at = now + wait.max(FIRST_BACKOFF_MS);
    }
}

#[derive(Default)]
struct Cache {
    claude: Option<Provider>,
    gate: Gate,
    /// Codex's last live reading, and why the last ask failed.
    codex: Option<codex::Reading>,
    codex_why: Option<String>,
    codex_gate: Gate,
    /// Codex's last answer, live or from its logs.
    codex_said: Option<Provider>,
    gemini: Option<Provider>,
    gemini_gate: Gate,
}

/// The last read of each provider, shared by every window and phone, and by
/// session health.
#[derive(Default, Clone)]
pub struct LimitsState(Arc<tokio::sync::Mutex<Cache>>);

/// This process's one cache, so whoever asks waits behind the same gates.
pub fn shared() -> &'static LimitsState {
    static SHARED: OnceLock<LimitsState> = OnceLock::new();
    SHARED.get_or_init(LimitsState::default)
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// A read's result folded into what was known: new windows on success; on
/// failure the last good ones kept, with the error.
pub(crate) fn settle(
    last: Option<&Provider>,
    read: Result<Windows, Failure>,
    plan: Option<String>,
    now: u64,
) -> Provider {
    match read {
        Ok(windows) => Provider {
            provider: "claude",
            status: Status::Ok,
            windows,
            plan,
            error: None,
            updated_at: now,
        },
        Err(why) => Provider {
            provider: "claude",
            status: Status::Error,
            windows: last.map(|p| p.windows.clone()).unwrap_or_default(),
            plan: plan.or_else(|| last.and_then(|p| p.plan.clone())),
            error: Some(why.message()),
            updated_at: last.map_or(0, |p| p.updated_at),
        },
    }
}

/// Every provider's limits. `refresh` reads afresh where the gate allows;
/// without it the last read is given back (a first call reads anyway).
pub async fn plan_limits(refresh: bool, state: &LimitsState) -> Result<Report, String> {
    Ok(Report {
        providers: vec![
            claude_limits(refresh, state).await?,
            codex_limits(refresh, state).await?,
            gemini_limits(refresh, state).await?,
        ],
    })
}

async fn claude_limits(refresh: bool, state: &LimitsState) -> Result<Provider, String> {
    let mut cache = state.0.lock().await;
    if refresh || cache.claude.is_none() {
        let (last, gate) = (cache.claude.take(), std::mem::take(&mut cache.gate));
        let (next, gate) =
            tauri::async_runtime::spawn_blocking(move || claude::refresh(last, gate, now_ms()))
                .await
                .map_err(|e| e.to_string())?;
        cache.claude = Some(next);
        cache.gate = gate;
    }
    // The cache keeps what was read; the answer is how it stands now.
    let mut claude = cache.claude.clone().expect("read above");
    claude.windows = claude.windows.rolled(now_ms());
    Ok(claude)
}

async fn codex_limits(refresh: bool, state: &LimitsState) -> Result<Provider, String> {
    let mut cache = state.0.lock().await;
    if (refresh || cache.codex.is_none()) && cache.codex_gate.due(now_ms(), 0) {
        let asked =
            tauri::async_runtime::spawn_blocking(|| codex_live::ask(crate::router::login_path()))
                .await
                .map_err(|e| e.to_string())?;
        let now = now_ms();
        match asked.and_then(|r| {
            codex_live::parse(&r, now / 1000)
                .ok_or_else(|| "This Codex login has no ChatGPT plan limits.".to_string())
        }) {
            Ok(reading) => {
                cache.codex = Some(reading);
                cache.codex_why = None;
                cache.codex_gate.succeeded(now);
            }
            Err(why) => {
                cache
                    .codex_gate
                    .failed(now, &Failure::Other(why.clone()), 0);
                cache.codex_why = Some(why);
            }
        }
    }
    let (live, why) = (cache.codex.clone(), cache.codex_why.clone());
    drop(cache);
    let codex = tauri::async_runtime::spawn_blocking(move || {
        codex::choose(
            live.as_ref(),
            codex::from_logs(&codex::home()),
            why.as_deref(),
            now_ms(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    state.0.lock().await.codex_said = Some(codex.clone());
    Ok(codex)
}

async fn gemini_limits(refresh: bool, state: &LimitsState) -> Result<Provider, String> {
    let mut cache = state.0.lock().await;
    if refresh || cache.gemini.is_none() {
        let (last, gate) = (cache.gemini.take(), std::mem::take(&mut cache.gemini_gate));
        let path_env = crate::router::login_path().to_string();
        let (next, gate) = tauri::async_runtime::spawn_blocking(move || {
            gemini::refresh(last, gate, now_ms(), &path_env)
        })
        .await
        .map_err(|e| e.to_string())?;
        cache.gemini = Some(next);
        cache.gemini_gate = gate;
    }
    let mut gem = cache.gemini.clone().expect("read above");
    gem.windows = gem.windows.rolled(now_ms());
    Ok(gem)
}

/// `provider`'s limits, read afresh where its gate allows (session health's
/// look for a stopped thread). None for one with no limits to read.
pub(crate) async fn look(provider: &str, state: &LimitsState) -> Option<Provider> {
    match provider {
        "claude" => claude_limits(true, state).await.ok(),
        "codex" => codex_limits(true, state).await.ok(),
        "gemini" => gemini_limits(true, state).await.ok(),
        _ => None,
    }
}

/// `provider`'s limits as last read by anyone, as they stand now; nothing is
/// read for it. None before the first read, and while one is under way.
pub(crate) fn known(provider: &str, state: &LimitsState) -> Option<Provider> {
    let cache = state.0.try_lock().ok()?;
    let mut last = match provider {
        "claude" => cache.claude.clone(),
        "codex" => cache.codex_said.clone(),
        "gemini" => cache.gemini.clone(),
        _ => None,
    }?;
    last.windows = last.windows.rolled(now_ms());
    Some(last)
}
