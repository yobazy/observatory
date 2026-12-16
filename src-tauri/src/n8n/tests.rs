use super::client::{base_url, enc, plain_key, reply_of, Conn, Fetch, Reply, ARGV};
use super::health::{backoff_ms, judge, shown, wait_ms, Health, Read};
use super::parse::{cut, failure, workflows_page, Execution};
use super::poll::read_all;
use super::store::{self, Entry};
use super::{connect_check, N8n};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;

fn fixture(name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src/n8n/fixtures")
        .join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn ok(body: String) -> Result<Reply, String> {
    Ok(Reply {
        status: 200,
        body,
        retry_after: None,
    })
}

fn status(status: u16, body: &str) -> Result<Reply, String> {
    Ok(Reply {
        status,
        body: body.into(),
        retry_after: None,
    })
}

/// n8n as the fixtures have it, answering the paths the reader asks for
/// (the serve's tests read through it too, S148).
#[derive(Default)]
pub(crate) struct Fake {
    asked: RefCell<Vec<String>>,
    /// Every answer is this one instead, when set.
    all: Option<Result<Reply, String>>,
}

impl Fetch for Fake {
    fn get(&self, path: &str) -> Result<Reply, String> {
        self.asked.borrow_mut().push(path.to_string());
        if let Some(r) = &self.all {
            return r.clone();
        }
        let next = serde_json::from_str::<serde_json::Value>(&fixture("workflows-page1.json"))
            .unwrap()["nextCursor"]
            .as_str()
            .unwrap()
            .to_string();
        if path == "/workflows?limit=100" {
            return ok(fixture("workflows-page1.json"));
        }
        if path == format!("/workflows?limit=100&cursor={}", enc(&next)) {
            return ok(fixture("workflows-page2.json"));
        }
        if let Some(q) = path.strip_prefix("/executions?workflowId=") {
            let (wf, _) = q.split_once("&limit=").unwrap();
            let all: serde_json::Value = serde_json::from_str(&fixture("executions.json")).unwrap();
            let data: Vec<_> = all["data"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|e| e["workflowId"] == wf)
                .cloned()
                .collect();
            return ok(serde_json::json!({ "data": data, "nextCursor": null }).to_string());
        }
        if let Some(id) = path
            .strip_prefix("/executions/")
            .and_then(|p| p.strip_suffix("?includeData=true"))
        {
            return ok(fixture(&format!("execution-{id}.json")));
        }
        status(404, r#"{"message":"not found"}"#)
    }
}

fn run<'a>(e: &'a [Execution], id: &str) -> &'a Execution {
    e.iter().find(|x| x.id == id).unwrap()
}

// ---- Reading the fixtures ----

#[test]
fn the_fixtures_read_as_workflows_with_their_latest_runs_and_failures() {
    let fake = Fake::default();
    let mut details = HashMap::new();
    let wfs = read_all(&fake, &mut details).unwrap();

    // Two pages joined; the archived one left out.
    let names: Vec<(&str, &str, bool, bool)> = wfs
        .iter()
        .map(|w| (w.id.as_str(), w.name.as_str(), w.on, w.has_webhook))
        .collect();
    assert_eq!(
        names,
        vec![
            ("wf1", "Ingest RSS feeds", true, true),
            ("wf2", "Summarise with Ollama", false, false),
            // On from `active` alone: no activeVersionId in an older n8n.
            ("wf3", "Nightly store to Postgres", true, false),
        ]
    );

    let wf1 = &wfs[0].executions;
    assert_eq!(
        wf1.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(),
        ["1010", "1007", "1003", "1002", "1001"]
    );
    let running = run(wf1, "1010");
    assert_eq!(running.status, "running");
    assert_eq!(
        running.started_at.as_deref(),
        Some("2026-12-16T09:20:00.000Z")
    );
    assert_eq!(
        (running.stopped_at.clone(), running.duration_ms),
        (None, None)
    );
    assert_eq!(run(wf1, "1002").duration_ms, Some(4200));

    // The failed node and error from resultData.error.
    let a = run(wf1, "1003");
    assert_eq!(a.failed_node.as_deref(), Some("Fetch feed"));
    assert_eq!(
        a.error.as_deref(),
        Some("The service refused the connection - perhaps it is offline")
    );
    assert_eq!(a.duration_ms, Some(4200));

    // From runData, when only that has it; and the run it retried.
    let b = run(wf1, "1007");
    assert_eq!(b.failed_node.as_deref(), Some("Parse items"));
    assert_eq!(
        b.error.as_deref(),
        Some("Cannot read properties of undefined (reading 'title') [line 4]")
    );
    assert_eq!(b.retry_of.as_deref(), Some("1003"));

    // A crashed run with no data has neither, and the read still works.
    let c = run(&wfs[1].executions, "1006");
    assert_eq!(c.status, "crashed");
    assert_eq!((c.failed_node.clone(), c.error.clone()), (None, None));

    assert!(run(&wfs[1].executions, "1004").failed_node.is_none());
    assert_eq!(wfs[2].executions.len(), 2);
}

#[test]
fn a_failed_runs_detail_is_read_once() {
    let fake = Fake::default();
    let mut details = HashMap::new();
    read_all(&fake, &mut details).unwrap();
    read_all(&fake, &mut details).unwrap();
    let detail_reads: Vec<String> = fake
        .asked
        .borrow()
        .iter()
        .filter(|p| p.contains("includeData"))
        .cloned()
        .collect();
    assert_eq!(
        detail_reads,
        [
            "/executions/1007?includeData=true",
            "/executions/1003?includeData=true",
            "/executions/1006?includeData=true",
        ]
    );
}

#[test]
fn on_follows_activeversionid_over_the_older_active() {
    let body = r#"{"data":[
        {"id":"a","name":"Published","active":false,"activeVersionId":"v1"},
        {"id":"b","name":"Unpublished","active":true,"activeVersionId":null},
        {"id":7,"name":"Old","active":true}
    ],"nextCursor":null}"#;
    let (list, next) = workflows_page(body).unwrap();
    let on: Vec<(&str, bool)> = list.iter().map(|w| (w.id.as_str(), w.on)).collect();
    assert_eq!(on, [("a", true), ("b", false), ("7", true)]);
    assert_eq!(next, None);
}

#[test]
fn an_error_is_cut_to_300_characters_and_odd_details_read_as_nothing() {
    let long = "x".repeat(400);
    let f = failure(
        &serde_json::json!({"data":{"resultData":{"error":{"message": long},"lastNodeExecuted":"Store"}}})
            .to_string(),
    );
    assert_eq!(f.node.as_deref(), Some("Store"));
    let e = f.error.unwrap();
    assert_eq!(e.chars().count(), 300);
    assert!(e.ends_with('…'));
    assert_eq!(cut("short"), "short");
    // The last node run isn't named as failed when nothing failed.
    let quiet = failure(r#"{"data":{"resultData":{"lastNodeExecuted":"Store","runData":{}}}}"#);
    assert_eq!((quiet.node, quiet.error), (None, None));
    assert_eq!(failure("<html>").node, None);
}

// ---- Health ----

#[test]
fn each_answer_reads_as_a_health_and_a_wait() {
    let html = Ok(Reply {
        status: 200,
        body: fixture("error-page.html"),
        retry_after: None,
    });
    let busy = Ok(Reply {
        status: 503,
        body: "Service Unavailable".into(),
        retry_after: Some(120),
    });
    let reads = [
        judge(&status(401, &fixture("unauthorized.json"))),
        judge(&status(403, r#"{"message":"forbidden"}"#)),
        judge(&Err("n8n didn't answer".into())),
        judge(&busy),
        judge(&html),
    ];
    let health: Vec<Health> = reads.iter().map(|r| shown(r, false)).collect();
    assert_eq!(
        health,
        [
            Health::BadKey,
            Health::BadKey,
            Health::Unreachable,
            Health::Unreachable,
            Health::Unreachable
        ]
    );
    assert_eq!(wait_ms(&reads[3], 1, 0.5), 120_000);
    // A Retry-After past 5 minutes waits 5 minutes.
    let long = Ok(Reply {
        status: 503,
        body: String::new(),
        retry_after: Some(3600),
    });
    assert_eq!(wait_ms(&judge(&long), 1, 0.5), 300_000);
    assert_eq!(judge(&ok(fixture("workflows-page2.json"))), Read::Ok);
    // With earlier data on screen, unreachable shows as stale; a refused key doesn't.
    assert_eq!(shown(&reads[2], true), Health::Stale);
    assert_eq!(shown(&reads[0], true), Health::BadKey);
}

#[test]
fn the_backoff_doubles_from_1_s_to_30_s_within_its_jitter() {
    let expected = [1, 2, 4, 8, 16, 30, 30, 30];
    for (i, secs) in expected.iter().enumerate() {
        let attempt = i as u32 + 1;
        let base = secs * 1000;
        assert_eq!(backoff_ms(attempt, 0.5), base, "attempt {attempt}");
        for j in [0.0, 0.25, 0.75, 1.0] {
            let d = backoff_ms(attempt, j);
            assert!(
                d >= base * 8 / 10 && d <= base * 12 / 10,
                "attempt {attempt}: {d}"
            );
        }
    }
}

#[test]
fn curls_output_gives_the_status_body_and_retry_after() {
    assert_eq!(
        reply_of("Service Unavailable\n120\n503"),
        Ok(Reply {
            status: 503,
            body: "Service Unavailable".into(),
            retry_after: Some(120)
        })
    );
    assert_eq!(reply_of("{\"data\":[]}\n\n200").unwrap().retry_after, None);
    assert!(reply_of("\n\n000").is_err());
    assert!(reply_of("").is_err());
}

// ---- The key ----

#[test]
fn the_key_is_in_curls_stdin_config_never_its_argv_or_debug() {
    let conn = Conn::new("https://pc.example.ts.net".into(), "k-secret".into());
    let call = conn.call("/workflows?limit=1");
    assert_eq!(call.argv, ARGV);
    assert!(call.argv.iter().all(|a| !a.contains("k-secret")));
    assert!(call
        .stdin
        .contains("header = \"X-N8N-API-KEY: k-secret\"\n"));
    assert!(call
        .stdin
        .contains("url = \"https://pc.example.ts.net/api/v1/workflows?limit=1\"\n"));
    assert!(call.stdin.contains("proto = \"=https\"\n"));
    let debug = format!("{conn:?}");
    assert!(!debug.contains("k-secret"), "{debug}");
    assert!(debug.contains("pc.example.ts.net"));
}

#[test]
fn only_a_plain_key_is_kept() {
    assert!(plain_key("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-_"));
    assert!(plain_key("n8n_api_0123abcd"));
    assert!(!plain_key(""));
    assert!(!plain_key("a b"));
    assert!(!plain_key("k\nadd-generic-password"));
    assert!(!plain_key("k\"x"));
}

#[test]
fn an_address_is_trimmed_to_n8ns_base_and_only_http_is_taken() {
    assert_eq!(
        base_url(" https://pc.example.ts.net/ ").unwrap(),
        "https://pc.example.ts.net"
    );
    assert_eq!(
        base_url("https://pc.example.ts.net:5678/api/v1/").unwrap(),
        "https://pc.example.ts.net:5678"
    );
    assert_eq!(
        base_url("http://127.0.0.1:5679/n8n/api/v1").unwrap(),
        "http://127.0.0.1:5679/n8n"
    );
    assert_eq!(
        base_url("pc.example.ts.net").unwrap(),
        "https://pc.example.ts.net"
    );
    assert!(base_url("file:///etc/passwd").is_err());
    assert!(base_url("ftp://pc").is_err());
    assert!(base_url("https://me@evil.com").is_err());
    assert!(base_url("https://pc/x?y=1").is_err());
    assert!(base_url("https://").is_err());
    assert!(base_url("").is_err());
}

#[test]
fn connect_says_why_it_saved_nothing() {
    let host = "pc.example.ts.net";
    assert_eq!(
        connect_check(&ok(fixture("workflows-page2.json")), host),
        Ok(())
    );
    assert!(
        connect_check(&status(401, &fixture("unauthorized.json")), host)
            .unwrap_err()
            .starts_with("n8n refused that key.")
    );
    assert!(connect_check(&Err("n8n didn't answer".into()), host)
        .unwrap_err()
        .starts_with("Can't reach n8n at pc.example.ts.net."));
    assert!(connect_check(&ok(fixture("error-page.html")), host)
        .unwrap_err()
        .contains("a web page, not n8n's API"));
    assert!(connect_check(&status(404, "Cannot GET"), host)
        .unwrap_err()
        .contains("no n8n API at /api/v1"));
}

// ---- The store ----

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-n8n-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn entry(id: &str) -> Entry {
    Entry {
        id: id.into(),
        base_url: format!("https://{id}"),
        added_at: 1,
        health: Health::Ok,
        checked_at: None,
    }
}

#[cfg(not(target_os = "macos"))]
#[test]
fn the_key_file_is_this_users_alone_and_the_list_holds_no_key() {
    let dir = temp("store");
    store::keep(&dir, entry("pc.example.ts.net"), "k-secret").unwrap();
    store::keep(&dir, entry("other.example.ts.net"), "k-other").unwrap();
    // The same address again replaces its key and its entry.
    store::keep(&dir, entry("pc.example.ts.net"), "k-secret-2").unwrap();
    let list = std::fs::read_to_string(dir.join("n8n.json")).unwrap();
    assert!(
        !list.contains("k-secret") && !list.contains("k-other"),
        "{list}"
    );
    assert_eq!(store::entries(&dir).len(), 2);
    assert_eq!(
        store::key(&dir, "pc.example.ts.net").as_deref(),
        Some("k-secret-2")
    );
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(store::key_file(&dir))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    store::forget(&dir, "pc.example.ts.net").unwrap();
    assert_eq!(store::key(&dir, "pc.example.ts.net"), None);
    assert_eq!(store::entries(&dir), vec![entry("other.example.ts.net")]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_instance_is_filed_by_its_address() {
    assert_eq!(
        store::id_for("https://pc.example.ts.net:5678/n8n"),
        "pc.example.ts.net_5678_n8n"
    );
}

// ---- What a read leaves on screen ----

#[test]
fn a_failed_read_keeps_the_last_workflows_as_stale_and_a_refused_key_stops_reading() {
    let dir = temp("live");
    let g = N8n::new(dir.clone());
    let e = entry("pc.example.ts.net");
    store::change(&dir, |l| l.push(e.clone())).unwrap();
    assert!(g.due(&e.id, 0), "a new instance is read at once");

    let snap = g
        .read_with(&e, &Fake::default(), HashMap::new(), 1_000)
        .unwrap();
    assert_eq!((snap.health, snap.read_at), (Health::Ok, Some(1_000)));
    assert_eq!(snap.workflows.len(), 3);
    assert!(!g.due(&e.id, 1_000 + 59_000));
    assert!(g.due(&e.id, 1_000 + 60_000));

    let down = Fake {
        all: Some(Err("n8n didn't answer".into())),
        ..Fake::default()
    };
    let snap = g.read_with(&e, &down, HashMap::new(), 70_000).unwrap();
    assert_eq!(snap.health, Health::Stale);
    assert_eq!(snap.read_at, Some(1_000));
    assert_eq!(snap.workflows.len(), 3);
    let retry = snap.retry_at.unwrap() - 70_000;
    assert!((800..=1_200).contains(&retry), "{retry}");
    assert_eq!(store::entries(&dir)[0].health, Health::Stale);
    assert_eq!(store::entries(&dir)[0].checked_at, Some(70_000));

    let refused = Fake {
        all: Some(status(401, &fixture("unauthorized.json"))),
        ..Fake::default()
    };
    let snap = g.read_with(&e, &refused, HashMap::new(), 80_000).unwrap();
    assert_eq!((snap.health, snap.retry_at), (Health::BadKey, None));
    assert!(!g.due(&e.id, i64::MAX));
    assert_eq!(g.snapshot(&e.id), Some(snap));

    // Removed: its state goes, and a read finishing late keeps nothing.
    g.forget(&e.id).unwrap();
    assert_eq!(g.snapshot(&e.id), None);
    assert!(g
        .read_with(&e, &Fake::default(), HashMap::new(), 90_000)
        .is_none());
    let _ = std::fs::remove_dir_all(&dir);
}
