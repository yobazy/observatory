use super::said::{lead_in, AFTER};
use super::*;
use serde_json::json;

/// A throwaway home with Claude Code's and Codex's folders, removed after.
pub(super) struct Home(pub PathBuf);

impl Home {
    pub fn new(name: &str) -> Home {
        let dir =
            std::env::temp_dir().join(format!("observatory-convo-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Home(dir)
    }
    pub fn roots(&self) -> Roots {
        Roots {
            claude: Some(self.0.join("claude")),
            codex: vec![
                self.0.join("codex/sessions"),
                self.0.join("codex/archived_sessions"),
            ],
        }
    }
    /// A Claude Code log: `<cwd as a folder>/<session>.jsonl`.
    pub fn claude(&self, cwd: &str, session: &str, lines: &[Value]) {
        let dir = self.0.join("claude").join(folder_of(cwd));
        std::fs::create_dir_all(&dir).unwrap();
        let text: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
        std::fs::write(dir.join(format!("{session}.jsonl")), text.join("\n") + "\n").unwrap();
    }
    pub fn codex(&self, id: &str, lines: &[Value]) {
        let dir = self.0.join("codex/sessions/2026/11/02");
        std::fs::create_dir_all(&dir).unwrap();
        let text: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
        std::fs::write(
            dir.join(format!("rollout-2026-11-02T10-00-00-{id}.jsonl")),
            text.join("\n") + "\n",
        )
        .unwrap();
    }
    fn search(&self, q: &str, scope: &Scope) -> Found {
        search_in(&self.roots(), q, scope, LIMIT, TIMEOUT, None).unwrap()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn you(cwd: &str, at: &str, text: &str) -> Value {
    json!({ "type": "user", "cwd": cwd, "timestamp": at, "message": { "role": "user", "content": text } })
}
pub(super) fn reply(cwd: &str, at: &str, text: &str) -> Value {
    json!({ "type": "assistant", "cwd": cwd, "timestamp": at, "message": { "role": "assistant", "content": [
        { "type": "thinking", "thinking": "maybe the lighthouse keeper" },
        { "type": "text", "text": text },
    ] } })
}
pub(super) fn tool(cwd: &str, at: &str) -> Vec<Value> {
    vec![
        json!({ "type": "assistant", "cwd": cwd, "timestamp": at, "message": { "content": [
            { "type": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "grep lighthouse notes.txt" } },
        ] } }),
        json!({ "type": "user", "cwd": cwd, "timestamp": at, "message": { "content": [
            { "type": "tool_result", "tool_use_id": "t1", "content": "the lighthouse log" },
        ] } }),
    ]
}

fn said_lines(f: &Found) -> Vec<(String, String)> {
    f.hits
        .iter()
        .map(|h| {
            (
                h.role.to_string(),
                format!("{}[{}]{}", h.before, h.matched, h.after),
            )
        })
        .collect()
}

#[test]
fn finds_prompts_and_replies_in_any_case_but_not_tool_calls_thinking_or_harness_text() {
    let home = Home::new("claude");
    let cwd = "/work/harbor";
    let mut lines = vec![
        you(
            cwd,
            "2026-11-01T09:00:00Z",
            "Paint the Lighthouse page blue",
        ),
        json!({ "type": "user", "isMeta": true, "cwd": cwd, "timestamp": "2026-11-01T09:00:01Z", "message": { "content": "Caveat: lighthouse" } }),
        you(
            cwd,
            "2026-11-01T09:00:02Z",
            "<command-name>/lighthouse</command-name>",
        ),
    ];
    lines.extend(tool(cwd, "2026-11-01T09:00:03Z"));
    lines.push(reply(
        cwd,
        "2026-11-01T09:00:04Z",
        "Done: the LIGHTHOUSE page is blue now.",
    ));
    home.claude(cwd, "s-harbor", &lines);

    let found = home.search("lighthouse", &Scope::default());
    assert_eq!(
        said_lines(&found),
        [
            (
                "agent".to_string(),
                "Done: the [LIGHTHOUSE] page is blue now.".to_string()
            ),
            (
                "you".to_string(),
                "Paint the [Lighthouse] page blue".to_string()
            ),
        ]
    );
    let h = &found.hits[0];
    assert_eq!(
        (h.source, h.session.as_str(), h.cwd.as_str()),
        ("claude", "s-harbor", cwd)
    );
    assert_eq!(h.at, 1_793_523_604);
    assert_eq!(
        h.first_prompt.as_deref(),
        Some("Paint the Lighthouse page blue")
    );
    assert_eq!(
        (found.logs, found.searched, found.more, found.timed_out),
        (1, 1, false, false)
    );
}

#[test]
fn a_codex_reply_logged_twice_is_one_hit_with_the_thread_id_and_folder_from_its_meta() {
    let home = Home::new("codex");
    let id = "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000";
    let at = "2026-11-02T10:00:05Z";
    home.codex(
        id,
        &[
            json!({ "timestamp": at, "type": "session_meta", "payload": { "id": id, "cwd": "/work/kiln", "base_instructions": "kiln rules" } }),
            json!({ "timestamp": at, "type": "response_item", "payload": { "type": "message", "role": "user", "content": [
                { "type": "input_text", "text": "<environment_context>kiln temperature</environment_context>" } ] } }),
            json!({ "timestamp": at, "type": "event_msg", "payload": { "type": "user_message", "message": "Why does the kiln timer drift?" } }),
            json!({ "timestamp": at, "type": "response_item", "payload": { "type": "message", "role": "assistant", "content": [
                { "type": "output_text", "text": "The kiln timer reads the wall clock." } ] } }),
            json!({ "timestamp": at, "type": "event_msg", "payload": { "type": "agent_message", "message": "The kiln timer reads the wall clock." } }),
        ],
    );
    let found = home.search("kiln timer", &Scope::default());
    assert_eq!(
        said_lines(&found),
        [
            (
                "you".to_string(),
                "Why does the [kiln timer] drift?".to_string()
            ),
            (
                "agent".to_string(),
                "The [kiln timer] reads the wall clock.".to_string()
            ),
        ]
    );
    for h in &found.hits {
        assert_eq!(
            (h.source, h.session.as_str(), h.cwd.as_str()),
            ("codex", id, "/work/kiln")
        );
        assert_eq!(
            h.first_prompt.as_deref(),
            Some("Why does the kiln timer drift?")
        );
    }
}

#[test]
fn a_scope_keeps_to_its_sessions_or_its_folders_and_the_folders_below() {
    let home = Home::new("scope");
    let say = |cwd: &str| {
        [you(
            cwd,
            "2026-11-01T09:00:00Z",
            "rename the orchard module",
        )]
    };
    home.claude("/work/app", "s-app", &say("/work/app"));
    home.claude("/work/app/web", "s-web", &say("/work/app/web"));
    // Shares the folder name's start, and isn't the project.
    home.claude("/work/app-old", "s-old", &say("/work/app-old"));
    home.claude("/work/other", "s-other", &say("/work/other"));

    let sessions = |f: Found| {
        let mut s: Vec<String> = f.hits.into_iter().map(|h| h.session).collect();
        s.sort();
        s
    };
    let project = Scope {
        sessions: None,
        cwds: Some(vec!["/work/app/".into()]),
    };
    assert_eq!(
        sessions(home.search("orchard", &project)),
        ["s-app", "s-web"]
    );
    let thread = Scope {
        sessions: Some(vec!["s-other".into()]),
        cwds: None,
    };
    assert_eq!(sessions(home.search("orchard", &thread)), ["s-other"]);
    // A project's past thread, run in a worktree since removed, by its id.
    let both = Scope {
        sessions: Some(vec!["s-other".into()]),
        cwds: Some(vec!["/work/app".into()]),
    };
    assert_eq!(
        sessions(home.search("orchard", &both)),
        ["s-app", "s-other", "s-web"]
    );
    assert_eq!(sessions(home.search("orchard", &Scope::default())).len(), 4);
}

#[test]
fn a_query_with_quotes_and_backslashes_is_found_as_typed() {
    let home = Home::new("quotes");
    home.claude(
        "/w",
        "s1",
        &[you(
            "/w",
            "2026-11-01T09:00:00Z",
            r#"set path to "C:\tmp\owl" please"#,
        )],
    );
    let found = home.search(r#""C:\tmp\owl""#, &Scope::default());
    assert_eq!(
        said_lines(&found),
        [(
            "you".to_string(),
            r#"set path to ["C:\tmp\owl"] please"#.to_string()
        )]
    );
}

#[test]
fn stops_at_the_cap_and_keeps_three_hits_per_conversation() {
    let home = Home::new("cap");
    let many: Vec<Value> = (0..6)
        .map(|i| {
            you(
                "/w",
                &format!("2026-11-01T09:00:0{i}Z"),
                &format!("comet note {i}"),
            )
        })
        .collect();
    home.claude("/w", "s-many", &many);
    let after = |f: &Found| f.hits.iter().map(|h| h.after.clone()).collect::<Vec<_>>();
    let found = home.search("comet", &Scope::default());
    assert_eq!(after(&found), [" note 2", " note 1", " note 0"]);
    // Looking in one thread lists every match in it.
    let thread = Scope {
        sessions: Some(vec!["s-many".into()]),
        cwds: None,
    };
    assert_eq!(after(&home.search("comet", &thread)).len(), 6);

    for i in 0..4 {
        home.claude(
            "/w",
            &format!("s-{i}"),
            &[you("/w", "2026-11-01T10:00:00Z", "comet again")],
        );
    }
    let capped = search_in(&home.roots(), "comet", &Scope::default(), 2, TIMEOUT, None).unwrap();
    assert_eq!((capped.hits.len(), capped.more), (2, true));
}

#[test]
fn stops_when_out_of_time_or_when_a_newer_search_starts() {
    let home = Home::new("stop");
    home.claude("/w", "s1", &[you("/w", "2026-11-01T09:00:00Z", "badger")]);
    let late = search_in(
        &home.roots(),
        "badger",
        &Scope::default(),
        LIMIT,
        Duration::ZERO,
        None,
    )
    .unwrap();
    assert_eq!((late.hits.len(), late.timed_out), (0, true));
    let old = GENERATION.load(Ordering::Relaxed).wrapping_sub(1);
    let stale = search_in(
        &home.roots(),
        "badger",
        &Scope::default(),
        LIMIT,
        TIMEOUT,
        Some(old),
    )
    .unwrap();
    assert_eq!((stale.hits.len(), stale.stale), (0, true));
}

#[test]
fn a_query_shorter_than_two_characters_finds_nothing() {
    let home = Home::new("short");
    home.claude("/w", "s1", &[you("/w", "2026-11-01T09:00:00Z", "a b c")]);
    assert!(home.search(" a ", &Scope::default()).hits.is_empty());
}

#[test]
fn the_excerpt_is_one_line_cut_at_words_either_side() {
    let m = matcher("needle").unwrap();
    let long = format!(
        "{} the\nneedle {}",
        "alpha beta gamma delta epsilon zeta eta theta iota kappa",
        "word ".repeat(60)
    );
    let (before, matched, after) = excerpt(&long, &m).unwrap();
    assert_eq!(before, "…delta epsilon zeta eta theta iota kappa the ");
    assert_eq!(matched, "needle");
    assert!(after.starts_with(" word word"), "{after}");
    assert!(after.ends_with("word…"), "{after}");
    assert!(after.chars().count() <= AFTER + 1);
    assert_eq!(lead_in(&"x".repeat(80), 10), format!("…{}", "x".repeat(10)));
}

/// This machine's own logs: run by hand with `--ignored --nocapture` to time
/// a search. Prints counts and times only, never what was said.
#[test]
#[ignore]
fn time_a_search_over_this_machines_logs() {
    let all = logs(&roots(), &Scope::default());
    let bytes: u64 = all
        .iter()
        .filter_map(|l| std::fs::metadata(&l.path).ok())
        .map(|m| m.len())
        .sum();
    println!("{} logs, {} MB", all.len(), bytes / 1_000_000);
    for q in ["the", "observatory", "zqxjv unlikely"] {
        let f = search_in(&roots(), q, &Scope::default(), LIMIT, TIMEOUT, None).unwrap();
        println!(
            "query of {} chars: {} hits, {} of {} logs searched, more={}, timed_out={}, {} ms",
            q.len(),
            f.hits.len(),
            f.searched,
            f.logs,
            f.more,
            f.timed_out,
            f.ms
        );
    }
}

#[test]
fn codex_s_agents_md_message_is_neither_found_nor_the_first_prompt() {
    let home = Home::new("agents-md");
    let id = "0199aaaa-bbbb-7ccc-8ddd-eeeeffff0001";
    let at = "2026-11-02T10:00:05Z";
    let user = |text: &str| {
        json!({ "timestamp": at, "type": "response_item", "payload": { "type": "message", "role": "user", "content": [
            { "type": "input_text", "text": text } ] } })
    };
    home.codex(
        id,
        &[
            json!({ "timestamp": at, "type": "session_meta", "payload": { "id": id, "cwd": "/work/kiln" } }),
            user("# AGENTS.md instructions for /work/kiln\n\n<INSTRUCTIONS>\nKeep the kiln tidy.\n</INSTRUCTIONS>"),
            user("Fire the kiln, then update AGENTS.md"),
        ],
    );
    let found = home.search("kiln", &Scope::default());
    assert_eq!(
        said_lines(&found),
        [(
            "you".to_string(),
            "Fire the [kiln], then update AGENTS.md".to_string()
        )]
    );
    assert_eq!(
        found.hits[0].first_prompt.as_deref(),
        Some("Fire the kiln, then update AGENTS.md")
    );
}

#[test]
fn what_you_typed_is_read_only_from_the_folders_asked_for() {
    let home = Home::new("typed");
    let at = |m: u32| format!("2026-12-23T10:{m:02}:00Z");
    let (a, b) = ("/r/a", "/r/a-b");
    home.claude(
        a,
        "s1",
        &[
            you(a, &at(0), "build the thing"),
            reply(a, &at(1), "Done."),
            you(a, &at(2), "no, blue"),
            you("/r/b", &at(3), "elsewhere now"),
        ],
    );
    home.claude(b, "s2", &[you(b, &at(0), "secret"), you(b, &at(1), "more")]);
    let inner = "/r/a/inner";
    home.claude(
        inner,
        "s3",
        &[you(inner, &at(0), "x"), you(inner, &at(1), "inner")],
    );
    let dirs = |d: &[&str]| d.iter().map(|d| d.to_string()).collect::<Vec<_>>();
    let typed = typed_under(&home.roots(), &dirs(&[a]), &dirs(&[inner]), 0);
    let got: Vec<_> = typed.iter().map(|t| (t.text.as_str(), t.first)).collect();
    assert_eq!(got, [("build the thing", true), ("no, blue", false)]);
    assert!(typed_under(&home.roots(), &[], &[], 0).is_empty());
}
