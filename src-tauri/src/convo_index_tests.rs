use super::super::tests::{reply, tool, you, Home};
use super::*;
use std::io::Write;

const CWD: &str = "/work/harbor";

fn db(home: &Home) -> PathBuf {
    home.0.join("index.db")
}
fn index(home: &Home) {
    pass(&db(home), &home.roots(), &|| false, &|_, _| {}).unwrap();
}
fn hits(home: &Home, q: &str, scope: &Scope) -> Vec<String> {
    find(&db(home), q, scope, 60)
        .unwrap()
        .expect("the index answers")
        .hits
        .iter()
        .map(|h| format!("{} {}[{}]{}", h.role, h.before, h.matched, h.after))
        .collect()
}
fn append(home: &Home, session: &str, text: &str) {
    let p = home.0.join(format!("claude/-work-harbor/{session}.jsonl"));
    let mut f = std::fs::OpenOptions::new().append(true).open(p).unwrap();
    f.write_all(text.as_bytes()).unwrap();
}

#[test]
fn off_until_turned_on_and_empty_again_once_off() {
    let home = Home::new("index-off");
    home.claude(
        CWD,
        "a",
        &[you(CWD, "2026-11-02T10:00:00Z", "paint the zanzibar door")],
    );
    index(&home);
    assert!(!db(&home).exists());
    assert!(find(&db(&home), "door", &Scope::default(), 60)
        .unwrap()
        .is_none());

    turn_on(&db(&home)).unwrap();
    // Nothing read yet: the logs are scanned instead.
    assert!(find(&db(&home), "door", &Scope::default(), 60)
        .unwrap()
        .is_none());
    index(&home);
    assert_eq!(
        hits(&home, "door", &Scope::default()),
        ["you paint the zanzibar [door]"]
    );

    turn_off(&db(&home)).unwrap();
    assert!(find(&db(&home), "door", &Scope::default(), 60)
        .unwrap()
        .is_none());
    index(&home);
    for f in ["index.db", "index.db-wal"] {
        let left = std::fs::read(home.0.join(f)).unwrap_or_default();
        assert!(
            !String::from_utf8_lossy(&left).contains("zanzibar"),
            "{f} still has it"
        );
    }
}

#[cfg(unix)]
#[test]
fn only_you_can_read_the_file() {
    use std::os::unix::fs::PermissionsExt;
    let home = Home::new("index-mode");
    turn_on(&db(&home)).unwrap();
    let mode = std::fs::metadata(db(&home)).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn finds_what_was_said_as_typed_first_then_all_the_words_but_not_tool_output() {
    let home = Home::new("index-words");
    let mut lines = tool(CWD, "2026-11-02T09:00:00Z");
    lines.extend([
        you(
            CWD,
            "2026-11-02T10:00:00Z",
            "raise the Login\nTimeout to 30s",
        ),
        reply(
            CWD,
            "2026-11-02T11:00:00Z",
            "The timeout on login is now 30s.",
        ),
        reply(CWD, "2026-11-02T12:00:00Z", "Only the login page changed."),
    ]);
    home.claude(CWD, "a", &lines);
    turn_on(&db(&home)).unwrap();
    index(&home);
    let all = Scope::default();
    assert_eq!(
        hits(&home, "login timeout", &all),
        [
            "you raise the [Login Timeout] to 30s",
            "agent The [timeout] on login is now 30s."
        ]
    );
    // A word too short for the table is still asked for.
    assert_eq!(
        hits(&home, "now on", &all),
        ["agent The timeout on login is [now] 30s."]
    );
    // Part of a word, and the table's own syntax, are only text.
    assert_eq!(hits(&home, "meout", &all).len(), 2);
    assert_eq!(
        hits(&home, "\"login\" OR page*", &all),
        Vec::<String>::new()
    );
    assert_eq!(hits(&home, "lighthouse", &all), Vec::<String>::new());
}

#[test]
fn reads_on_from_where_it_stopped_and_waits_for_a_whole_line() {
    let home = Home::new("index-append");
    home.claude(
        CWD,
        "a",
        &[you(CWD, "2026-11-02T10:00:00Z", "first anchor")],
    );
    turn_on(&db(&home)).unwrap();
    index(&home);
    let next = reply(CWD, "2026-11-02T11:00:00Z", "second anchor").to_string();
    append(&home, "a", &next[..40]);
    index(&home);
    assert_eq!(
        hits(&home, "anchor", &Scope::default()),
        ["you first [anchor]"]
    );
    append(&home, "a", &format!("{}\n", &next[40..]));
    index(&home);
    assert_eq!(
        hits(&home, "anchor", &Scope::default()),
        ["agent second [anchor]", "you first [anchor]"]
    );
}

#[test]
fn a_log_written_over_is_read_again_and_a_deleted_one_forgotten() {
    let home = Home::new("index-rewrite");
    home.claude(CWD, "a", &[you(CWD, "2026-11-02T10:00:00Z", "old compass")]);
    home.claude(
        CWD,
        "b",
        &[you(CWD, "2026-11-02T10:00:00Z", "other compass")],
    );
    turn_on(&db(&home)).unwrap();
    index(&home);
    home.claude(
        CWD,
        "a",
        &[
            you(
                CWD,
                "2026-11-02T11:00:00Z",
                "a different start, longer than it was",
            ),
            you(CWD, "2026-11-02T12:00:00Z", "new compass"),
        ],
    );
    std::fs::remove_file(home.0.join("claude/-work-harbor/b.jsonl")).unwrap();
    index(&home);
    assert_eq!(
        hits(&home, "compass", &Scope::default()),
        ["you new [compass]"]
    );
}

#[test]
fn a_project_or_a_thread_narrows_it() {
    let home = Home::new("index-scope");
    home.claude(CWD, "a", &[you(CWD, "2026-11-02T10:00:00Z", "harbor rope")]);
    // Claude Code names both folders the same way up to the dash.
    home.claude(
        "/work/harbor-two",
        "b",
        &[you(
            "/work/harbor-two",
            "2026-11-02T11:00:00Z",
            "second rope",
        )],
    );
    turn_on(&db(&home)).unwrap();
    index(&home);
    let project = Scope {
        cwds: Some(vec![CWD.into()]),
        sessions: None,
    };
    let thread = Scope {
        cwds: None,
        sessions: Some(vec!["b".into()]),
    };
    assert_eq!(hits(&home, "rope", &project), ["you harbor [rope]"]);
    assert_eq!(hits(&home, "rope", &thread), ["you second [rope]"]);
}

#[test]
fn an_agents_md_message_read_in_before_goes_and_the_rest_stays() {
    let home = Home::new("index-agents-md");
    let at = "2026-11-02T10:00:00Z";
    let said = |role: &str, kind: &str, text: &str| serde_json::json!({ "timestamp": at, "type": "response_item", "payload": { "type": "message", "role": role, "content": [{ "type": kind, "text": text }] } });
    home.codex(
        "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0002",
        &[
            said(
                "user",
                "input_text",
                "# AGENTS.md instructions for /work/harbor\n\nMind the rope.",
            ),
            said("user", "input_text", "coil the rope"),
        ],
    );
    home.claude(CWD, "a", &[you(CWD, at, "harbor rope")]);
    turn_on(&db(&home)).unwrap();
    index(&home);
    // As the version before left it.
    let c = connect(&db(&home)).unwrap();
    let log: i64 = c
        .query_row("SELECT id FROM log WHERE source = 'codex'", [], |r| {
            r.get(0)
        })
        .unwrap();
    let old = "# AGENTS.md instructions for /work/harbor Mind the rope.";
    c.execute(
        "INSERT INTO said (log_id, at, you, cwd, hash, text) VALUES (?1, 0, 1, NULL, 1, ?2)",
        params![log, old],
    )
    .unwrap();
    c.execute(
        "UPDATE log SET first_prompt = ?2 WHERE id = ?1",
        params![log, old],
    )
    .unwrap();
    assert_eq!(hits(&home, "rope", &Scope::default()).len(), 3);

    index(&home);
    let mut left = hits(&home, "rope", &Scope::default());
    left.sort();
    assert_eq!(left, ["you coil the [rope]", "you harbor [rope]"]);
    let first: String = c
        .query_row(
            "SELECT first_prompt FROM log WHERE source = 'codex'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(first, "coil the rope");
}

/// How long and how big it is on this machine's own logs:
/// `cargo test --release -- --ignored --nocapture index_of_your_own_logs`.
#[test]
#[ignore]
fn index_of_your_own_logs() {
    let home = Home::new("index-own");
    turn_on(&db(&home)).unwrap();
    for what in ["first", "second"] {
        let t = Instant::now();
        pass(&db(&home), &roots(), &|| false, &|_, _| {}).unwrap();
        println!("{what} pass {:?}", t.elapsed());
    }
    println!("{:?}", status(&db(&home)).unwrap());
    for q in [
        "the",
        "lighthouse",
        "search index",
        "sidebar filter projects",
    ] {
        let f = find(&db(&home), q, &Scope::default(), 60).unwrap().unwrap();
        println!("{q}: {} hits, {} ms", f.hits.len(), f.ms);
    }
}
