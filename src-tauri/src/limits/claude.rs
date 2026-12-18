//! Claude's plan limits: the OAuth token Claude Code keeps (the macOS
//! Keychain first, else `.credentials.json`), sent to its usage endpoint, as
//! Orca reads it (pc:/data/ref/orca src/main/rate-limits/providers/claude/).
//! The token goes to curl on stdin, never as an argument, and is never
//! logged or answered with: only its fingerprint is kept, to tell a new one.

use super::{settle, Extra, Failure, Gate, Provider, Status, Window, Windows};
use serde_json::Value;
use std::path::PathBuf;

const USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";
const TIMEOUT_SECS: u32 = 10;
const WEEK: u64 = 10_080;
const MONTH: u64 = 43_200;
const NOT_SIGNED_IN: &str = "Sign in to Claude Code on this machine to see its limits.";

/// What Claude Code stored for its login.
#[derive(Debug, PartialEq)]
pub(crate) struct Creds {
    pub token: String,
    pub plan: Option<String>,
}

/// Claude Code's credentials JSON (the Keychain item's text, or the file).
pub(crate) fn parse_creds(raw: &str) -> Option<Creds> {
    let v: Value = serde_json::from_str(raw).ok()?;
    let oauth = &v["claudeAiOauth"];
    let token = oauth["accessToken"].as_str().filter(|t| !t.is_empty())?;
    Some(Creds {
        token: token.into(),
        plan: plan_name(
            oauth["subscriptionType"].as_str(),
            oauth["rateLimitTier"].as_str(),
        ),
    })
}

/// "max" with the tier "default_claude_max_20x" is "max_20x"; the tier never
/// names a plan alone.
pub(crate) fn plan_name(subscription: Option<&str>, tier: Option<&str>) -> Option<String> {
    let plan = subscription.map(str::trim).filter(|p| !p.is_empty())?;
    let times = tier
        .and_then(|t| t.trim().rsplit_once("max_"))
        .map(|(_, n)| n.to_ascii_lowercase())
        .filter(|n| n.ends_with('x') && n[..n.len() - 1].bytes().all(|b| b.is_ascii_digit()));
    Some(match times {
        Some(n) if plan.eq_ignore_ascii_case("max") && n.len() > 1 => format!("max_{n}"),
        _ => plan.into(),
    })
}

/// A `resets_at`: an ISO time, or epoch seconds or milliseconds (as a
/// number or a string); above 1e10 is milliseconds. Unix ms.
pub(crate) fn reset_ms(v: &Value) -> Option<u64> {
    let epoch = |n: f64| {
        let ms = if n > 1e10 { n } else { n * 1000.0 };
        (n.is_finite() && n > 0.0).then_some(ms as u64)
    };
    match v {
        Value::Number(n) => epoch(n.as_f64()?),
        Value::String(s) if s.trim().parse::<f64>().is_ok() => epoch(s.trim().parse().ok()?),
        Value::String(s) => chrono::DateTime::parse_from_rfc3339(s.trim())
            .ok()
            .and_then(|t| u64::try_from(t.timestamp_millis()).ok()),
        _ => None,
    }
}

/// `{utilization | used_percentage, resets_at}`; none without a percent.
pub(crate) fn window(v: &Value, minutes: u64) -> Option<Window> {
    let used = v["utilization"]
        .as_f64()
        .or_else(|| v["used_percentage"].as_f64())?;
    Some(Window {
        used_percent: used.clamp(0.0, 100.0),
        window_minutes: minutes,
        resets_at: reset_ms(&v["resets_at"]),
    })
}

/// `{amount_minor, currency, exponent}`, or a bare number, in major units.
fn money(v: &Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    let minor = v["amount_minor"].as_f64()?;
    let exp = v["exponent"].as_u64().unwrap_or(2);
    (exp <= 6).then(|| minor / 10f64.powi(exp as i32))
}

/// Overage: the `spend` object, else the older `extra_usage` (minor units),
/// with its percent of the cap.
fn extra(v: &Value) -> Option<(Extra, Option<f64>)> {
    let s = &v["spend"];
    if s.is_object() {
        let spent = money(&s["used"]);
        let limit = money(&s["limit"]).or_else(|| money(&s["cap"]["money"]));
        if limit.is_some() || s["balance"].is_number() || s["balance"].is_object() {
            let percent = s["percent"].as_f64().or(match (spent, limit) {
                (Some(a), Some(b)) if b > 0.0 => Some(a / b * 100.0),
                _ => None,
            });
            let currency = ["used", "limit"]
                .iter()
                .find_map(|k| s[*k]["currency"].as_str())
                .unwrap_or("USD");
            return Some((
                Extra {
                    enabled: s["enabled"] == true,
                    spent,
                    limit,
                    currency: currency.into(),
                },
                percent.map(|p| p.clamp(0.0, 100.0)),
            ));
        }
    }
    let e = &v["extra_usage"];
    let exp = e["decimal_places"].as_u64().unwrap_or(2).min(6) as i32;
    let limit = e["monthly_limit"].as_f64()? / 10f64.powi(exp);
    let spent = e["used_credits"].as_f64().map(|u| u / 10f64.powi(exp));
    let percent = match spent {
        Some(s) if limit > 0.0 => Some(s / limit * 100.0),
        _ => e["utilization"].as_f64(),
    };
    Some((
        Extra {
            enabled: e["is_enabled"] == true,
            spent,
            limit: Some(limit),
            currency: e["currency"]
                .as_str()
                .map(str::trim)
                .filter(|c| !c.is_empty())
                .unwrap_or("USD")
                .into(),
        },
        percent.map(|p| p.clamp(0.0, 100.0)),
    ))
}

/// The usage endpoint's answer as windows.
pub(crate) fn parse_usage(body: &str) -> Result<Windows, Failure> {
    let v: Value = serde_json::from_str(body)
        .ok()
        .filter(Value::is_object)
        .ok_or_else(|| Failure::Other("Claude's usage answer didn't read as usage.".into()))?;
    let session = window(&v["five_hour"], 300);
    let weekly = window(&v["seven_day"], WEEK);
    let scoped = v["limits"].as_array().and_then(|all| {
        all.iter().find(|l| {
            l["kind"] == "weekly_scoped"
                && l["percent"].is_number()
                && l["scope"]["model"]["display_name"]
                    .as_str()
                    .is_some_and(|n| n.trim().eq_ignore_ascii_case("fable"))
        })
    });
    let fable_weekly = scoped
        .and_then(|l| {
            window(
                &serde_json::json!({ "used_percentage": l["percent"], "resets_at": l["resets_at"] }),
                WEEK,
            )
        })
        .or_else(|| {
            ["fable_weekly", "fable_seven_day", "seven_day_fable"]
                .iter()
                .find_map(|k| window(&v[*k], WEEK))
        });
    let extra = extra(&v);
    // A spend cap binds only a plan without the session and week windows
    // (Enterprise seats); otherwise it's overage after them.
    let monthly = match (&session, &weekly, &extra) {
        (None, None, Some((e, Some(p)))) if e.limit.is_some_and(|l| l > 0.0) => Some(Window {
            used_percent: *p,
            window_minutes: MONTH,
            resets_at: None,
        }),
        _ => None,
    };
    Ok(Windows {
        session,
        weekly,
        fable_weekly,
        monthly,
        extra: extra.map(|(e, _)| e),
    })
}

/// How the endpoint answered, by status: the windows, or why not.
pub(crate) fn classify(
    code: u16,
    body: &str,
    retry_after: Option<u64>,
) -> Result<Windows, Failure> {
    match code {
        200 => parse_usage(body),
        401 | 403 => Err(Failure::Refused(
            "Claude's sign-in has expired. Run claude once on this machine to renew it.".into(),
        )),
        429 => Err(Failure::RateLimited(retry_after)),
        _ => {
            let said = serde_json::from_str::<Value>(body)
                .ok()
                .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
                .map(|m| format!(": {}", m.chars().take(200).collect::<String>()))
                .unwrap_or_default();
            Err(Failure::Other(format!(
                "Claude's usage check answered {code}{said}"
            )))
        }
    }
}

/// Retry-After as ms: seconds, or an HTTP date from `now`.
pub(crate) fn retry_after_ms(text: &str, now: u64) -> Option<u64> {
    let t = text.trim();
    if let Ok(secs) = t.parse::<u64>() {
        return Some(secs.saturating_mul(1000));
    }
    let at = chrono::DateTime::parse_from_rfc2822(t)
        .ok()?
        .timestamp_millis();
    Some(u64::try_from(at).ok()?.saturating_sub(now))
}

/// A short, stable fingerprint of the token (FNV-1a), to tell a new one.
pub(crate) fn fingerprint(token: &str) -> u64 {
    token.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// Where the call goes: the real endpoint, or for the sandbox's fixture a
/// loopback address in `OBSERVATORY_CLAUDE_USAGE_URL`, never anywhere else.
pub(crate) fn usage_url(over: Option<&str>) -> &str {
    match over {
        Some(u)
            if ["http://127.0.0.1:", "http://localhost:", "http://[::1]:"]
                .iter()
                .any(|p| u.starts_with(p)) =>
        {
            u
        }
        _ => USAGE_URL,
    }
}

/// A curl config value: quoted, with `\` and `"` escaped.
fn quote(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!("\"{escaped}\"")
}

/// curl's config for the call, read from its stdin so the token isn't in
/// the process list.
pub(crate) fn curl_config(url: &str, token: &str) -> String {
    let proto = if url.starts_with("https://") {
        "=https"
    } else {
        "=http"
    };
    [
        format!("url = {}", quote(url)),
        "silent".into(),
        "show-error".into(),
        format!("max-time = {TIMEOUT_SECS}"),
        format!("proto = {}", quote(proto)),
        format!(
            "header = {}",
            quote(&format!("Authorization: Bearer {token}"))
        ),
        format!("header = {}", quote("anthropic-beta: oauth-2025-04-20")),
        format!("header = {}", quote("Accept: application/json")),
        format!("user-agent = {}", quote(&user_agent())),
        format!(
            "write-out = {}",
            quote("\n%{http_code} %header{retry-after}")
        ),
    ]
    .join("\n")
        + "\n"
}

/// Who's asking, honestly: Observatory and its version.
pub(crate) fn user_agent() -> String {
    format!("observatory/{}", env!("CARGO_PKG_VERSION"))
}

/// curl's output: the body, then a last line with the status and Retry-After.
pub(crate) fn split_output(out: &str, now: u64) -> Option<(u16, &str, Option<u64>)> {
    let (body, tail) = out.rsplit_once('\n').unwrap_or(("", out));
    let (code, retry) = tail.trim().split_once(' ').unwrap_or((tail.trim(), ""));
    let code = code.parse::<u16>().ok().filter(|c| *c != 0)?;
    let retry = retry_after_ms(retry, now);
    Some((code, body, retry))
}

fn fetch(token: &str, now: u64) -> Result<Windows, Failure> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let over = std::env::var("OBSERVATORY_CLAUDE_USAGE_URL").ok();
    let config = curl_config(usage_url(over.as_deref()), token);
    // -q first: no ~/.curlrc, which could send the token elsewhere.
    let mut child = Command::new("curl")
        .args(["-q", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Failure::Other(format!("Couldn't run curl: {e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(config.as_bytes());
    }
    let out = child
        .wait_with_output()
        .map_err(|e| Failure::Other(e.to_string()))?;
    let text = String::from_utf8_lossy(&out.stdout);
    match split_output(&text, now) {
        Some((code, body, retry)) => classify(code, body, retry),
        None => Err(Failure::Other(format!(
            "Couldn't reach Claude: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))),
    }
}

fn config_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
}

/// The Keychain item Claude Code 2.1+ keeps its login in: its own name, or
/// with a `$CLAUDE_CONFIG_DIR`'s hash for a login of that folder.
#[cfg(target_os = "macos")]
fn keychain_creds(dir: Option<&std::path::Path>) -> Option<Creds> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let service = match dir {
        None => "Claude Code-credentials".to_string(),
        Some(d) => {
            let hash = ring::digest::digest(&ring::digest::SHA256, d.to_string_lossy().as_bytes());
            let hex: String = hash.as_ref()[..4]
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            format!("Claude Code-credentials-{hex}")
        }
    };
    let user = std::env::var("USER")
        .ok()
        .filter(|u| {
            !u.is_empty()
                && u.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
        .unwrap_or_else(|| "claude-code-user".into());
    let mut child = Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", &service, "-a", &user, "-w"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    // A Keychain prompt nobody answers mustn't hold the read.
    let deadline = Instant::now() + Duration::from_secs(3);
    while child.try_wait().ok()?.is_none() {
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let out = child.wait_with_output().ok()?;
    out.status
        .success()
        .then(|| parse_creds(String::from_utf8_lossy(&out.stdout).trim()))
        .flatten()
}

#[cfg(not(target_os = "macos"))]
fn keychain_creds(_dir: Option<&std::path::Path>) -> Option<Creds> {
    None
}

fn read_creds() -> Option<Creds> {
    let dir = config_dir();
    keychain_creds(dir.as_deref()).or_else(|| {
        let dir = dir.or_else(|| dirs::home_dir().map(|h| h.join(".claude")))?;
        parse_creds(&std::fs::read_to_string(dir.join(".credentials.json")).ok()?)
    })
}

/// Read Claude's limits if the gate lets it: the provider to show, and the
/// gate after.
pub(super) fn refresh(last: Option<Provider>, mut gate: Gate, now: u64) -> (Provider, Gate) {
    let Some(creds) = read_creds() else {
        return (Provider::unavailable("claude", NOT_SIGNED_IN), gate);
    };
    let token = fingerprint(&creds.token);
    // A good read whose window has reset since is stale at once: the 5
    // minutes between reads don't hold it (a failure's backoff still does).
    let reset = |p: &Provider| p.status == Status::Ok && p.windows.reset_since(p.updated_at, now);
    if let Some(last) = last.as_ref().filter(|p| !gate.due(now, token) && !reset(p)) {
        return (last.clone(), gate);
    }
    let read = fetch(&creds.token, now);
    match &read {
        Ok(_) => gate.succeeded(now),
        Err(why) => gate.failed(now, why, token),
    }
    (settle(last.as_ref(), read, creds.plan, now), gate)
}
