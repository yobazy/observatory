use super::*;
use crate::permissions::ProjectRule;

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("observatory-rfl-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    real(&d)
}

fn args(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().unwrap().clone()
}

/// A repo at `d/shop` with a worktree at `d/shop-wt/fix`, as git lays them out.
fn repo_with_worktree(d: &Path) -> (PathBuf, PathBuf) {
    let main = d.join("shop");
    let wt = d.join("shop-wt/fix");
    std::fs::create_dir_all(main.join(".git/worktrees/fix")).unwrap();
    std::fs::create_dir_all(&wt).unwrap();
    std::fs::write(
        wt.join(".git"),
        format!("gitdir: {}\n", main.join(".git/worktrees/fix").display()),
    )
    .unwrap();
    std::fs::write(
        main.join(".git/worktrees/fix/gitdir"),
        format!("{}\n", wt.join(".git").display()),
    )
    .unwrap();
    (main, wt)
}

#[test]
fn a_run_free_projects_claude_threads_start_in_bypass_mode_and_the_rest_as_before() {
    let d = scratch("bypass");
    let (main, wt) = repo_with_worktree(&d);
    let other = d.join("blog");
    std::fs::create_dir_all(other.join(".git")).unwrap();
    let config = Config {
        projects: vec![
            ProjectRule {
                root: main.to_string_lossy().into(),
                level: "free".into(),
            },
            ProjectRule {
                root: other.to_string_lossy().into(),
                level: "review".into(),
            },
        ],
        skip: vec!["lead-1".into()],
    };
    // nebula's launch shapes: fresh, resumed, with a model and guidance.
    let fresh = args(&[]);
    let resumed = args(&[
        "--resume",
        "sid",
        "--model",
        "opus",
        "--append-system-prompt",
        "x",
    ]);
    let prompted = args(&["--append-system-prompt", "x", "--", "fix the build"]);
    for a in [&fresh, &resumed, &prompted] {
        assert!(bypass(&config, &main, "a1", a), "{a:?}");
        assert!(bypass(&config, &wt, "a1", a), "{a:?}");
        assert!(bypass(&config, &main.join("src"), "", a), "{a:?}");
    }
    // Another project's level, a lead, and starts that aren't a thread.
    assert!(!bypass(&config, &other, "a1", &resumed));
    assert!(!bypass(&config, &d, "a1", &fresh));
    assert!(!bypass(&config, &main, "lead-1", &resumed));
    assert!(!bypass(&config, &main, "a1", &args(&["agents", "--json"])));
    assert!(!bypass(&config, &main, "a1", &args(&["--cloud=fix it"])));
    assert!(!bypass(
        &config,
        &main,
        "a1",
        &args(&["--permission-mode", "plan"])
    ));
    // A prompt that reads like a flag is the prompt.
    assert!(bypass(
        &config,
        &main,
        "a1",
        &args(&["--", "--cloud is broken"])
    ));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_launcher_goes_into_nebulas_local_settings_and_comes_out_leaving_the_rest() {
    let l = "/cfg/observatory/run-free-claude";
    let shared = obj(json!({
        "default_agent": "claude",
        "harnesses": { "codex": { "enabled": false } }
    }));
    let local = obj(json!({ "theme": "dark" }));

    // In: the shared harnesses are carried into the local layer with it.
    let with = with_launcher(local.clone(), &shared, Some(l))
        .unwrap()
        .unwrap();
    assert_eq!(
        Value::Object(with.clone()),
        json!({
            "theme": "dark",
            "harnesses": { "codex": { "enabled": false }, "claude": { "program": l } }
        })
    );
    // Again: nothing to write.
    assert_eq!(with_launcher(with.clone(), &shared, Some(l)).unwrap(), None);
    // Out: the local layer is as it was.
    assert_eq!(with_launcher(with, &shared, None).unwrap().unwrap(), local);
    // Nothing of ours there: nothing to write.
    assert_eq!(with_launcher(local.clone(), &shared, None).unwrap(), None);

    // A local harness setting of your own stays, around the launcher.
    let own = obj(json!({ "harnesses": { "claude": { "model_default": "opus" } } }));
    let with = with_launcher(own.clone(), &Map::new(), Some(l))
        .unwrap()
        .unwrap();
    assert_eq!(with["harnesses"]["claude"]["model_default"], "opus");
    assert_eq!(with["harnesses"]["claude"]["program"], l);
    assert_eq!(
        with_launcher(with, &Map::new(), None).unwrap().unwrap(),
        own
    );

    // Another build's launcher is taken over, and taken out.
    let dev = obj(
        json!({ "harnesses": { "claude": { "program": "/cfg/observatory/dev/run-free-claude" } } }),
    );
    let with = with_launcher(dev.clone(), &Map::new(), Some(l))
        .unwrap()
        .unwrap();
    assert_eq!(with["harnesses"]["claude"]["program"], l);
    assert_eq!(
        with_launcher(dev, &Map::new(), None).unwrap().unwrap(),
        Map::new()
    );

    // A Claude program you set is left alone, in either layer.
    let yours = obj(json!({ "harnesses": { "claude": { "program": "/opt/my-claude" } } }));
    assert!(with_launcher(yours.clone(), &Map::new(), Some(l)).is_err());
    assert!(with_launcher(Map::new(), &yours, Some(l)).is_err());
    assert_eq!(with_launcher(yours, &Map::new(), None).unwrap(), None);
}

#[test]
fn the_sync_writes_the_launcher_and_points_nebula_at_it_then_takes_it_out() {
    let d = scratch("sync");
    let at = Files {
        config: d.join("obs/permissions.json"),
        claude: d.join("claude/settings.json"),
        claude_json: d.join("claude/.claude.json"),
        nebula_local: d.join("nebula/config.local.json"),
        nebula_shared: d.join("nebula/config.json"),
        exe: PathBuf::from("/opt/observatory/observatory"),
    };
    std::fs::create_dir_all(d.join("nebula")).unwrap();
    std::fs::write(&at.nebula_shared, r#"{ "default_agent": "claude" }"#).unwrap();
    std::fs::write(&at.nebula_local, r#"{ "pane_font": 13 }"#).unwrap();
    let read =
        |p: &Path| -> Value { serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap() };

    sync(&at, true).unwrap();
    let launcher = d.join("obs/run-free-claude");
    assert_eq!(
        read(&at.nebula_local),
        json!({ "pane_font": 13, "harnesses": { "claude": { "program": launcher.to_string_lossy() } } })
    );
    let text = std::fs::read_to_string(&launcher).unwrap();
    assert!(
        text.contains("exe='/opt/observatory/observatory'"),
        "{text}"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&launcher).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o755);
    }
    // The shared layer is never written.
    assert_eq!(
        read(&at.nebula_shared),
        json!({ "default_agent": "claude" })
    );

    sync(&at, false).unwrap();
    assert_eq!(read(&at.nebula_local), json!({ "pane_font": 13 }));
    let _ = std::fs::remove_dir_all(&d);
}

#[cfg(unix)]
#[test]
fn the_launcher_adds_bypass_only_when_observatory_says_so_and_falls_back_without_it() {
    let d = scratch("script");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // A `claude` that prints what it was started with.
    let fake = bin.join("claude");
    write_executable(&fake, "#!/bin/sh\necho \"$@\"\n").unwrap();
    let run = |exe: &Path| -> String {
        let launcher = d.join("run-free-claude");
        write_executable(&launcher, &script(exe, &d.join("permissions.json"))).unwrap();
        let out = std::process::Command::new(&launcher)
            .args(["--resume", "sid", "--", "it's fixed"])
            .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    };
    let yes = d.join("yes");
    write_executable(&yes, "#!/bin/sh\nexit 0\n").unwrap();
    let no = d.join("no");
    write_executable(&no, "#!/bin/sh\nexit 1\n").unwrap();
    assert_eq!(
        run(&yes),
        "--permission-mode bypassPermissions --resume sid -- it's fixed"
    );
    assert_eq!(run(&no), "--resume sid -- it's fixed");
    assert_eq!(run(&d.join("gone")), "--resume sid -- it's fixed");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_free_projects_checkouts_are_trusted_keeping_the_rest_of_claudes_config() {
    let d = scratch("trust");
    let (main, wt) = repo_with_worktree(&d);
    let home = d.join("home");
    std::fs::create_dir_all(home.join(".git")).unwrap();
    let claude_json = d.join(".claude.json");
    std::fs::write(
        &claude_json,
        r#"{ "numStartups": 4, "projects": { "/elsewhere": { "allowedTools": ["Bash"] } } }"#,
    )
    .unwrap();
    assert_eq!(checkouts(&main), vec![main.clone(), wt.clone()]);
    let rule = |root: &Path, level: &str| ProjectRule {
        root: root.to_string_lossy().into(),
        level: level.into(),
    };
    let config = Config {
        projects: vec![rule(&main, "free"), rule(&home, "free"), rule(&d, "review")],
        skip: vec![],
    };
    assert_eq!(
        trust_free(&config, &claude_json, &home),
        Vec::<String>::new()
    );
    let v: Value = serde_json::from_str(&std::fs::read_to_string(&claude_json).unwrap()).unwrap();
    let key = |p: &Path| p.to_string_lossy().into_owned();
    assert_eq!(v["numStartups"], 4);
    assert_eq!(
        v["projects"]["/elsewhere"],
        json!({ "allowedTools": ["Bash"] })
    );
    assert_eq!(v["projects"][key(&main)]["hasTrustDialogAccepted"], true);
    assert_eq!(v["projects"][key(&wt)]["hasTrustDialogAccepted"], true);
    // Never your home, and nothing for another level.
    assert!(v["projects"].get(key(&home)).is_none());
    assert!(v["projects"].get(key(&d)).is_none());
    assert_eq!(v["projects"].as_object().unwrap().len(), 3);
    let _ = std::fs::remove_dir_all(&d);
}
