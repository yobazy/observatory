use super::context::{context_of, Scan, ThreadContext};
use super::lease::{holder, Lease, Role};
use super::plan::{self, Thread};
use super::rules::{
    compaction_due, compaction_verdict, parse_reset, IdleFacts, Screen, Verdict, MINUTE,
};
use super::screen::{limit_line, prompt_state};
use super::store::{self, Store};
use std::io::Write;
use std::path::PathBuf;

const CLAUDE: &str = include_str!("fixtures/claude.jsonl");
const CODEX: &str = include_str!("fixtures/codex.jsonl");
/// 2026-12-13T10:00:00Z and 10:00:10Z, ms.
const TEN: i64 = 1_797_156_000_000;
const TEN_10S: i64 = 1_797_156_010_000;

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-health-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn scan_of(text: &str, codex: bool) -> Scan {
    let mut s = Scan::new(PathBuf::new(), codex);
    for l in text.lines() {
        s.line(l);
    }
    s
}

fn line(v: serde_json::Value) -> String {
    v.to_string()
}

// ---- the context, from the logs ----

#[test]
fn a_claude_threads_context_is_its_newest_main_requests_input_and_cache() {
    let s = scan_of(CLAUDE, false);
    let u = s.usage.clone().unwrap();
    // 2 + 230,000 read + 4,000 written; the subagent's 900k isn't the thread's.
    assert_eq!(u.tokens, 234_002);
    assert_eq!(u.at, TEN_10S);
    assert!(u.cache_1h);
    assert_eq!(s.first_tokens, Some(15_003));
    // The tool result and the meta line aren't prompts.
    assert_eq!(s.last_prompt_at, TEN);
    assert_eq!(
        context_of(&s, None),
        Some(ThreadContext {
            used: 234_002,
            // Past 200k, it can only be a 1M window.
            window: 1_000_000,
            model: Some("claude-opus-5-5".into()),
            at: TEN_10S,
            estimated: false,
        })
    );
}

#[test]
fn a_claude_thread_under_200k_reads_against_200k_unless_its_model_says_1m() {
    let mut s = scan_of(
        CLAUDE
            .lines()
            .take(2)
            .collect::<Vec<_>>()
            .join("\n")
            .as_str(),
        false,
    );
    assert_eq!(context_of(&s, None).unwrap().window, 200_000);
    assert_eq!(context_of(&s, Some("opus[1m]")).unwrap().window, 1_000_000);
    s.usage = None;
    assert_eq!(context_of(&s, None), None);
}

#[test]
fn a_codex_threads_context_is_its_last_token_count_against_its_window() {
    let s = scan_of(CODEX, true);
    assert_eq!(
        context_of(&s, None),
        Some(ThreadContext {
            used: 180_000,
            window: 272_000,
            model: Some("gpt-5-codex".into()),
            // The rate-limit-only event after it doesn't move it.
            at: 1_797_152_430_000,
            estimated: false,
        })
    );
}

#[test]
fn a_log_is_read_as_it_grows_a_whole_line_at_a_time() {
    let dir = temp("grow");
    let path = dir.join("s.jsonl");
    let mut lines = CLAUDE.lines();
    std::fs::write(&path, format!("{}\n", lines.next().unwrap())).unwrap();
    let mut s = Scan::new(path.clone(), false);
    assert!(s.catch_up());
    assert!(!s.catch_up(), "nothing new, nothing read");
    let next = lines.next().unwrap();
    let (a, b) = next.split_at(40);
    let mut f = std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap();
    f.write_all(a.as_bytes()).unwrap();
    s.catch_up();
    assert_eq!(s.usage, None, "half a line waits");
    f.write_all(format!("{b}\n").as_bytes()).unwrap();
    s.catch_up();
    assert_eq!(s.usage.as_ref().map(|u| u.tokens), Some(15_003));
    // Written afresh, shorter: read from the top.
    std::fs::write(&path, format!("{}\n", CLAUDE.lines().next().unwrap())).unwrap();
    s.catch_up();
    assert_eq!(s.usage, None);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn after_a_compaction_the_context_is_a_guess_until_the_next_request() {
    let mut s = scan_of(CLAUDE, false);
    s.line(&line(serde_json::json!({"type":"system","subtype":"compact_boundary","timestamp":"2026-12-13T11:00:00Z","compactMetadata":{"trigger":"manual","preTokens":234002}})));
    s.line(&line(serde_json::json!({"type":"user","isCompactSummary":true,"timestamp":"2026-12-13T11:00:01Z","message":{"content":"x".repeat(40_000)}})));
    let c = context_of(&s, None).unwrap();
    // The first request's 15,003 and the recap's 40,000 characters / 4.
    assert_eq!((c.used, c.estimated), (25_003, true));
    s.line(&line(serde_json::json!({"type":"assistant","timestamp":"2026-12-13T11:05:00Z","message":{"model":"claude-opus-5-5","usage":{"input_tokens":3,"cache_read_input_tokens":0,"cache_creation_input_tokens":30_000}}})));
    let c = context_of(&s, None).unwrap();
    assert_eq!((c.used, c.estimated), (30_003, false));
}

#[test]
fn a_usage_limit_is_the_threads_last_word_until_anything_comes_after() {
    let mut s = scan_of(CLAUDE, false);
    s.line(&line(serde_json::json!({"type":"assistant","isApiErrorMessage":true,"error":"rate_limit","timestamp":"2026-12-13T12:00:00Z","message":{"model":"<synthetic>","content":[{"type":"text","text":"You've hit your limit · resets 3pm (America/New_York)"}]}})));
    let stop = s.stop.clone().unwrap();
    assert_eq!(
        stop.text,
        "You've hit your limit · resets 3pm (America/New_York)"
    );
    assert_eq!(stop.at, TEN + 2 * 60 * MINUTE);
    // An auth error isn't a limit.
    let mut other = scan_of(CLAUDE, false);
    other.line(&line(serde_json::json!({"type":"assistant","isApiErrorMessage":true,"error":"authentication_failed","timestamp":"2026-12-13T12:00:00Z","message":{"model":"<synthetic>","content":[{"type":"text","text":"Failed to authenticate. API Error: 401"}]}})));
    assert_eq!(other.stop, None);
    s.line(&line(serde_json::json!({"type":"user","timestamp":"2026-12-13T12:01:00Z","message":{"content":"go on"}})));
    assert_eq!(s.stop, None);
}

// ---- idle compaction ----

fn idle(now_screen: Option<Screen>) -> IdleFacts {
    IdleFacts {
        enabled: true,
        opted_out: false,
        auto_compact_on: true,
        archived: false,
        alive: true,
        status: "finished".into(),
        status_changed_at: TEN_10S,
        last_prompt_at: TEN,
        last_logged_at: TEN_10S,
        sent: false,
        screen: now_screen,
    }
}

#[test]
fn compaction_falls_due_at_90_percent_of_a_one_hour_cache_from_200k() {
    let mut u = scan_of(CLAUDE, false).usage.unwrap();
    let due = compaction_due(&u).unwrap();
    assert_eq!(due.due_at, TEN_10S + 54 * MINUTE);
    assert_eq!(due.expires_at, TEN_10S + 60 * MINUTE);
    u.cache_1h = false;
    assert_eq!(
        compaction_due(&u),
        None,
        "a five-minute cache isn't worth it"
    );
    u.cache_1h = true;
    u.tokens = 199_999;
    assert_eq!(compaction_due(&u), None);
}

#[test]
fn an_idle_thread_is_compacted_only_at_its_prompt_while_its_cache_lasts() {
    let due = compaction_due(&scan_of(CLAUDE, false).usage.unwrap());
    let at = |m: i64| TEN_10S + m * MINUTE;
    assert_eq!(compaction_verdict(due, &idle(None), at(53)), Verdict::Wait);
    assert_eq!(compaction_verdict(due, &idle(None), at(54)), Verdict::Look);
    assert_eq!(
        compaction_verdict(due, &idle(Some(Screen::Idle)), at(54)),
        Verdict::Send
    );
    assert_eq!(
        compaction_verdict(due, &idle(Some(Screen::Draft)), at(54)),
        Verdict::Skip("something typed in its input")
    );
    assert_eq!(
        compaction_verdict(due, &idle(Some(Screen::Unknown)), at(54)),
        Verdict::Wait
    );
    // Under two minutes of cache left: too late to start.
    assert_eq!(
        compaction_verdict(due, &idle(Some(Screen::Idle)), at(58) + 1),
        Verdict::Skip("too late: the cache is about to go")
    );
}

#[test]
fn a_thread_working_waiting_typed_to_or_asleep_isnt_compacted() {
    let due = compaction_due(&scan_of(CLAUDE, false).usage.unwrap());
    let now = TEN_10S + 55 * MINUTE;
    let with = |f: &dyn Fn(&mut IdleFacts)| {
        let mut facts = idle(Some(Screen::Idle));
        f(&mut facts);
        compaction_verdict(due, &facts, now)
    };
    assert_eq!(with(&|f| f.status = "running".into()), Verdict::Wait);
    assert_eq!(
        with(&|f| f.status = "needs_feedback".into()),
        Verdict::Skip("waiting on you")
    );
    // Something typed four minutes ago: the apps' outboxes may still hold more.
    assert_eq!(
        with(&|f| f.last_prompt_at = now - 4 * MINUTE),
        Verdict::Wait
    );
    assert_eq!(
        with(&|f| f.status_changed_at = now - 4 * MINUTE),
        Verdict::Wait
    );
    assert_eq!(
        with(&|f| f.last_prompt_at = now - 5 * MINUTE),
        Verdict::Send
    );
    assert_eq!(with(&|f| f.alive = false), Verdict::Skip("asleep"));
    assert_eq!(with(&|f| f.enabled = false), Verdict::Skip("off"));
    assert_eq!(with(&|f| f.opted_out = true), Verdict::Skip("off"));
    assert_eq!(
        with(&|f| f.auto_compact_on = false),
        Verdict::Skip("Claude Code's auto-compact is off")
    );
    assert_eq!(with(&|f| f.sent = true), Verdict::Skip("already compacted"));
}

fn thread(id: &str, kind: &str) -> Thread {
    Thread {
        id: id.into(),
        name: "Fix login".into(),
        kind: kind.into(),
        session: Some("s1".into()),
        alive: true,
        status: "finished".into(),
        status_changed_at: TEN_10S,
        last_prompt_at: TEN,
        ..Thread::default()
    }
}

#[test]
fn a_compaction_is_sent_once_per_cache_and_recorded_from_the_log() {
    let mut store = Store::default();
    let t = thread("a1", "claude");
    let mut s = scan_of(CLAUDE, false);
    let now = TEN_10S + 54 * MINUTE;
    assert_eq!(
        plan::compaction(&store, &t, &s, true, Some(Screen::Idle), now),
        Verdict::Send
    );
    plan::compacted(&mut store, "a1", &s, now);
    assert_eq!(
        plan::compaction(&store, &t, &s, true, Some(Screen::Idle), now + MINUTE),
        Verdict::Skip("already compacted")
    );
    assert_eq!(
        plan::compaction(
            &store,
            &thread("x", "codex"),
            &s,
            true,
            Some(Screen::Idle),
            now
        ),
        Verdict::Skip("Claude threads only")
    );
    // Per thread, off.
    let mut off = Store::default();
    off.threads.insert(
        "a1".into(),
        store::ThreadOpts {
            no_compact: true,
            no_continue: false,
        },
    );
    assert_eq!(
        plan::compaction(&off, &t, &s, true, Some(Screen::Idle), now),
        Verdict::Skip("off")
    );
    // Claude Code logs it: recorded, the guess firmed up after the next request.
    plan::settle(&mut store, "a1", &s, now + MINUTE);
    assert!(store.pending.contains_key("a1"), "not logged yet");
    s.line(&line(serde_json::json!({"type":"system","subtype":"compact_boundary","timestamp":"2026-12-13T10:54:30Z","compactMetadata":{"trigger":"manual","preTokens":234002}})));
    s.line(&line(serde_json::json!({"type":"user","isCompactSummary":true,"timestamp":"2026-12-13T10:54:31Z","message":{"content":"y".repeat(8_000)}})));
    plan::settle(&mut store, "a1", &s, now + MINUTE);
    let c = &store.compactions["a1"];
    assert_eq!(
        (c[0].before, c[0].after, c[0].estimated),
        (234_002, 17_003, true)
    );
    assert_eq!(c[0].sent_at, now);
    assert!(store.pending.is_empty());
    assert_eq!(
        plan::compaction(&store, &t, &s, true, Some(Screen::Idle), now),
        Verdict::Skip("compacted since")
    );
    s.line(&line(serde_json::json!({"type":"assistant","timestamp":"2026-12-13T12:00:00Z","message":{"usage":{"input_tokens":21000,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}})));
    plan::settle(&mut store, "a1", &s, now + 70 * MINUTE);
    assert_eq!(
        (
            store.compactions["a1"][0].after,
            store.compactions["a1"][0].estimated
        ),
        (21_000, false)
    );
}

#[test]
fn a_compact_claude_code_never_logs_is_let_go_after_ten_minutes() {
    let mut store = Store::default();
    let s = scan_of(CLAUDE, false);
    plan::compacted(&mut store, "a1", &s, TEN_10S + 54 * MINUTE);
    plan::settle(&mut store, "a1", &s, TEN_10S + 64 * MINUTE);
    assert!(store.pending.contains_key("a1"));
    plan::settle(&mut store, "a1", &s, TEN_10S + 64 * MINUTE + 1);
    assert!(store.pending.is_empty());
    assert!(!store.compactions.contains_key("a1"));
}

// ---- auto-continue ----

/// New York is five hours behind in December; no zone reads as UTC here.
fn ny(zone: Option<&str>, _at: i64) -> Option<i64> {
    match zone {
        Some("America/New_York") => Some(-5 * 60 * MINUTE),
        Some(_) => None,
        None => Some(0),
    }
}

#[test]
fn a_limit_line_says_when_it_resets() {
    let at8pm = 1_797_192_000_000; // 2026-12-13T20:00Z, 3pm in New York
    let seen = TEN_10S;
    assert_eq!(
        parse_reset(
            "You've hit your limit · resets 3pm (America/New_York)",
            seen,
            &ny
        ),
        Some(at8pm)
    );
    assert_eq!(
        parse_reset(
            "Claude usage limit reached. Your limit will reset at 3pm (America/New_York).",
            seen,
            &ny
        ),
        Some(at8pm)
    );
    assert_eq!(
        parse_reset("Claude AI usage limit reached|1797192000", seen, &ny),
        Some(at8pm)
    );
    assert_eq!(
        parse_reset(
            "■ You've hit your usage limit. Upgrade to Pro, or try again in 2 hours 5 minutes.",
            seen,
            &ny
        ),
        Some(seen + 125 * MINUTE)
    );
    assert_eq!(
        parse_reset("try again in 4d 21h", seen, &ny),
        Some(seen + (4 * 24 + 21) * 60 * MINUTE)
    );
    // A time already past today is tomorrow's.
    let four_pm = 1_797_177_600_000; // 16:00Z
    assert_eq!(
        parse_reset("try again at 3:05 PM", four_pm, &ny),
        Some(1_797_260_700_000)
    );
    // A date.
    let sep29 = 1_790_683_200_000; // 2026-09-29T12:00Z
    assert_eq!(
        parse_reset("5-hour limit reached ∙ resets Sep 30, 9am", sep29, &ny),
        Some(1_790_758_800_000)
    );
    assert_eq!(
        parse_reset("the build failed: rate limit on the registry", seen, &ny),
        None
    );
}

#[test]
fn a_stopped_thread_is_continued_once_a_minute_after_its_reset() {
    let t = thread("a1", "claude");
    let stop = super::context::Stop {
        at: TEN_10S,
        text: "Claude AI usage limit reached|1797192000".into(),
    };
    let mut store = Store::default();
    let reset = 1_797_192_000_000;
    let (rec, send) = plan::continuation(&store, &t, Some(&stop), TEN, reset, &ny);
    let rec = rec.unwrap();
    assert_eq!(
        (rec.state.as_str(), rec.at, rec.reset_at, send),
        ("scheduled", reset + MINUTE, reset, false)
    );
    let (rec, send) = plan::continuation(&store, &t, Some(&stop), TEN, reset + MINUTE, &ny);
    let rec = rec.unwrap();
    assert_eq!(
        (rec.state.as_str(), rec.sent_at, send),
        ("sent", Some(reset + MINUTE), true)
    );
    store.continues.insert("a1".into(), rec);
    let (rec, send) = plan::continuation(&store, &t, Some(&stop), TEN, reset + 5 * MINUTE, &ny);
    assert_eq!((rec.unwrap().state.as_str(), send), ("sent", false), "once");
    // It moved on: the record goes.
    assert_eq!(
        plan::continuation(&store, &t, None, TEN, reset + 6 * MINUTE, &ny),
        (None, false)
    );
}

#[test]
fn a_continue_is_skipped_when_you_wrote_since_or_turned_it_off() {
    let t = thread("a1", "claude");
    let stop = super::context::Stop {
        at: TEN_10S,
        text: "resets 3pm (America/New_York)".into(),
    };
    let late = 1_797_192_000_000 + 2 * MINUTE;
    let store = Store::default();
    // You wrote to it after it stopped (the log or nebula's prompt list).
    assert_eq!(
        plan::continuation(&store, &t, Some(&stop), TEN_10S + 1, late, &ny),
        (None, false)
    );
    let mut typed = t.clone();
    typed.last_prompt_at = TEN_10S + 1;
    assert_eq!(
        plan::continuation(&store, &typed, Some(&stop), TEN, late, &ny),
        (None, false)
    );
    // Off for this thread: shown as off, not sent; back on, scheduled again.
    let mut off = Store::default();
    off.threads.insert(
        "a1".into(),
        store::ThreadOpts {
            no_compact: false,
            no_continue: true,
        },
    );
    let (rec, send) = plan::continuation(&off, &t, Some(&stop), TEN, late, &ny);
    let mut rec = rec.unwrap();
    assert_eq!(
        (rec.state.as_str(), rec.why.as_deref(), send),
        ("skipped", Some("off for this thread"), false)
    );
    plan::switch(&mut rec, true, "off for this thread");
    assert_eq!(rec.state, "scheduled");
    // Off for the machine.
    let all_off = Store {
        auto_continue: false,
        ..Store::default()
    };
    let (rec, send) = plan::continuation(&all_off, &t, Some(&stop), TEN, late, &ny);
    assert_eq!((rec.unwrap().why.as_deref(), send), (Some("off"), false));
    // No reset in the line: nothing to schedule.
    let vague = super::context::Stop {
        at: TEN_10S,
        text: "usage limit reached".into(),
    };
    assert_eq!(
        plan::continuation(&store, &t, Some(&vague), TEN, late, &ny),
        (None, false)
    );
}

#[test]
fn a_sleeping_codex_thread_is_still_continued_after_the_serve_restarts() {
    let mut t = thread("c1", "codex");
    t.alive = false;
    let stop = super::context::Stop {
        at: TEN_10S,
        text: "You've hit your usage limit. Upgrade to Pro, or try again in 2 hours.".into(),
    };
    let mut store = Store::default();
    let (rec, _) = plan::continuation(&store, &t, Some(&stop), TEN, TEN_10S, &ny);
    let rec = rec.unwrap();
    assert_eq!(rec.state, "scheduled");
    store.continues.insert("c1".into(), rec.clone());
    // A new process: nothing seen on its screen, the thread asleep.
    let back = plan::asleep_codex_stop(None, store.continues.get("c1"));
    assert_eq!(back.as_ref(), Some(&stop));
    let (rec, send) = plan::continuation(&store, &t, back.as_ref(), TEN, rec.at, &ny);
    assert_eq!((rec.unwrap().state.as_str(), send), ("sent", true));
    // What this process saw comes first.
    let seen = super::context::Stop {
        at: TEN,
        text: "try again in 1 hour".into(),
    };
    assert_eq!(
        plan::asleep_codex_stop(Some(&seen), store.continues.get("c1")),
        Some(seen)
    );
}

// ---- the terminal ----

#[test]
fn the_input_box_reads_empty_behind_its_faint_placeholder_and_full_with_a_draft() {
    let working = "\x1b[2K\x1b[1A\x1b[2K✻ Thinking… (esc to interrupt)\r\n╭──────╮\r\n│ > \x1b[2mTry \"fix lint\"\x1b[22m │\r\n╰──────╯";
    let idle = format!("{working}\x1b[4A\x1b[J╭──────╮\r\n│ > \x1b[2mTry \"fix lint\"\x1b[22m   │\r\n╰──────╯\r\n  \x1b[2m? for shortcuts\x1b[0m");
    assert_eq!(prompt_state(idle.as_bytes()), Screen::Idle);
    let draft = format!("{idle}\x1b[3A\x1b[2K│ > half a thou│");
    assert_eq!(prompt_state(draft.as_bytes()), Screen::Draft);
    assert_eq!(prompt_state(b"$ ls\r\nREADME.md\r\n"), Screen::Unknown);
}

#[test]
fn codexs_limit_line_is_read_off_its_screen_unless_its_still_working() {
    let stopped = "\x1b[1m■ You've hit your usage limit. Upgrade to Pro, or try again in 2 hours.\x1b[0m\r\n\r\n› \x1b[2mAsk Codex\x1b[0m\r\n";
    assert_eq!(
        limit_line(stopped.as_bytes()).as_deref(),
        Some("You've hit your usage limit. Upgrade to Pro, or try again in 2 hours.")
    );
    let retrying = format!("{stopped}• Working (12s • esc to interrupt)\r\n");
    assert_eq!(limit_line(retrying.as_bytes()), None);
}

// ---- one process acts ----

#[test]
fn only_one_process_holds_the_lease_and_it_passes_on_when_that_one_goes() {
    let dir = temp("lease");
    let mut a = Lease::new(&dir, "k1", Role::App);
    let mut b = Lease::new(&dir, "k1", Role::App);
    assert!(a.tick(TEN));
    assert!(!b.tick(TEN), "held by the other");
    assert_eq!(holder(&dir, "k1"), Some(Role::App));
    // Another daemon's lease is its own.
    assert!(Lease::new(&dir, "k2", Role::App).tick(TEN));
    drop(a);
    assert!(b.tick(TEN));
    drop(b);
    assert_eq!(holder(&dir, "k1"), None);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_app_gives_the_lease_up_while_a_serve_runs_for_its_daemon() {
    let dir = temp("serve-first");
    let mut app = Lease::new(&dir, "k", Role::App);
    assert!(app.tick(TEN));
    // A serve (process 1, which runs) says it's there.
    std::fs::write(dir.join("session-health-k.serve"), format!("1 {TEN}")).unwrap();
    assert!(!app.tick(TEN + 1_000));
    let mut serve = Lease::new(&dir, "k", Role::Serve);
    assert!(serve.tick(TEN + 2_000));
    assert_eq!(holder(&dir, "k"), Some(Role::Serve));
    drop(serve);
    // A serve that stopped saying so a minute ago is gone.
    std::fs::write(dir.join("session-health-k.serve"), format!("1 {TEN}")).unwrap();
    assert!(app.tick(TEN + 61_000));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_store_keeps_its_switches_on_by_default_and_a_write_keeps_the_rest() {
    let dir = temp("store");
    let path = store::path(&dir, "k");
    assert_eq!(store::read(&path), Store::default());
    assert!(store::read(&path).idle_compaction && store::read(&path).auto_continue);
    std::fs::write(
        &path,
        r#"{"autoContinue": false, "threads": {"a1": {"noCompact": true}}}"#,
    )
    .unwrap();
    let s = store::change(&path, |s| s.idle_compaction = false).unwrap();
    assert!(!s.auto_continue && !s.idle_compaction);
    assert!(store::read(&path).opts("a1").no_compact);
    std::fs::write(&path, "not json").unwrap();
    assert_eq!(store::read(&path), Store::default());
    let _ = std::fs::remove_dir_all(dir);
}
