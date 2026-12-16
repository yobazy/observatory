//! How an instance is doing, from its last answer (pure). A refused key
//! stops the polling until the key is replaced; anything else that isn't
//! n8n's JSON (no answer, a 5xx, a web page in its place) is unreachable,
//! tried again after a backoff that doubles from 1 s to 30 s, or after the
//! `Retry-After` n8n gave, up to 5 minutes. Data read before a failure stays
//! on screen, marked stale.

use super::client::Reply;
use serde::{Deserialize, Serialize};

/// The longest `Retry-After` honoured.
pub const RETRY_AFTER_CAP_S: u64 = 300;
const BACKOFF_FIRST_MS: u64 = 1_000;
const BACKOFF_MAX_MS: u64 = 30_000;

/// What the apps show for an instance.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Health {
    /// The last read worked.
    #[default]
    Ok,
    /// n8n refused the key (401 or 403).
    BadKey,
    /// The last read failed and there's nothing read before it.
    Unreachable,
    /// The last read failed; what's shown is from an earlier one.
    Stale,
}

/// What one answer says about the instance.
#[derive(Clone, Debug, PartialEq)]
pub enum Read {
    Ok,
    BadKey,
    /// With the wait n8n asked for, in seconds, capped.
    Unreachable {
        retry_after_s: Option<u64>,
    },
}

/// n8n's own JSON, not a proxy's or a login page's HTML.
fn is_json(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v.is_object())
}

pub fn judge(reply: &Result<Reply, String>) -> Read {
    let r = match reply {
        Err(_) => {
            return Read::Unreachable {
                retry_after_s: None,
            }
        }
        Ok(r) => r,
    };
    match r.status {
        401 | 403 => Read::BadKey,
        200..=299 if is_json(&r.body) => Read::Ok,
        429 | 500..=599 => Read::Unreachable {
            retry_after_s: r.retry_after.map(|s| s.min(RETRY_AFTER_CAP_S)),
        },
        _ => Read::Unreachable {
            retry_after_s: None,
        },
    }
}

/// The wait before try `attempt` (1 for the first retry): 1, 2, 4, 8, 16,
/// then 30 s, each within ±20% by `jitter` (0 to 1).
pub fn backoff_ms(attempt: u32, jitter: f64) -> u64 {
    let doubled = BACKOFF_FIRST_MS.saturating_mul(1 << attempt.saturating_sub(1).min(16));
    let base = doubled.min(BACKOFF_MAX_MS) as f64;
    (base * (0.8 + 0.4 * jitter.clamp(0.0, 1.0))) as u64
}

/// How long to wait after an unreachable answer: what n8n asked for, else
/// the backoff.
pub fn wait_ms(read: &Read, attempt: u32, jitter: f64) -> u64 {
    match read {
        Read::Unreachable {
            retry_after_s: Some(s),
        } => s * 1000,
        _ => backoff_ms(attempt, jitter),
    }
}

/// What the apps show after `read`, given whether earlier data is on screen.
pub fn shown(read: &Read, had_data: bool) -> Health {
    match read {
        Read::Ok => Health::Ok,
        Read::BadKey => Health::BadKey,
        Read::Unreachable { .. } if had_data => Health::Stale,
        Read::Unreachable { .. } => Health::Unreachable,
    }
}

/// A number from 0 to 1 that differs from call to call, for the jitter.
pub fn jitter() -> f64 {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    f64::from(nanos % 1000) / 999.0
}
