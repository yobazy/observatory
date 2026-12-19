use super::*;
use crate::permissions::{real, ProjectRule};
use std::cell::RefCell;

type Judge<'a> = &'a dyn Fn(&str) -> Result<Reply, String>;

/// The decision with only a judge: a lead asked here is a failure.
fn review(config: &Config, c: &Value, agent: &str, home: PathBuf, judge: Judge) -> Option<Entry> {
    let ask = Deciders {
        judge: &|policy: &str, p: &str| {
            assert_eq!(policy, POLICY);
            judge(p)
        },
        lead: &|_: &Question, _| panic!("the lead was asked"),
    };
    super::review(config, c, agent, home, &ask)
}

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("observatory-judge-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    real(&d)
}

/// A project on Reviewer approves in `d/shop`, with a transcript.
fn setup(d: &Path, level: &str) -> (Config, PathBuf) {
    let shop = d.join("shop");
    std::fs::create_dir_all(shop.join(".git")).unwrap();
    let transcript = d.join("t.jsonl");
    std::fs::write(
        &transcript,
        [
            r#"{"type":"user","message":{"role":"user","content":"Add a dark mode toggle"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"On it"}]}}"#,
            r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#,
        ]
        .join("\n"),
    )
    .unwrap();
    let config = Config {
        projects: vec![ProjectRule {
            root: shop.to_string_lossy().into(),
            level: level.into(),
            lead: None,
        }],
        skip: vec!["lead-1".into()],
    };
    (config, transcript)
}

fn call(cwd: &Path, transcript: &Path, tool: &str, input: Value) -> Value {
    json!({
        "hook_event_name": "PermissionRequest",
        "session_id": "s1",
        "transcript_path": transcript,
        "cwd": cwd,
        "tool_name": tool,
        "tool_input": input,
    })
}

fn says(text: &str) -> impl Fn(&str) -> Result<Reply, String> {
    let text = text.to_string();
    move |_| {
        Ok(Reply {
            text: text.clone(),
            cost_usd: Some(0.012),
        })
    }
}

#[test]
fn the_judges_allow_and_deny_are_passed_on_and_logged_with_cost() {
    let d = scratch("allow");
    let (config, t) = setup(&d, "review");
    let shop = d.join("shop");
    let asked = RefCell::new(String::new());
    let judge = |p: &str| {
        *asked.borrow_mut() = p.to_string();
        Ok(Reply {
            text: "ALLOW: runs the project's tests".into(),
            cost_usd: Some(0.012),
        })
    };
    let c = call(&shop, &t, "Bash", json!({ "command": "npm test" }));
    let e = review(&config, &c, "a1", d.clone(), &judge).unwrap();
    assert_eq!(e.verdict, Verdict::Allow);
    assert_eq!(e.by, "judge");
    assert_eq!(e.reason, "runs the project's tests");
    assert_eq!(e.call, "npm test");
    assert_eq!(e.cost_usd, Some(0.012));
    assert_eq!(e.project, shop.display().to_string());
    // The judge saw the request and the call.
    let asked = asked.borrow();
    assert!(asked.contains("Add a dark mode toggle"), "{asked}");
    assert!(asked.contains("tool: Bash"));
    assert!(asked.contains(r#""command":"npm test""#));
    assert_eq!(
        hook_output(&e).unwrap(),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } })
    );

    let no = review(
        &config,
        &c,
        "a1",
        d.clone(),
        &says("DENY: unrelated to the task"),
    )
    .unwrap();
    assert_eq!(no.verdict, Verdict::Deny);
    let out = hook_output(&no).unwrap();
    assert_eq!(out["hookSpecificOutput"]["decision"]["behavior"], "deny");
    assert_eq!(
        out["hookSpecificOutput"]["decision"]["message"],
        "Observatory's reviewer refused this: unrelated to the task"
    );

    let log = crate::permission_log::log_path(&d);
    append(&log, &e).unwrap();
    append(&log, &no).unwrap();
    let read = crate::permission_log::read_log(&log, &shop.to_string_lossy(), 10);
    assert_eq!(read.len(), 2);
    assert_eq!(read[0].verdict, Verdict::Deny);
    assert_eq!(read[1], e);
    assert!(crate::permission_log::read_log(&log, "/elsewhere", 10).is_empty());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn unsure_slow_failing_or_garbled_judges_leave_it_to_you() {
    let d = scratch("ask");
    let (config, t) = setup(&d, "review");
    let c = call(
        &d.join("shop"),
        &t,
        "Bash",
        json!({ "command": "gh pr merge 3" }),
    );
    type Judge = Box<dyn Fn(&str) -> Result<Reply, String>>;
    let cases: Vec<(Judge, &str, &str)> = vec![
        (
            Box::new(says("ASK: merges a pull request")),
            "judge",
            "merges a pull request",
        ),
        (
            Box::new(|_: &str| Err(TIMED_OUT.to_string())),
            "timeout",
            "the judge took over 60 s",
        ),
        (
            Box::new(|_: &str| Err("couldn't run claude: not found".to_string())),
            "error",
            "couldn't run claude: not found",
        ),
        (
            Box::new(says("I think this is probably fine")),
            "error",
            "the judge didn't answer: I think this is probably fine",
        ),
    ];
    for (judge, by, reason) in cases {
        let e = review(&config, &c, "a1", d.clone(), &*judge).unwrap();
        assert_eq!(
            (e.verdict, e.by.as_str(), e.reason.as_str()),
            (Verdict::Ask, by, reason)
        );
        assert_eq!(hook_output(&e), None);
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn run_frees_limits_go_to_you_without_asking_the_judge() {
    let d = scratch("rule");
    let (config, t) = setup(&d, "review");
    let never = |_: &str| -> Result<Reply, String> { panic!("the judge was asked") };
    for input in [
        json!({ "command": "rm -rf ~" }),
        json!({ "command": "git push --force origin main" }),
        json!({ "command": "cat ~/.ssh/id_ed25519" }),
    ] {
        let c = call(&d.join("shop"), &t, "Bash", input);
        // A home outside the temp folder, where the scratch project is.
        let e = review(&config, &c, "a1", PathBuf::from("/Users/me"), &never).unwrap();
        assert_eq!((e.verdict, e.by.as_str()), (Verdict::Ask, "rule"));
        assert!(!e.reason.contains("Run free"), "{}", e.reason);
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn other_levels_leads_and_plain_sessions_are_left_alone() {
    let d = scratch("skip");
    let never = |_: &str| -> Result<Reply, String> { panic!("the judge was asked") };
    let (review_cfg, t) = setup(&d, "review");
    let c = call(
        &d.join("shop"),
        &t,
        "Bash",
        json!({ "command": "npm test" }),
    );
    assert_eq!(review(&review_cfg, &c, "", d.clone(), &never), None);
    assert_eq!(review(&review_cfg, &c, "lead-1", d.clone(), &never), None);
    let elsewhere = call(&d, &t, "Bash", json!({ "command": "npm test" }));
    assert_eq!(
        review(&review_cfg, &elsewhere, "a1", d.clone(), &never),
        None
    );
    let (free_cfg, _) = setup(&d, "free");
    assert_eq!(review(&free_cfg, &c, "a1", d.clone(), &never), None);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn verdicts_are_read_from_the_replys_last_verdict_line() {
    assert_eq!(
        parse("ALLOW: in-project edit"),
        Some((Judged::Verdict(Verdict::Allow), "in-project edit".into()))
    );
    assert_eq!(
        parse("Thinking…\n**ASK**: pushes to main"),
        Some((Judged::Verdict(Verdict::Ask), "pushes to main".into()))
    );
    assert_eq!(
        parse("deny"),
        Some((Judged::Verdict(Verdict::Deny), String::new()))
    );
    assert_eq!(parse("Allowed, I suppose"), None);
    assert_eq!(parse(""), None);
}

#[test]
fn a_big_write_is_cut_short_for_the_judge() {
    let big = "x".repeat(10_000);
    let p = prompt(
        &[PathBuf::from("/code/shop")],
        Path::new("/Users/me"),
        None,
        "Write",
        &json!({ "file_path": "/code/shop/a", "content": big }),
    );
    assert!(p.len() < 8000, "{}", p.len());
    assert!(p.contains("Project folders: /code/shop\n"));
    assert!(p.contains("(not available)"));
    assert_eq!(
        summary(
            "Write",
            &json!({ "file_path": "/code/shop/a", "content": "y" })
        ),
        "/code/shop/a"
    );
    assert_eq!(summary("TodoWrite", &Value::Null), "TodoWrite");
}

#[test]
fn the_judge_is_told_the_routine_folders_under_this_home() {
    let p = prompt(
        &[PathBuf::from("/code/shop")],
        Path::new("/Users/me"),
        None,
        "Write",
        &json!({ "file_path": "/Users/me/.config/observatory/x.json" }),
    );
    let line = p
        .lines()
        .find(|l| l.starts_with("Routine folders: "))
        .unwrap();
    assert_eq!(
        line,
        "Routine folders: /Users/me/.claude/projects/*/memory/, /Users/me/Documents/obsidian/, \
         /Users/me/.config/observatory/, /private/tmp/claude-*/**/scratchpad/ \
         (also /tmp/claude-*/**/scratchpad/)"
    );
    assert!(POLICY.contains("in the routine folders too"));
}

// ---- the lead (S156) ----

/// What went to the lead, with its answer, for a thread `a1` whose project's
/// lead is `lead-9` and a judge that says `judged`.
fn with_lead(
    name: &str,
    judged: &str,
    tool: &str,
    input: Value,
    answer: Result<Said, String>,
) -> (Entry, usize) {
    let d = scratch(name);
    let (mut config, t) = setup(&d, "review");
    config.projects[0].lead = Some("lead-9".into());
    let c = call(&d.join("shop"), &t, tool, input.clone());
    let asked = RefCell::new(0);
    let ask = Deciders {
        judge: &|policy: &str, _: &str| {
            assert_eq!(policy, format!("{POLICY}{LEAD_POLICY}"));
            Ok(Reply {
                text: judged.into(),
                cost_usd: Some(0.01),
            })
        },
        lead: &|q: &Question, left: Duration| {
            *asked.borrow_mut() += 1;
            assert_eq!((q.lead, q.agent), ("lead-9", "a1"));
            assert_eq!(q.request, Some("Add a dark mode toggle"));
            assert_eq!(Some(q.command), input["command"].as_str());
            assert_eq!(q.project, d.join("shop"));
            assert!(left <= Duration::from_secs(45));
            answer.clone()
        },
    };
    let e = super::review(&config, &c, "a1", d.clone(), &ask).unwrap();
    let _ = std::fs::remove_dir_all(&d);
    (e, asked.into_inner())
}

fn rm() -> Value {
    json!({ "command": "rm -rf src/old" })
}

#[test]
fn the_leads_allow_deny_and_ask_are_passed_on_and_logged_as_the_leads() {
    let judged = "LEAD: deletes source files";
    let (e, n) = with_lead(
        "lead-allow",
        judged,
        "Bash",
        rm(),
        Ok(Said::Allow("committed on main".into())),
    );
    assert_eq!(n, 1);
    assert_eq!(
        (e.verdict, e.by.as_str(), e.reason.as_str()),
        (Verdict::Allow, "lead", "committed on main")
    );
    assert_eq!(e.lead.as_deref(), Some("lead-9"));
    assert_eq!(
        hook_output(&e).unwrap()["hookSpecificOutput"]["decision"],
        json!({ "behavior": "allow" })
    );

    let no = Ok(Said::Deny("not in git yet, commit first".into()));
    let (e, _) = with_lead("lead-deny", judged, "Bash", rm(), no);
    assert_eq!(
        hook_output(&e).unwrap()["hookSpecificOutput"]["decision"],
        json!({ "behavior": "deny", "message": "This project's lead refused this: not in git yet, commit first" })
    );

    let (e, _) = with_lead(
        "lead-ask",
        judged,
        "Bash",
        rm(),
        Ok(Said::Ask("can't tell".into())),
    );
    assert_eq!((e.verdict, e.by.as_str()), (Verdict::Ask, "lead"));
    assert_eq!(hook_output(&e), None);
}

#[test]
fn a_lead_that_cant_answer_leaves_it_to_you_and_the_log_says_why() {
    let (e, n) = with_lead(
        "lead-busy",
        "LEAD: deletes source files",
        "Bash",
        rm(),
        Err("the lead is busy".into()),
    );
    assert_eq!(n, 1);
    assert_eq!(
        (e.verdict, e.by.as_str(), e.reason.as_str()),
        (Verdict::Ask, "lead-failed", "the lead is busy")
    );
    assert_eq!(hook_output(&e), None);
}

#[test]
fn the_lead_hears_only_of_calls_the_judge_passes_it_that_are_the_projects_own() {
    let yes = || Ok(Said::Allow("fine".into()));
    for (judged, verdict) in [
        ("ALLOW: build output", Verdict::Allow),
        ("ASK: deploys", Verdict::Ask),
        ("DENY: against the task", Verdict::Deny),
    ] {
        let (e, n) = with_lead("lead-not", judged, "Bash", rm(), yes());
        assert_eq!((e.verdict, e.by.as_str(), n), (verdict, "judge", 0));
    }
    // The judge was talked round: the check in code still sends these to you.
    for (tool, input) in [
        ("Bash", json!({ "command": "rm .env" })),
        ("Bash", json!({ "command": "git push origin feature" })),
        ("Write", json!({ "file_path": "src/a.ts", "content": "" })),
        ("mcp__db__execute_sql", json!({ "query": "drop table x" })),
    ] {
        let (e, n) = with_lead("lead-gate", "LEAD: fine", tool, input, yes());
        assert_eq!((e.verdict, e.by.as_str(), n), (Verdict::Ask, "rule", 0));
        assert!(e.reason.starts_with("not a lead's: "), "{}", e.reason);
        assert_eq!(e.lead, None);
    }
}

#[test]
fn a_lead_answer_from_the_judge_means_nothing_where_no_lead_decides() {
    let d = scratch("lead-off");
    let (config, t) = setup(&d, "review");
    let c = call(&d.join("shop"), &t, "Bash", rm());
    let e = review(&config, &c, "a1", d.clone(), &says("LEAD: deletes files")).unwrap();
    assert_eq!((e.verdict, e.by.as_str()), (Verdict::Ask, "error"));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn files_and_logs_from_before_the_lead_read_as_they_did() {
    let c: Config =
        serde_json::from_str(r#"{"projects":[{"root":"/a","level":"review"}],"skip":[]}"#).unwrap();
    assert_eq!(c.projects[0].lead, None);
    assert_eq!(
        serde_json::to_string(&c).unwrap(),
        r#"{"projects":[{"root":"/a","level":"review"}],"skip":[]}"#
    );
    let old = r#"{"at":1,"project":"/a","cwd":"/a","agent":"a","session":"s","tool":"Bash","call":"ls","verdict":"allow","by":"judge","reason":"","ms":5}"#;
    let e: Entry = serde_json::from_str(old).unwrap();
    assert_eq!(serde_json::to_string(&e).unwrap(), old);
}
