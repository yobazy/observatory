use super::claude::{
    classify, curl_config, fingerprint, parse_creds, parse_usage, plan_name, split_output,
    usage_url, user_agent, Creds,
};
use super::codex::{choose, last_windows, provider};
use super::codex_live::parse as parse_live;
use super::*;

/// 2026-12-12T12:00:00Z.
const NOW: u64 = 1_797_076_800_000;
const MIN: u64 = 60_000;

fn w(used: f64, minutes: u64, resets_at: Option<u64>) -> Option<Window> {
    Some(Window {
        used_percent: used,
        window_minutes: minutes,
        resets_at,
    })
}

#[test]
fn a_usage_answer_with_iso_resets_reads_as_the_session_the_week_and_fables_scoped_week() {
    let got = parse_usage(include_str!("fixtures/usage_iso.json")).unwrap();
    assert_eq!(
        got,
        Windows {
            session: w(34.0, 300, Some(1_797_088_320_123)),
            weekly: w(12.0, 10_080, Some(1_797_429_600_000)),
            fable_weekly: w(41.5, 10_080, Some(1_797_240_600_000)),
            monthly: None,
            // extra_usage with no cap is no overage at all.
            extra: None,
        }
    );
}

#[test]
fn resets_given_as_epoch_seconds_or_milliseconds_numbers_or_strings_read_the_same() {
    let got = parse_usage(include_str!("fixtures/usage_epoch.json")).unwrap();
    // used_percentage stands in for utilization, and over 100 is 100.
    assert_eq!(got.session, w(80.0, 300, Some(1_797_088_320_000)));
    assert_eq!(got.weekly, w(100.0, 10_080, Some(1_797_429_600_000)));
    assert_eq!(got.fable_weekly, w(7.0, 10_080, Some(1_797_240_600_000)));
}

#[test]
fn a_missing_window_or_one_without_a_percent_is_none_and_spend_beside_a_week_is_only_overage() {
    let got = parse_usage(include_str!("fixtures/usage_missing.json")).unwrap();
    assert_eq!(got.session, None);
    assert_eq!(got.weekly, w(5.0, 10_080, None));
    assert_eq!(got.fable_weekly, None);
    assert_eq!(got.monthly, None);
    assert_eq!(
        got.extra,
        Some(Extra {
            enabled: true,
            spent: Some(12.0),
            limit: Some(50.0),
            currency: "USD".into()
        })
    );
    assert_eq!(parse_usage("{}").unwrap(), Windows::default());
}

#[test]
fn a_plan_with_only_a_spend_cap_shows_it_as_the_monthly_window() {
    let got = parse_usage(include_str!("fixtures/usage_spend_only.json")).unwrap();
    assert_eq!(got.monthly, w(24.69, 43_200, None));
    assert_eq!(got.extra.unwrap().currency, "EUR");
    // The older extra_usage, in minor units.
    let legacy = parse_usage(include_str!("fixtures/usage_legacy_extra.json")).unwrap();
    assert_eq!(legacy.monthly, w(25.0, 43_200, None));
    assert_eq!(
        legacy.extra,
        Some(Extra {
            enabled: true,
            spent: Some(25.0),
            limit: Some(100.0),
            currency: "USD".into()
        })
    );
}

#[test]
fn a_refusal_a_rate_limit_a_server_error_and_junk_each_say_why() {
    let refused = "Claude's sign-in has expired. Run claude once on this machine to renew it.";
    assert_eq!(
        classify(401, "", None),
        Err(Failure::Refused(refused.into()))
    );
    assert_eq!(
        classify(403, "{}", None),
        Err(Failure::Refused(refused.into()))
    );
    assert_eq!(
        classify(429, "", Some(120_000)),
        Err(Failure::RateLimited(Some(120_000)))
    );
    assert_eq!(
        classify(500, r#"{"error":{"message":"Overloaded"}}"#, None),
        Err(Failure::Other(
            "Claude's usage check answered 500: Overloaded".into()
        ))
    );
    assert_eq!(
        classify(502, "<html>", None),
        Err(Failure::Other("Claude's usage check answered 502".into()))
    );
    let junk = Err(Failure::Other(
        "Claude's usage answer didn't read as usage.".into(),
    ));
    assert_eq!(classify(200, "not json", None), junk);
    assert_eq!(classify(200, "[1,2]", None), junk);
}

#[test]
fn curls_output_splits_into_the_body_the_status_and_retry_after() {
    assert_eq!(
        split_output("{\"a\":1}\n200 ", NOW),
        Some((200, "{\"a\":1}", None))
    );
    assert_eq!(split_output("\n429 90", NOW), Some((429, "", Some(90_000))));
    // An HTTP date counts from now.
    assert_eq!(
        split_output("\n429 Sat, 12 Dec 2026 12:10:00 GMT", NOW),
        Some((429, "", Some(10 * MIN)))
    );
    // A curl too old for %header{} prints it as is: no wait read.
    assert_eq!(
        split_output("x\n429 %header{retry-after}", NOW),
        Some((429, "x", None))
    );
    // Not reached at all.
    assert_eq!(split_output("\n000 ", NOW), None);
    assert_eq!(split_output("", NOW), None);
}

#[test]
fn credentials_give_the_token_and_the_plan_with_max_refined_by_its_tier() {
    let raw = r#"{"claudeAiOauth":{"accessToken":"sk-ant-oat01-x","refreshToken":"r","expiresAt":1,"subscriptionType":"max","rateLimitTier":"default_claude_max_20x"}}"#;
    assert_eq!(
        parse_creds(raw),
        Some(Creds {
            token: "sk-ant-oat01-x".into(),
            plan: Some("max_20x".into())
        })
    );
    assert_eq!(
        plan_name(Some("pro"), Some("default_claude_max_5x")),
        Some("pro".into())
    );
    assert_eq!(plan_name(Some("max"), Some("weird")), Some("max".into()));
    assert_eq!(plan_name(Some(" "), Some("default_claude_max_5x")), None);
    assert_eq!(plan_name(None, None), None);
    assert_eq!(parse_creds(r#"{"claudeAiOauth":{"accessToken":""}}"#), None);
    assert_eq!(parse_creds(r#"{"other":1}"#), None);
    assert_eq!(parse_creds("not json"), None);
}

#[test]
fn the_token_goes_only_in_curls_header_and_the_call_names_observatory() {
    let config = curl_config("https://api.anthropic.com/api/oauth/usage", "sk-secret");
    let with_token: Vec<&str> = config.lines().filter(|l| l.contains("sk-secret")).collect();
    assert_eq!(with_token, ["header = \"Authorization: Bearer sk-secret\""]);
    assert!(config.contains("proto = \"=https\"\n"));
    assert!(config.contains(&format!(
        "user-agent = \"observatory/{}\"\n",
        env!("CARGO_PKG_VERSION")
    )));
    assert_eq!(
        user_agent(),
        format!("observatory/{}", env!("CARGO_PKG_VERSION"))
    );
    assert!(config.contains("header = \"anthropic-beta: oauth-2025-04-20\"\n"));
}

#[test]
fn the_fixture_address_may_only_be_loopback() {
    let real = "https://api.anthropic.com/api/oauth/usage";
    assert_eq!(usage_url(None), real);
    assert_eq!(
        usage_url(Some("http://127.0.0.1:7499/usage")),
        "http://127.0.0.1:7499/usage"
    );
    assert_eq!(
        usage_url(Some("http://localhost:7499/u")),
        "http://localhost:7499/u"
    );
    for elsewhere in [
        "https://evil.example/usage",
        "http://127.0.0.1.evil.example/x",
        "http://localhost.evil:1/x",
        "file:///etc/passwd",
    ] {
        assert_eq!(usage_url(Some(elsewhere)), real, "{elsewhere}");
    }
}

#[test]
fn a_read_within_five_minutes_of_the_last_answers_from_the_cache() {
    let mut g = Gate::default();
    let token = fingerprint("a");
    assert!(g.due(NOW, token));
    g.succeeded(NOW);
    assert!(!g.due(NOW + 4 * MIN, token));
    assert!(g.due(NOW + 5 * MIN, token));
}

#[test]
fn a_window_whose_reset_has_passed_reads_as_started_again_and_is_due_a_fresh_read() {
    let read = Windows {
        session: w(100.0, 300, Some(NOW + 10 * MIN)),
        weekly: w(46.0, 10_080, Some(NOW + 3_000 * MIN)),
        ..Windows::default()
    };
    // Before the reset: as read, and nothing new to fetch.
    assert_eq!(read.clone().rolled(NOW + 9 * MIN), read);
    assert!(!read.reset_since(NOW, NOW + 9 * MIN));
    // After it: the session is at 0 with no countdown, the week untouched.
    let after = read.clone().rolled(NOW + 10 * MIN);
    assert_eq!(after.session, w(0.0, 300, None));
    assert_eq!(after.weekly, read.weekly);
    assert!(read.reset_since(NOW, NOW + 10 * MIN));
    // A read made after that reset isn't stale because of it.
    assert!(!read.reset_since(NOW + 11 * MIN, NOW + 12 * MIN));
    assert!(!Windows::default().reset_since(NOW, NOW + MIN));
}

#[test]
fn failures_back_off_from_30_seconds_doubling_to_15_minutes_and_a_success_resets_it() {
    let mut g = Gate::default();
    let token = fingerprint("a");
    let mut at = NOW;
    let mut waits = Vec::new();
    for _ in 0..7 {
        g.failed(at, &Failure::Other("down".into()), token);
        let wait = (at..at + 20 * MIN)
            .step_by(1000)
            .find(|t| g.due(*t, token))
            .unwrap()
            - at;
        waits.push(wait / 1000);
        at += wait;
    }
    assert_eq!(waits, [30, 60, 120, 240, 480, 900, 900]);
    g.succeeded(at);
    g.failed(at, &Failure::Other("down".into()), token);
    assert!(g.due(at + 30_000, token));
}

#[test]
fn a_429_waits_its_retry_after_and_a_day_at_most() {
    let token = fingerprint("a");
    let mut g = Gate::default();
    g.failed(NOW, &Failure::RateLimited(Some(10 * MIN)), token);
    assert!(!g.due(NOW + 10 * MIN - 1, token));
    assert!(g.due(NOW + 10 * MIN, token));
    // A tiny one still waits the first backoff; none, the backoff.
    let mut g = Gate::default();
    g.failed(NOW, &Failure::RateLimited(Some(1_000)), token);
    assert!(!g.due(NOW + 29_000, token));
    let mut g = Gate::default();
    g.failed(NOW, &Failure::RateLimited(Some(30 * 24 * 60 * MIN)), token);
    assert!(g.due(NOW + 24 * 60 * MIN, token));
}

#[test]
fn a_refused_token_waits_15_minutes_unless_the_token_changes() {
    let (old, new) = (fingerprint("old"), fingerprint("new"));
    let mut g = Gate::default();
    g.failed(NOW, &Failure::Refused("expired".into()), old);
    assert!(!g.due(NOW + 14 * MIN, old));
    assert!(g.due(NOW + 15 * MIN, old));
    assert!(g.due(NOW + MIN, new));
}

#[test]
fn a_failed_read_keeps_the_last_windows_and_when_they_were_read() {
    let ok = settle(
        None,
        parse_usage(include_str!("fixtures/usage_iso.json")),
        Some("pro".into()),
        NOW,
    );
    assert_eq!((ok.status, ok.updated_at), (Status::Ok, NOW));
    let failed = settle(
        Some(&ok),
        Err(Failure::RateLimited(None)),
        None,
        NOW + 10 * MIN,
    );
    assert_eq!(failed.status, Status::Error);
    assert_eq!(failed.windows, ok.windows);
    assert_eq!(failed.updated_at, NOW);
    assert_eq!(failed.plan.as_deref(), Some("pro"));
    assert_eq!(
        failed.error.as_deref(),
        Some("Claude's usage check is rate limited right now.")
    );
    let never = settle(None, Err(Failure::Other("x".into())), None, NOW);
    assert_eq!((never.windows, never.updated_at), (Windows::default(), 0));
}

#[test]
fn codex_logs_give_their_last_windows_as_the_session_and_the_week() {
    let (windows, plan) = last_windows(include_str!("fixtures/codex_session.jsonl")).unwrap();
    let p = provider(&windows, plan, NOW);
    assert_eq!(p.status, Status::Ok);
    assert_eq!(p.plan.as_deref(), Some("plus"));
    // resets_in_seconds counts from the event: 11:30 + 1h.
    assert_eq!(p.windows.session, w(22.0, 300, Some(1_797_090_000_000)));
    assert_eq!(p.windows.weekly, w(61.0, 10_080, Some(1_797_078_600_000)));
    assert_eq!(p.updated_at, 1_797_075_000_000);
    // Once a window's reset has passed, it has started again.
    let later = provider(&windows, None, 1_797_080_000_000);
    assert_eq!(later.windows.weekly, w(0.0, 10_080, None));
    assert_eq!(later.windows.session, w(22.0, 300, Some(1_797_090_000_000)));
    assert_eq!(last_windows("{\"type\":\"session_meta\"}\n"), None);
}

#[test]
fn codex_is_read_from_its_newest_session_log_or_said_to_be_unavailable() {
    let home = std::env::temp_dir().join(format!("obs-limits-{}", std::process::id()));
    let day = home.join("sessions/2026/12/12");
    std::fs::create_dir_all(&day).unwrap();
    let none = super::codex::read(&home, NOW);
    assert_eq!(none.status, Status::Unavailable);
    std::fs::write(
        day.join("rollout-a.jsonl"),
        include_str!("fixtures/codex_session.jsonl"),
    )
    .unwrap();
    let got = super::codex::read(&home, NOW);
    std::fs::remove_dir_all(&home).unwrap();
    assert_eq!(got.windows.weekly, w(61.0, 10_080, Some(1_797_078_600_000)));
}

#[test]
fn codex_asked_live_gives_the_accounts_windows_and_plan() {
    let reply: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/codex_rate_limits_read.json")).unwrap();
    let live = parse_live(&reply, NOW / 1000).unwrap();
    let p = choose(Some(&live), None, None, NOW);
    assert_eq!(p.status, Status::Ok);
    assert_eq!(p.plan.as_deref(), Some("team"));
    assert_eq!(p.windows.session, w(34.0, 300, Some(1_797_090_000_000)));
    assert_eq!(p.windows.weekly, w(61.0, 10_080, Some(1_797_078_600_000)));
    assert_eq!(p.updated_at, NOW);
    // An API key login has no plan windows.
    assert_eq!(
        parse_live(&serde_json::json!({"rateLimits": null}), 0),
        None
    );
}

#[test]
fn codex_shows_the_newer_of_the_live_reading_and_the_logs() {
    let reply: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/codex_rate_limits_read.json")).unwrap();
    let logs = || last_windows(include_str!("fixtures/codex_session.jsonl"));
    // Asked after the log's turn (11:30): the live numbers.
    let live = parse_live(&reply, NOW / 1000).unwrap();
    assert_eq!(
        choose(Some(&live), logs(), None, NOW).windows.session,
        w(34.0, 300, Some(1_797_090_000_000))
    );
    // A turn here since the last ask: the log's.
    let old = parse_live(&reply, NOW / 1000 - 3_600).unwrap();
    assert_eq!(
        choose(Some(&old), logs(), None, NOW).windows.session,
        w(22.0, 300, Some(1_797_090_000_000))
    );
    // Neither: unavailable, saying why the ask failed.
    let none = choose(None, None, Some("Couldn't start Codex"), NOW);
    assert_eq!(
        (none.status, none.error.as_deref()),
        (Status::Unavailable, Some("Couldn't start Codex"))
    );
}

#[test]
fn the_report_is_camel_case_with_the_windows_beside_the_provider() {
    let p = settle(
        None,
        parse_usage(include_str!("fixtures/usage_epoch.json")),
        None,
        NOW,
    );
    let v = serde_json::to_value(&p).unwrap();
    assert_eq!(v["provider"], "claude");
    assert_eq!(v["status"], "ok");
    assert_eq!(v["session"]["usedPercent"], 80.0);
    assert_eq!(v["session"]["resetsAt"], 1_797_088_320_000u64);
    assert_eq!(v["fableWeekly"]["windowMinutes"], 10_080);
    assert_eq!(v["updatedAt"], NOW);
}

/// Asks the real Codex on this machine: `cargo test -- --ignored codex_answers`.
#[test]
#[ignore]
fn codex_answers_live_on_this_machine() {
    let reply = super::codex_live::ask(crate::router::login_path()).unwrap();
    assert!(parse_live(&reply, NOW / 1000).is_some(), "{reply}");
}
