//! `observatory spawn` (S138): its arguments, every refusal, the machines it
//! names, the guard's say at the endpoint, and how a thread gets its token.

use super::cli::{parse, request, say, Ask, Spawn};
use super::endpoint::{answer, Reach};
use super::env_hook::{exports, hook_command, sync, with_hook};
use super::forward::{allowed, listed, pick, Machine};
use super::*;
use crate::scope_guard::{Kind, Scope, Scopes};
use crate::serve::machines::Peer;
use serde_json::{json, Map, Value};
use std::cell::RefCell;

fn args(line: &[&str]) -> Vec<String> {
    line.iter().map(|s| s.to_string()).collect()
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-spawn-on-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

// ---- the command's arguments ----

#[test]
fn spawn_reads_its_flags_and_the_task_last() {
    assert_eq!(
        parse(&args(&[
            "spawn",
            "--on",
            "pc",
            "--project",
            "shop",
            "say hi"
        ])),
        Ok(Ask::Spawn(Spawn {
            on: "pc".into(),
            project: "shop".into(),
            worktree: None,
            base: None,
            kind: "claude".into(),
            task: "say hi".into(),
            model: None,
            effort: None,
        }))
    );
    assert_eq!(
        parse(&args(&[
            "spawn",
            "--on=pc",
            "--project=shop",
            "--worktree",
            "fix-cart",
            "--base",
            "origin/main",
            "--kind",
            "codex",
            "fix",
            "the",
            "cart",
        ])),
        Ok(Ask::Spawn(Spawn {
            on: "pc".into(),
            project: "shop".into(),
            worktree: Some("fix-cart".into()),
            base: Some("origin/main".into()),
            kind: "codex".into(),
            task: "fix the cart".into(),
            model: None,
            effort: None,
        }))
    );
    // After `--`, a task may start with dashes.
    let Ok(Ask::Spawn(s)) = parse(&args(&[
        "spawn",
        "--on",
        "pc",
        "--project",
        "shop",
        "--",
        "--dry-run it",
    ])) else {
        panic!("not a spawn");
    };
    assert_eq!(s.task, "--dry-run it");
    assert_eq!(parse(&args(&["machines"])), Ok(Ask::Machines));
    assert_eq!(
        parse(&args(&["projects", "--on", "pc"])),
        Ok(Ask::Projects { on: "pc".into() })
    );
}

#[test]
fn a_spawn_missing_a_part_says_which_in_one_line() {
    let err = |line: &[&str]| parse(&args(line)).unwrap_err();
    assert_eq!(
        err(&["spawn", "--project", "shop", "say hi"]),
        "Which machine? Add --on <machine> (observatory machines lists them)."
    );
    assert_eq!(
        err(&["spawn", "--on", "pc", "say hi"]),
        "Which project? Add --project <name> (observatory projects --on pc lists them)."
    );
    assert_eq!(
        err(&["spawn", "--on", "pc", "--project", "shop"]),
        "What should it do? Give the task last, in quotes."
    );
    assert_eq!(
        err(&[
            "spawn",
            "--on",
            "pc",
            "--project",
            "shop",
            "--kind",
            "pi",
            "x"
        ]),
        "--kind is claude or codex, not pi."
    );
    assert_eq!(
        err(&[
            "spawn",
            "--on",
            "pc",
            "--project",
            "shop",
            "--base",
            "main",
            "x"
        ]),
        "--base goes with --worktree <branch>: it's where the new branch starts."
    );
    assert_eq!(
        err(&["spawn", "--on", "pc", "--project", "shop", "--yolo", "x"]),
        "--yolo isn't something observatory spawn takes."
    );
    assert_eq!(err(&["spawn", "--on"]), "--on needs a value.");
    assert_eq!(
        err(&["projects", "--on", "pc", "--project", "shop"]),
        "--project isn't something observatory projects takes."
    );
}

#[test]
fn without_a_token_in_the_env_it_refuses_before_asking() {
    let ask = Ask::Machines;
    let refused = format!(
        "{TOKEN_VAR} isn't set, so this can't start anything. observatory spawn runs inside an Observatory thread, which has it."
    );
    assert_eq!(request(&ask, None, Some("a1")), Err(refused.clone()));
    assert_eq!(request(&ask, Some("  "), Some("a1")), Err(refused));
    let line: Value =
        serde_json::from_str(&request(&ask, Some("t0k"), Some("a1")).unwrap()).unwrap();
    assert_eq!(
        line,
        json!({ "ask": "machines", "token": "t0k", "from": "a1" })
    );
}

#[test]
fn the_command_prints_the_new_threads_name_and_id() {
    let ask = parse(&args(&[
        "spawn",
        "--on",
        "pc",
        "--project",
        "shop",
        "say hi",
    ]))
    .unwrap();
    let ok = json!({ "id": "a9f3", "name": "agent-2", "project": "shop", "branch": "main" });
    assert_eq!(say(&ask, &ok), "Started agent-2 on pc in shop (main): a9f3");
    let ok = json!({ "machines": [{ "name": "pc", "paired": true }, { "name": "studio", "paired": false }] });
    assert_eq!(
        say(&Ask::Machines, &ok),
        "pc\nstudio (not paired: pair it in Settings › Machines)"
    );
}

// ---- the endpoint ----

#[derive(Default)]
struct Fake {
    calls: RefCell<Vec<String>>,
    deny: Option<String>,
}

impl Reach for Fake {
    fn machines(&self) -> Result<Value, String> {
        self.calls.borrow_mut().push("machines".into());
        Ok(json!({ "machines": [] }))
    }
    fn projects(&self, on: &str) -> Result<Value, String> {
        self.calls.borrow_mut().push(format!("projects {on}"));
        Ok(json!({ "projects": ["shop"] }))
    }
    fn spawn(&self, s: &Spawn) -> Result<Value, String> {
        self.calls
            .borrow_mut()
            .push(format!("spawn {} {} {}", s.on, s.project, s.task));
        Ok(json!({ "id": "a9" }))
    }
    fn guard(&self, from: Option<&str>, project: &str) -> Result<(), String> {
        self.calls
            .borrow_mut()
            .push(format!("guard {} {project}", from.unwrap_or("-")));
        self.deny.clone().map_or(Ok(()), Err)
    }
}

const TOKEN: &str = "0123456789abcdef0123456789abcdef";

fn spawn_line(token: Option<&str>) -> String {
    let mut v = json!({ "ask": "spawn", "on": "pc", "project": "shop", "kind": "claude", "task": "say hi", "from": "t1" });
    if let Some(t) = token {
        v["token"] = json!(t);
    }
    v.to_string()
}

#[test]
fn the_endpoint_refuses_every_line_without_this_machines_token() {
    let refused = json!({ "err": "Refused: that isn't this machine's agent token. observatory spawn runs inside an Observatory thread." });
    let fake = Fake::default();
    for line in [
        spawn_line(None),
        spawn_line(Some("")),
        spawn_line(Some("0123456789abcdef0123456789abcdee")),
        spawn_line(Some("0123456789abcdef")),
        spawn_line(Some(&format!("{TOKEN}0"))),
    ] {
        assert_eq!(answer(&line, TOKEN, &fake), refused, "{line}");
    }
    // A machine with no token yet lets nothing in, not even an empty one.
    assert_eq!(answer(&spawn_line(Some("")), "", &fake), refused);
    assert_eq!(
        answer("not json", TOKEN, &fake),
        json!({ "err": "That wasn't a request Observatory reads." })
    );
    assert!(fake.calls.borrow().is_empty());
}

#[test]
fn with_the_token_a_spawn_asks_the_guard_first_and_a_refusal_stops_it() {
    let fake = Fake::default();
    assert_eq!(
        answer(&spawn_line(Some(TOKEN)), TOKEN, &fake),
        json!({ "ok": { "id": "a9" } })
    );
    assert_eq!(
        *fake.calls.borrow(),
        ["guard t1 shop", "spawn pc shop say hi"]
    );

    let fake = Fake {
        deny: Some("Observatory: no".into()),
        ..Fake::default()
    };
    assert_eq!(
        answer(&spawn_line(Some(TOKEN)), TOKEN, &fake),
        json!({ "err": "Observatory: no" })
    );
    assert_eq!(*fake.calls.borrow(), ["guard t1 shop"]);
}

#[test]
fn a_spawn_that_names_no_thread_is_refused_before_the_guard() {
    let refused = json!({ "err": "Refused: no thread named. observatory spawn runs inside an Observatory thread." });
    let fake = Fake::default();
    let mut v: Value = serde_json::from_str(&spawn_line(Some(TOKEN))).unwrap();
    v.as_object_mut().unwrap().remove("from");
    assert_eq!(answer(&v.to_string(), TOKEN, &fake), refused);
    v["from"] = json!(" ");
    assert_eq!(answer(&v.to_string(), TOKEN, &fake), refused);
    assert!(fake.calls.borrow().is_empty());
    // Listing machines and projects names no thread and needs none.
    let list = json!({ "ask": "machines", "token": TOKEN }).to_string();
    assert_eq!(
        answer(&list, TOKEN, &fake),
        json!({ "ok": { "machines": [] } })
    );
}

// ---- the machines --on takes ----

fn machine(name: &str, paired: bool) -> Machine {
    Machine {
        name: name.into(),
        url: format!("https://{name}.example.ts.net:7443"),
        paired,
    }
}

#[test]
fn an_unknown_machine_is_refused_with_the_names_it_takes() {
    let list = [
        machine("pc", true),
        machine("studio", true),
        machine("old", false),
    ];
    assert_eq!(pick(&list, "PC", "mac").unwrap().name, "pc");
    assert_eq!(
        pick(&list, "pcc", "mac").unwrap_err(),
        "No machine called pcc. Machines: pc, studio."
    );
    assert_eq!(
        pick(&list, "old", "mac").unwrap_err(),
        "old isn't paired with mac: pair it in Settings › Machines."
    );
    assert_eq!(
        pick(&list, "Mac", "mac").unwrap_err(),
        "mac is this machine: start a thread here with nebula spawn."
    );
    assert_eq!(
        pick(&[machine("old", false)], "pc", "mac").unwrap_err(),
        "No machine called pc, and none is paired yet: pair one in Settings › Machines."
    );
}

#[test]
fn the_machines_are_settings_list_then_a_serves_peers_each_once() {
    let prefs = json!({ "machineList": [
        { "name": "pc", "url": "https://pc.example.ts.net:7443", "device": "d1" },
        { "name": "bad", "url": "file:///etc" },
        { "name": "studio", "url": "https://studio.example.ts.net:7443" },
    ] });
    let peers = [
        Peer {
            name: "PC".into(),
            url: "https://other.example.ts.net".into(),
        },
        Peer {
            name: "mac".into(),
            url: "https://mac.example.ts.net:7443".into(),
        },
    ];
    let got: Vec<(String, String)> = listed(&prefs, &peers)
        .into_iter()
        .map(|p| (p.name, p.url))
        .collect();
    assert_eq!(
        got,
        [
            (
                "pc".to_string(),
                "https://pc.example.ts.net:7443".to_string()
            ),
            ("studio".into(), "https://studio.example.ts.net:7443".into()),
            ("mac".into(), "https://mac.example.ts.net:7443".into()),
        ]
    );
    // An older build's text, when there's no list.
    let old = json!({ "machines": "pc=https://pc.example.ts.net:7443, nonsense" });
    let got: Vec<String> = listed(&old, &[]).into_iter().map(|p| p.name).collect();
    assert_eq!(got, ["pc"]);
}

// ---- the guard, asked again at the endpoint ----

fn scope(id: &str, kind: Kind, project: &str) -> Scope {
    Scope {
        id: id.into(),
        name: id.into(),
        kind,
        project: format!("p-{project}"),
        project_name: project.into(),
        roots: vec![format!("/Users/me/code/{project}")],
        worktree: "w1".into(),
        worktree_path: format!("/Users/me/code/{project}"),
        level: Some(3),
        notes: None,
        guarded: true,
    }
}

#[test]
fn the_endpoint_asks_the_guard_as_for_a_spawn_and_refuses_what_it_refuses() {
    let mut loose = scope("t2", Kind::Task, "shop");
    loose.guarded = false;
    let scopes = Scopes {
        agents: vec![
            scope("t1", Kind::Task, "shop"),
            scope("lead", Kind::Lead, "shop"),
            scope("top", Kind::Top, "home"),
            loose,
        ],
    };
    let home = Path::new("/Users/me");
    assert_eq!(allowed(&scopes, Some("t1"), "shop", home), Ok(()));
    assert_eq!(allowed(&scopes, Some("t1"), "SHOP", home), Ok(()));
    assert_eq!(
        allowed(&scopes, Some("t1"), "billing", home),
        Err("Observatory: Leaving shop: `observatory spawn --project billing` would start a thread outside shop. For work outside this thread's project, ask the top lead: nebula ask Lead \"<what you need>\".".into())
    );
    assert_eq!(
        allowed(&scopes, Some("lead"), "shop", home),
        Err("Observatory: A lead doesn't run `observatory spawn`: Observatory starts and sends for it, within its level. Write an action line instead.".into())
    );
    assert_eq!(allowed(&scopes, Some("top"), "billing", home), Ok(()));
    // Its card's "Keep threads to this project" off, or a thread the guard
    // doesn't know: let through, as the hook lets them through.
    assert_eq!(allowed(&scopes, Some("t2"), "billing", home), Ok(()));
    assert_eq!(allowed(&scopes, Some("stranger"), "billing", home), Ok(()));
    assert_eq!(allowed(&scopes, None, "billing", home), Ok(()));
    // A project name can't smuggle a second command past it.
    assert!(allowed(
        &scopes,
        Some("t1"),
        "shop; nebula spawn --project billing x",
        home
    )
    .is_err());
}

// ---- a thread's token ----

#[test]
fn the_token_is_made_once_readable_only_by_this_user() {
    let dir = temp("token");
    let first = token_in(&dir).unwrap();
    assert_eq!(first.len(), 32);
    assert!(first.chars().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(token_in(&dir).unwrap(), first);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dir.join("agent-token"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    // One cut short is replaced.
    std::fs::write(dir.join("agent-token"), "abc").unwrap();
    let again = token_in(&dir).unwrap();
    assert_eq!(again.len(), 32);
    assert_ne!(again, first);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_hook_hands_a_thread_the_token_through_its_env_file_only() {
    assert_eq!(
        hook_command("/Apps/Observatory.app/Contents/MacOS/observatory"),
        "[ -n \"$NEBULA_AGENT_ID\" ] && [ -n \"$CLAUDE_ENV_FILE\" ] || exit 0; '/Apps/Observatory.app/Contents/MacOS/observatory' --agent-env >> \"$CLAUDE_ENV_FILE\" 2>/dev/null; exit 0"
    );
    assert_eq!(
        exports("t0k'n", Path::new("/Users/me/.config/observatory/bin")),
        "export OBSERVATORY_AGENT_TOKEN='t0k'\\''n'\nexport PATH='/Users/me/.config/observatory/bin':\"$PATH\"\n"
    );
    // Run as Claude Code runs it: the lines land in the env file, and a
    // shell that reads it has the token and finds the command.
    let dir = temp("envfile");
    let env_file = dir.join("env.sh");
    let bin = dir.join("bin");
    install_script(&bin, Path::new("/bin/echo")).unwrap();
    std::fs::write(&env_file, exports(TOKEN, &bin)).unwrap();
    let out = std::process::Command::new("sh")
        .arg("-c")
        .arg(format!(
            ". '{}'; printf '%s ' \"$OBSERVATORY_AGENT_TOKEN\"; observatory spawn --on pc",
            env_file.display()
        ))
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        format!("{TOKEN} spawn --on pc\n")
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_hook_joins_the_worktrees_settings_without_the_token_or_touching_others() {
    let theirs = json!({ "hooks": { "SessionStart": [{ "_nebulaManaged": true, "hooks": [] }], "Stop": [{ "x": 1 }] }, "env": { "A": "1" } });
    let Value::Object(map) = theirs.clone() else {
        panic!()
    };
    let got = with_hook(map, "app", Some("cmd")).unwrap();
    assert_eq!(
        Value::Object(got.clone()),
        json!({ "hooks": {
            "SessionStart": [
                { "_nebulaManaged": true, "hooks": [] },
                { "_observatoryAgentEnv": "app", "hooks": [{ "type": "command", "command": "cmd", "timeout": 5 }] },
            ],
            "Stop": [{ "x": 1 }],
        }, "env": { "A": "1" } })
    );
    // Again changes nothing; taken out, the file is as it was.
    assert_eq!(with_hook(got.clone(), "app", Some("cmd")).unwrap(), got);
    assert_eq!(Value::Object(with_hook(got, "app", None).unwrap()), theirs);
    assert_eq!(with_hook(Map::new(), "app", None).unwrap(), Map::new());

    let dir = temp("sync");
    let wt = dir.join("shop");
    std::fs::create_dir_all(&wt).unwrap();
    let gone = dir.join("gone").to_string_lossy().to_string();
    sync(
        &[wt.to_string_lossy().to_string(), gone.clone()],
        "dev",
        "/x/observatory",
    );
    let text = std::fs::read_to_string(wt.join(".claude/settings.local.json")).unwrap();
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        v["hooks"]["SessionStart"][0]["hooks"][0]["command"],
        json!(hook_command("/x/observatory"))
    );
    assert!(!text.contains(TOKEN_VAR));
    assert!(!Path::new(&gone).exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_command_script_runs_this_binary_and_is_rewritten_only_when_it_moved() {
    let dir = temp("script");
    install_script(&dir, Path::new("/Apps/O b.app/observatory")).unwrap();
    let path = dir.join("observatory");
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "#!/bin/sh\n# Observatory's command for its threads: observatory team, spawn, machines, projects, and observatory heavy.\nexec '/Apps/O b.app/observatory' \"$@\"\n"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o755
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn tokens_compare_whole() {
    assert!(same_token(TOKEN, TOKEN));
    assert!(!same_token(TOKEN, &TOKEN[..31]));
    assert!(!same_token("", TOKEN));
    assert!(!same_token("0123456789abcdef0123456789abcdeF", TOKEN));
}
