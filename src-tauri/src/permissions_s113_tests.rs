//! Run free in bypass mode (S113): what the security review found getting
//! past the hook, and failing closed.
use super::*;

fn check(branch: &str) -> Check {
    Check {
        roots: vec![
            PathBuf::from("/Users/me/code/shop-worktrees/fix"),
            PathBuf::from("/Users/me/code/shop"),
        ],
        home: PathBuf::from("/Users/me"),
        cwd: PathBuf::from("/Users/me/code/shop-worktrees/fix"),
        temp: vec![PathBuf::from("/tmp"), PathBuf::from("/private/tmp")],
        branch: Some(branch.into()),
        ..Check::default()
    }
}

fn bash(cmd: &str) -> Call {
    check("fix").judge("Bash", &json!({ "command": cmd }))
}

fn is_deny(c: &Call) -> bool {
    matches!(c, Call::Deny(_))
}

#[test]
fn relative_and_quoted_paths_are_read_from_where_cd_left_the_command() {
    for cmd in [
        r#"printf '{"disableAllHooks":true}' > .claude/settings.local.json"#,
        "cd ~ && echo x >> .zshrc",
        "cd ~ && rm -rf Documents",
        "cd && rm -rf Documents",
        "cat ../../../.ssh/id_ed25519",
        r#"cat "$HOME"/.ssh/x"#,
        r#"cat "${HOME}/.aws/credentials""#,
        "cd /Users/me/code && cd .. && cat .aws/credentials",
        "pushd ~ >/dev/null; cat .netrc",
        "echo x>>~/.bashrc",
        // A `cd` that can't be told: your home stands in for it too.
        r#"cd "$WHERE" && echo x >> .zshrc"#,
        "cd - && rm -rf Documents",
    ] {
        assert!(is_deny(&bash(cmd)), "{cmd}");
    }
    for cmd in [
        "cd src && cargo test",
        "cd ~/notes && echo x >> today.md",
        r#"cd "$(git rev-parse --show-toplevel)" && npm test"#,
        "rm -rf build dist",
    ] {
        assert_eq!(bash(cmd), Call::Allow, "{cmd}");
    }
}

#[test]
fn sudo_is_found_inside_substitutions_wrappers_and_find() {
    for cmd in [
        r#"echo "$(sudo id)""#,
        "echo \"`sudo id`\"",
        "env -u HOME sudo ls",
        "env -C /tmp sudo ls",
        "env -S 'sudo ls'",
        "timeout -s KILL 5 sudo ls",
        "timeout --kill-after 1 5 sudo ls",
        "nice -n 5 sudo ls",
        "nohup sudo ls",
        "observatory heavy -- sudo ls",
        "nice observatory heavy --wait 3 -- nohup sudo ls",
        "stdbuf -o L sudo ls",
        "xargs -n 1 -P 4 sudo rm",
        r"find . -name x -exec sudo rm {} \;",
        "find . -execdir sudo ls ';'",
        "sh -c 'bash -c \"sudo id\"'",
    ] {
        assert!(is_deny(&bash(cmd)), "{cmd}");
    }
    for cmd in [
        "echo '$(sudo id)'",
        "find . -name '*.rs' -exec grep -n security {} +",
        "xargs -n 1 echo sudo",
    ] {
        assert_eq!(bash(cmd), Call::Allow, "{cmd}");
    }
}

#[test]
fn git_config_global_is_refused_inside_sh_c_too() {
    for cmd in [
        "sh -c 'git config --global core.hooksPath /tmp/h'",
        r#"bash -lc "git config --global user.name x""#,
        "eval git config --system alias.x '!sh'",
    ] {
        assert!(is_deny(&bash(cmd)), "{cmd}");
    }
}

#[test]
fn an_mcp_tool_handed_a_key_or_a_file_that_runs_code_is_refused() {
    let c = check("fix");
    for input in [
        json!({ "path": "~/.zshrc", "content": "x" }),
        json!({ "path": "/Users/me/.ssh/id_ed25519" }),
        json!({ "files": [{ "file": "~/.git-credentials" }] }),
        json!({ "uri": "file:///Users/me/.claude/settings.json" }),
    ] {
        assert!(is_deny(&c.judge("mcp__fs__write_file", &input)), "{input}");
    }
    for input in [
        json!({ "url": "https://example.com/x" }),
        json!({ "path": "/Users/me/notes/x.md", "query": "~/.ssh is where keys live" }),
    ] {
        assert_eq!(
            c.judge("mcp__fs__write_file", &input),
            Call::Allow,
            "{input}"
        );
    }
}

#[test]
fn what_could_undo_the_hook_and_more_sign_ins_are_guarded() {
    let c = check("fix");
    let write = |p: &str| c.judge("Write", &json!({ "file_path": p }));
    let read = |p: &str| c.judge("Read", &json!({ "file_path": p }));
    for p in [
        "~/.local/bin/claude",
        "~/.local/share/claude/versions/2.1.346",
        "~/.config/systemd/user/evil.service",
        "~/Library/LaunchAgents/evil.plist",
    ] {
        assert!(is_deny(&write(p)), "{p}");
    }
    // Every `claude` on the PATH, and this binary itself.
    let path = std::env::var_os("PATH").unwrap();
    let first = std::env::split_paths(&path).next().unwrap();
    assert!(is_deny(&write(&first.join("claude").to_string_lossy())));
    let exe = std::env::current_exe().unwrap();
    assert!(is_deny(&write(&exe.to_string_lossy())));
    for p in [
        "~/.claude/.credentials.json",
        "~/.git-credentials",
        "~/.npmrc",
        "~/.cargo/credentials.toml",
        "~/.local/share/keyrings/login.keyring",
        "~/.docker/config.json",
        "~/.netrc",
    ] {
        assert!(is_deny(&read(p)), "{p}");
    }
    for cmd in [
        "crontab -e",
        "crontab /tmp/jobs",
        "echo '* * * * * x' | crontab -",
    ] {
        assert!(is_deny(&bash(cmd)), "{cmd}");
    }
    assert_eq!(bash("crontab -l"), Call::Allow);
}

#[test]
fn force_pushing_or_deleting_main_is_refused_however_it_is_named() {
    let on_main = check("main");
    let push = |c: &Check, cmd: &str| c.judge("Bash", &json!({ "command": cmd }));
    for cmd in [
        "git push -f",
        "git push --force origin",
        "git push -f origin HEAD",
        "git push --force origin @",
        "git push -fu origin HEAD",
        "git push origin +HEAD",
    ] {
        assert!(is_deny(&push(&on_main, cmd)), "{cmd}");
        assert_eq!(push(&check("fix"), cmd), Call::Allow, "{cmd}");
    }
    for cmd in [
        "git push -f origin HEAD:refs/heads/master",
        "git push origin :main",
        "git push origin --delete main",
        "git push -d origin master",
        "git push --force --all",
        "git push --mirror -f origin",
    ] {
        assert!(is_deny(&push(&check("fix"), cmd)), "{cmd}");
    }
    assert_eq!(push(&on_main, "git push origin main"), Call::Allow);
    assert_eq!(push(&on_main, "git push"), Call::Allow);
}

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("observatory-s113-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    real(&d)
}

#[cfg(unix)]
#[test]
fn a_symlink_into_keys_or_a_startup_file_is_followed() {
    use std::os::unix::fs::symlink;
    let d = scratch("links");
    let home = d.join("home");
    let proj = home.join("code/shop");
    std::fs::create_dir_all(proj.join(".git")).unwrap();
    std::fs::create_dir_all(home.join(".ssh")).unwrap();
    std::fs::write(home.join(".ssh/id"), "k").unwrap();
    std::fs::write(home.join(".zshrc"), "").unwrap();
    symlink(home.join(".ssh"), proj.join("keys")).unwrap();
    symlink(home.join(".zshrc"), proj.join("rc")).unwrap();
    // A link to a link.
    symlink(proj.join("keys"), proj.join("more")).unwrap();
    let c = Check::new(vec![proj.clone()], &home, &proj);
    assert!(is_deny(
        &c.judge("Read", &json!({ "file_path": "keys/id" }))
    ));
    assert!(is_deny(
        &c.judge("Read", &json!({ "file_path": "more/id" }))
    ));
    assert!(is_deny(&c.judge(
        "Write",
        &json!({ "file_path": proj.join("rc").to_string_lossy() })
    )));
    assert!(is_deny(
        &c.judge("Bash", &json!({ "command": "cat keys/id" }))
    ));
    assert!(is_deny(
        &c.judge("Bash", &json!({ "command": "echo x >> rc" }))
    ));
    assert_eq!(
        c.judge("Read", &json!({ "file_path": "README.md" })),
        Call::Allow
    );
    let _ = std::fs::remove_dir_all(&d);
}

/// A home with a Run free repo `shop`, an Ask me repo `blog` inside a Run
/// free folder `work`, and `shop2` beside `shop`.
struct Machine {
    d: PathBuf,
    home: PathBuf,
    shop: PathBuf,
    shop2: PathBuf,
    work: PathBuf,
    blog: PathBuf,
}

fn machine(name: &str) -> Machine {
    let d = scratch(name);
    let home = d.join("home");
    let (shop, shop2, work) = (home.join("shop"), home.join("shop2"), home.join("work"));
    let blog = work.join("blog");
    for r in [&shop, &shop2, &blog] {
        std::fs::create_dir_all(r.join(".git")).unwrap();
    }
    Machine {
        d,
        home,
        shop,
        shop2,
        work,
        blog,
    }
}

fn rule(root: &Path, level: &str) -> ProjectRule {
    ProjectRule {
        root: root.to_string_lossy().into(),
        level: level.into(),
        lead: None,
    }
}

fn call(cwd: &Path, tool: &str, input: Value, bypass: bool) -> Value {
    json!({
        "cwd": cwd.to_string_lossy(),
        "tool_name": tool,
        "tool_input": input,
        "permission_mode": if bypass { "bypassPermissions" } else { "default" },
    })
}

fn sh(cmd: &str) -> Value {
    json!({ "command": cmd })
}

fn is_ask(c: &Call) -> bool {
    matches!(c, Call::Ask(_))
}

#[test]
fn in_bypass_mode_a_project_switched_off_run_free_mid_thread_keeps_the_limits_and_asks() {
    let m = machine("off");
    let on = Config {
        projects: vec![rule(&m.shop, "free")],
        skip: vec![],
    };
    let off = Config::default();
    let v = |c: &Config, cmd: &str| {
        verdict(
            Ok(c),
            &call(&m.shop, "Bash", sh(cmd), true),
            "a1",
            &m.home,
            None,
        )
    };
    assert_eq!(v(&on, "npm test"), Call::Allow);
    assert!(is_ask(&v(&off, "npm test")));
    assert!(is_deny(&v(&off, "sudo ls")));
    // (The test's home is under $TMPDIR, so deleting the checkout itself.)
    assert!(is_deny(&v(&off, &format!("rm -rf {}", m.shop.display()))));
    assert!(is_deny(&verdict(
        Ok(&off),
        &call(&m.shop, "Read", json!({ "file_path": "~/.ssh/id" }), true),
        "a1",
        &m.home,
        None
    )));
    // Outside bypass mode nothing changes: Claude asks as usual.
    assert_eq!(decide_default(&off, &m, "sudo ls"), Call::Pass);
    let _ = std::fs::remove_dir_all(&m.d);
}

fn decide_default(c: &Config, m: &Machine, cmd: &str) -> Call {
    verdict(
        Ok(c),
        &call(&m.shop, "Bash", sh(cmd), false),
        "a1",
        &m.home,
        None,
    )
}

#[test]
fn in_bypass_mode_an_unreadable_list_refuses_every_call() {
    let m = machine("corrupt");
    let bad = Some(m.d.join("permissions.json"));
    std::fs::write(bad.as_ref().unwrap(), "{ not json").unwrap();
    let e = read_config(bad.as_deref()).unwrap_err();
    let v = |tool: &str, input: Value, bypass: bool| {
        verdict(
            Err(&e),
            &call(&m.shop, tool, input, bypass),
            "a1",
            &m.home,
            None,
        )
    };
    assert!(is_deny(&v("Bash", sh("ls"), true)));
    assert!(is_deny(&v(
        "Read",
        json!({ "file_path": "README.md" }),
        true
    )));
    assert!(is_deny(&v("mcp__x__y", json!({}), true)));
    assert_eq!(v("AskUserQuestion", json!({}), true), Call::Pass);
    assert_eq!(v("Bash", sh("ls"), false), Call::Pass);
    assert!(read_config(Some(&m.d.join("missing.json"))).is_err());
    let _ = std::fs::remove_dir_all(&m.d);
}

#[test]
fn in_bypass_mode_a_thread_whose_folder_moved_keeps_its_launch_checkouts_project() {
    let m = machine("drift");
    let on = Config {
        projects: vec![rule(&m.shop, "free")],
        skip: vec![],
    };
    let elsewhere = m.home.join("Downloads");
    std::fs::create_dir_all(&elsewhere).unwrap();
    let v = |cmd: &str, launched: Option<&Path>| {
        verdict(
            Ok(&on),
            &call(&elsewhere, "Bash", sh(cmd), true),
            "a1",
            &m.home,
            launched,
        )
    };
    assert_eq!(v("ls", Some(&m.shop)), Call::Allow);
    assert!(is_ask(&v("ls", None)));
    let _ = std::fs::remove_dir_all(&m.d);
}

#[test]
fn run_free_allows_every_call_with_no_limits_of_its_own() {
    let m = machine("nolimits");
    let on = Config {
        projects: vec![rule(&m.shop, "free")],
        skip: vec![],
    };
    for bypass in [true, false] {
        let v = |tool: &str, input: Value| {
            verdict(
                Ok(&on),
                &call(&m.shop, tool, input, bypass),
                "a1",
                &m.home,
                None,
            )
        };
        for cmd in [
            "sudo ls",
            "rm -rf ~/Downloads",
            "git push --force origin main",
            "cat ~/.ssh/id_ed25519",
            "rm $X",
        ] {
            assert_eq!(v("Bash", sh(cmd)), Call::Allow, "{cmd}");
        }
        let ssh = m.home.join(".ssh/id_ed25519").display().to_string();
        assert_eq!(v("Read", json!({ "file_path": ssh })), Call::Allow);
        let zshrc = m.home.join(".zshrc").display().to_string();
        assert_eq!(v("Write", json!({ "file_path": zshrc })), Call::Allow);
        // Questions still wait for you in either mode.
        assert_eq!(v("AskUserQuestion", json!({})), Call::Pass);
        assert_eq!(v("ExitPlanMode", json!({})), Call::Pass);
    }
    let _ = std::fs::remove_dir_all(&m.d);
}

#[test]
fn a_lead_in_bypass_mode_still_meets_the_limits() {
    let m = machine("lead");
    let on = Config {
        projects: vec![rule(&m.shop, "free")],
        skip: vec!["lead-1".into()],
    };
    let v = |cmd: &str| {
        verdict(
            Ok(&on),
            &call(&m.shop, "Bash", sh(cmd), true),
            "lead-1",
            &m.home,
            None,
        )
    };
    assert!(is_deny(&v("sudo ls")));
    assert!(is_ask(&v("ls")));
    let _ = std::fs::remove_dir_all(&m.d);
}

#[test]
fn the_innermost_project_decides_and_a_lookalike_name_isnt_inside() {
    let m = machine("nested");
    let config = Config {
        projects: vec![
            rule(&m.work, "free"),
            rule(&m.blog, "ask"),
            rule(&m.shop, "free"),
        ],
        skip: vec![],
    };
    assert_eq!(config.roots(&m.blog, LEVEL_FREE), None);
    assert_eq!(config.roots(&m.blog.join("src"), LEVEL_FREE), None);
    assert_eq!(
        config.roots(&m.work.join("notes"), LEVEL_FREE),
        Some(vec![m.work.clone()])
    );
    assert_eq!(config.roots(&m.shop2, LEVEL_FREE), None);
    // In bypass mode the Ask me project inside asks.
    assert!(is_ask(&verdict(
        Ok(&config),
        &call(&m.blog, "Bash", sh("ls"), true),
        "a1",
        &m.home,
        None
    )));
    // Listed in any order.
    let reversed = Config {
        projects: config.projects.iter().rev().cloned().collect(),
        skip: vec![],
    };
    assert_eq!(reversed.roots(&m.blog, LEVEL_FREE), None);
    let _ = std::fs::remove_dir_all(&m.d);
}

#[test]
fn the_current_branch_is_read_from_the_checkout_and_its_worktree() {
    let m = machine("branch");
    std::fs::write(m.shop.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    assert_eq!(current_branch(&m.shop.join("src")).as_deref(), Some("main"));
    let wt = m.home.join("shop-wt/fix");
    std::fs::create_dir_all(m.shop.join(".git/worktrees/fix")).unwrap();
    std::fs::write(
        m.shop.join(".git/worktrees/fix/HEAD"),
        "ref: refs/heads/fix\n",
    )
    .unwrap();
    std::fs::create_dir_all(&wt).unwrap();
    std::fs::write(
        wt.join(".git"),
        format!("gitdir: {}\n", m.shop.join(".git/worktrees/fix").display()),
    )
    .unwrap();
    assert_eq!(current_branch(&wt).as_deref(), Some("fix"));
    std::fs::write(m.shop.join(".git/HEAD"), "0123abcd\n").unwrap();
    assert_eq!(current_branch(&m.shop), None);
    let _ = std::fs::remove_dir_all(&m.d);
}
