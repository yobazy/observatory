//! The lead guard's tests (S31): what a lead and the top lead may read, write
//! and run. The task guard's are in `scope_guard.rs`.

use super::tests::{is_ask, is_deny};
use super::*;

fn guard(level: u8) -> Guard {
    Guard {
        roots: vec![
            PathBuf::from("/Users/me/code/shop"),
            PathBuf::from("/Users/me/code/shop-worktrees"),
        ],
        notes: PathBuf::from("/Users/me/.config/observatory/leads"),
        level,
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me/code/shop"),
        top: false,
    }
}

fn bash(g: &Guard, cmd: &str) -> Verdict {
    g.judge("Bash", &json!({ "command": cmd }))
}

#[test]
fn reads_inside_the_project_and_notes_but_asks_elsewhere() {
    let g = guard(3);
    assert_eq!(
        g.judge(
            "Read",
            &json!({ "file_path": "/Users/me/code/shop/README.md" })
        ),
        Verdict::Allow
    );
    assert_eq!(
        g.judge("Read", &json!({ "file_path": "src/app.ts" })),
        Verdict::Allow
    );
    assert_eq!(
        g.judge(
            "Read",
            &json!({ "file_path": "/Users/me/code/shop-worktrees/fix/a.ts" })
        ),
        Verdict::Allow
    );
    assert_eq!(
        g.judge(
            "Read",
            &json!({ "file_path": "~/.config/observatory/leads/shop.md" })
        ),
        Verdict::Allow
    );
    assert_eq!(g.judge("Grep", &json!({ "pattern": "x" })), Verdict::Allow);
    assert!(is_ask(&g.judge(
        "Read",
        &json!({ "file_path": "/Users/me/code/billing/.env" })
    )));
    assert!(is_ask(
        &g.judge("Read", &json!({ "file_path": "../billing/README.md" }))
    ));
    assert!(is_ask(
        &g.judge("Glob", &json!({ "path": "/Users/me/code" }))
    ));
    assert!(is_deny(&g.judge(
        "Read",
        &json!({ "file_path": "~/Library/Keychains/login.keychain-db" })
    )));
}

#[test]
fn writes_only_its_notes() {
    let g = guard(4);
    assert_eq!(
        g.judge(
            "Write",
            &json!({ "file_path": "/Users/me/.config/observatory/leads/shop.md" })
        ),
        Verdict::Allow
    );
    assert!(is_deny(&g.judge(
        "Edit",
        &json!({ "file_path": "/Users/me/code/shop/src/app.ts" })
    )));
    assert!(is_deny(&g.judge(
        "Write",
        &json!({ "file_path": "/Users/me/code/billing/x" })
    )));
    assert!(is_deny(&g.judge(
        "Write",
        &json!({ "file_path": "/Users/me/.config/observatory/leads/../../../.zshrc" })
    )));
}

#[test]
fn shell_commands_that_act_for_it_are_refused() {
    let g = guard(4);
    for cmd in [
        "nebula spawn \"fix it\"",
        "cd /Users/me/code/shop && nebula send a1 hi",
        "/opt/homebrew/bin/nebula worktree x",
        "git push origin main",
        "git -C . commit -m x",
        "gh pr merge 12 --squash",
        "gh release create v1",
    ] {
        assert!(is_deny(&bash(&g, cmd)), "{cmd}");
    }
    for cmd in [
        "nebula ask lead-billing \"what's the API?\"",
        "nebula sessions --json",
        "git status",
        "git log --oneline -5",
        "gh pr view 12",
        "ls -la",
        "cat README.md > /dev/null",
    ] {
        assert_eq!(bash(&g, cmd), Verdict::Allow, "{cmd}");
    }
}

#[test]
fn shell_paths_outside_the_project_ask_and_library_is_refused() {
    let g = guard(3);
    assert!(is_ask(&bash(&g, "cat /Users/me/code/billing/.env")));
    assert!(is_ask(&bash(&g, "cd ~/Documents && ls")));
    assert!(is_deny(&bash(&g, "ls ~/Library/Application\\ Support")));
    assert!(is_deny(&bash(
        &g,
        "cat \"$HOME/Library/Preferences/x.plist\""
    )));
    assert_eq!(
        bash(&g, "cat ~/.config/observatory/leads/shop.md"),
        Verdict::Allow
    );
    assert_eq!(bash(&g, "ls /Users/me/code/shop-worktrees"), Verdict::Allow);
    assert_eq!(bash(&g, "echo hi > /tmp/x"), Verdict::Allow);
}

#[test]
fn links_are_refused_at_watch_and_need_a_sender_above_it() {
    let link = "open \"observatory://new-task?project=shop&prompt=x&from=$NEBULA_AGENT_ID\"";
    assert!(is_deny(&bash(&guard(1), link)));
    assert_eq!(bash(&guard(2), link), Verdict::Allow);
    assert!(is_deny(&bash(
        &guard(2),
        "open \"observatory://new-task?project=shop&prompt=x\""
    )));
}

#[test]
fn other_tools_pass_and_allow_prints_nothing() {
    let g = guard(1);
    assert_eq!(
        g.judge("WebSearch", &json!({ "query": "x" })),
        Verdict::Allow
    );
    assert_eq!(hook_output(&Verdict::Allow), None);
    let out = hook_output(&Verdict::Deny("no".into())).unwrap();
    assert_eq!(out["hookSpecificOutput"]["permissionDecision"], "deny");
    assert_eq!(out["hookSpecificOutput"]["hookEventName"], "PreToolUse");
}

#[test]
fn the_hook_group_replaces_its_own_and_keeps_everyone_elses() {
    let theirs = json!({ "_nebulaManaged": true, "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "curl x" }] });
    let s31 = json!({ "_observatoryLead": true, "matcher": "*", "hooks": [{ "type": "command", "command": "old guard" }] });
    let dev = json!({ "_observatoryScope": "dev", "matcher": "*", "hooks": [{ "type": "command", "command": "dev guard" }] });
    let start = json!({ "permissions": { "allow": ["Bash(ls)"] }, "hooks": { "PreToolUse": [theirs.clone(), s31, dev.clone()], "Stop": [] } });
    let once = with_hook(start.as_object().unwrap().clone(), "app", Some("guard 1")).unwrap();
    let twice = with_hook(once, "app", Some("guard 2")).unwrap();
    let pre = twice["hooks"]["PreToolUse"].as_array().unwrap();
    assert_eq!(pre.len(), 3);
    assert_eq!(pre[0], theirs);
    assert_eq!(pre[1], dev);
    assert_eq!(pre[2]["hooks"][0]["command"], "guard 2");
    assert_eq!(pre[2]["_observatoryScope"], "app");
    assert_eq!(twice["permissions"]["allow"][0], "Bash(ls)");
    assert_eq!(twice["hooks"]["Stop"], json!([]));
    let gone = with_hook(twice, "app", None).unwrap();
    assert_eq!(
        gone["hooks"]["PreToolUse"].as_array().unwrap(),
        &vec![theirs, dev]
    );
    let empty = with_hook(Map::new(), "app", Some("g")).unwrap();
    assert!(with_hook(empty, "app", None).unwrap().is_empty());
}

#[test]
fn the_hook_command_is_inert_for_other_sessions_and_asks_when_it_cannot_run() {
    let cmd = hook_command(
        "/Apps/Obs.app/Contents/MacOS/observatory",
        "/Users/me/it's/scopes.json",
    );
    assert!(cmd.starts_with("[ -n \"$NEBULA_AGENT_ID\" ] || exit 0;"));
    assert!(cmd.contains("--scope-guard"));
    assert!(cmd.contains(r"--scopes '/Users/me/it'\''s/scopes.json'"));
    assert!(cmd.contains("\"permissionDecision\":\"ask\""));
    let run = |agent: Option<&str>| {
        let mut c = std::process::Command::new("sh");
        c.arg("-c")
            .arg(hook_command("/nonexistent/observatory", "/x/scopes.json"))
            .env_remove("NEBULA_AGENT_ID");
        if let Some(a) = agent {
            c.env("NEBULA_AGENT_ID", a);
        }
        c.output().unwrap()
    };
    let out = run(None);
    assert!(out.status.success() && out.stdout.is_empty());
    let out = run(Some("a1"));
    let printed: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(printed["hookSpecificOutput"]["permissionDecision"], "ask");
}

#[test]
fn long_foreground_commands_are_refused_so_the_lead_stays_reachable() {
    let g = guard(3);
    let call = |input| g.judge("Bash", &input);
    assert!(is_deny(&call(
        json!({ "command": "for b in $(git branch); do ./integ.sh $b; done", "timeout": 600000 })
    )));
    // Claude Code's default, a nebula ask's wait and the background all fit.
    assert_eq!(call(json!({ "command": "git status" })), Verdict::Allow);
    assert_eq!(
        call(json!({ "command": "nebula ask Lead \"x\" --timeout 120", "timeout": 150000 })),
        Verdict::Allow
    );
    assert_eq!(
        call(json!({ "command": "npm test", "timeout": 600000, "run_in_background": true })),
        Verdict::Allow
    );
}
