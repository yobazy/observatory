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

fn rule(root: &Path, level: &str) -> ProjectRule {
    ProjectRule {
        root: root.to_string_lossy().into(),
        level: level.into(),
        lead: None,
    }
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
        projects: vec![rule(&main, "free"), rule(&other, "review")],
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
        assert_eq!(bypass(&config, &main, "a1", a), Some(main.clone()), "{a:?}");
        assert_eq!(bypass(&config, &wt, "a1", a), Some(wt.clone()), "{a:?}");
        assert_eq!(
            bypass(&config, &main.join("src"), "", a),
            Some(main.clone()),
            "{a:?}"
        );
    }
    // Another project's level, a lead, and starts that aren't a thread.
    assert_eq!(bypass(&config, &other, "a1", &resumed), None);
    assert_eq!(bypass(&config, &d, "a1", &fresh), None);
    assert_eq!(bypass(&config, &main, "lead-1", &resumed), None);
    assert_eq!(
        bypass(&config, &main, "a1", &args(&["agents", "--json"])),
        None
    );
    assert_eq!(
        bypass(&config, &main, "a1", &args(&["--cloud=fix it"])),
        None
    );
    assert_eq!(
        bypass(&config, &main, "a1", &args(&["--permission-mode", "plan"])),
        None
    );
    // A prompt that reads like a flag is the prompt.
    assert!(bypass(&config, &main, "a1", &args(&["--", "--cloud is broken"])).is_some());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_ask_me_project_inside_a_run_free_folder_and_a_lookalike_name_start_as_before() {
    let d = scratch("nested");
    let blog = d.join("blog");
    let shop = d.join("shop");
    let shop2 = d.join("shop2");
    for r in [&blog, &shop, &shop2] {
        std::fs::create_dir_all(r.join(".git")).unwrap();
    }
    // A Run free folder (Home's) with an Ask me project in it, listed after it.
    let config = Config {
        projects: vec![rule(&d, "free"), rule(&blog, "ask")],
        skip: vec![],
    };
    assert_eq!(bypass(&config, &blog, "a1", &[]), None);
    assert_eq!(bypass(&config, &blog.join("src"), "a1", &[]), None);
    assert_eq!(bypass(&config, &shop, "a1", &[]), Some(shop.clone()));
    // `/shop` never covers `/shop2`.
    let config = Config {
        projects: vec![rule(&shop, "free")],
        skip: vec![],
    };
    assert_eq!(bypass(&config, &shop2, "a1", &[]), None);
    let _ = std::fs::remove_dir_all(&d);
}

/// A program for Claude, or none.
fn claude(p: Option<&str>) -> Programs {
    p.map(|p| ("claude".to_string(), p.to_string()))
        .into_iter()
        .collect()
}

/// `with_launchers` without a kept program, as (local, base).
fn wl(
    local: Map<String, Value>,
    shared: &Map<String, Value>,
    base: Option<&Value>,
    launcher: Option<&str>,
) -> Option<(Map<String, Value>, Option<Value>)> {
    with_launchers(local, shared, base, &Programs::new(), &claude(launcher))
        .unwrap()
        .map(|l| (l.local, l.base))
}

#[test]
fn the_launcher_goes_into_nebulas_local_settings_and_comes_out_leaving_the_rest() {
    let l = "/cfg/observatory/run-free-claude";
    let shared = obj(json!({
        "default_agent": "claude",
        "harnesses": { "codex": { "enabled": false } }
    }));
    let local = obj(json!({ "theme": "dark" }));
    let copied = json!({ "codex": { "enabled": false } });

    // In: the shared harnesses are carried into the local layer with it.
    let (with, base) = wl(local.clone(), &shared, None, Some(l)).unwrap();
    assert_eq!(
        Value::Object(with.clone()),
        json!({
            "theme": "dark",
            "harnesses": { "codex": { "enabled": false }, "claude": { "program": l } }
        })
    );
    assert_eq!(base, Some(copied.clone()));
    // Again: nothing to write.
    assert_eq!(wl(with.clone(), &shared, base.as_ref(), Some(l)), None);
    // The shared ones change: the copy follows.
    let changed = obj(json!({ "harnesses": { "codex": { "enabled": true } } }));
    let (fresh, fresh_base) = wl(with.clone(), &changed, base.as_ref(), Some(l)).unwrap();
    assert_eq!(
        fresh["harnesses"],
        json!({ "codex": { "enabled": true }, "claude": { "program": l } })
    );
    assert_eq!(fresh_base, Some(json!({ "codex": { "enabled": true } })));
    // Out: the local layer is as it was.
    let (out, gone) = wl(with, &shared, base.as_ref(), None).unwrap();
    assert_eq!(out, local);
    assert_eq!(gone, None);
    // Nothing of ours there: nothing to write.
    assert_eq!(wl(local.clone(), &shared, None, None), None);

    // A change you made to the copy (in nebula's TUI) is kept, in and out.
    let mut edited = obj(
        json!({ "harnesses": { "codex": { "enabled": false }, "pi": { "enabled": false }, "claude": { "program": l } } }),
    );
    let (kept, kept_base) = wl(edited.clone(), &changed, Some(&copied), Some(l))
        .unwrap_or((edited.clone(), Some(copied.clone())));
    assert_eq!(kept["harnesses"]["pi"], json!({ "enabled": false }));
    assert_eq!(kept_base, Some(copied.clone()));
    let (out, _) = wl(kept, &changed, Some(&copied), None).unwrap();
    edited.insert(
        "harnesses".into(),
        json!({ "codex": { "enabled": false }, "pi": { "enabled": false } }),
    );
    assert_eq!(out, edited);

    // A local harness setting of your own stays, around the launcher.
    let own = obj(json!({ "harnesses": { "claude": { "model_default": "opus" } } }));
    let (with, base) = wl(own.clone(), &Map::new(), None, Some(l)).unwrap();
    assert_eq!(with["harnesses"]["claude"]["model_default"], "opus");
    assert_eq!(with["harnesses"]["claude"]["program"], l);
    assert_eq!(wl(with, &Map::new(), base.as_ref(), None).unwrap().0, own);
}

#[test]
fn a_claude_program_you_set_is_wrapped_by_the_launcher_and_put_back() {
    let l = "/cfg/observatory/run-free-claude";
    // In the local layer: kept, run by the launcher, and put back after.
    let yours = obj(
        json!({ "harnesses": { "claude": { "program": "/opt/my-claude", "model_default": "opus" } } }),
    );
    let layer = with_launchers(
        yours.clone(),
        &Map::new(),
        None,
        &claude(None),
        &claude(Some(l)),
    )
    .unwrap()
    .unwrap();
    assert_eq!(layer.local["harnesses"]["claude"]["program"], l);
    assert_eq!(layer.kept, claude(Some("/opt/my-claude")));
    assert_eq!(
        inner_program(&Map::new(), &layer.kept, "claude"),
        "/opt/my-claude"
    );
    let back = with_launchers(
        layer.local,
        &Map::new(),
        layer.base.as_ref(),
        &layer.kept,
        &claude(None),
    )
    .unwrap()
    .unwrap();
    assert_eq!(back.local, yours);
    assert_eq!(back.kept, claude(None));
    // In the shared layer: left there, and run by the launcher.
    let shared = obj(json!({ "harnesses": { "claude": { "program": "/opt/team-claude" } } }));
    let layer = with_launchers(Map::new(), &shared, None, &claude(None), &claude(Some(l)))
        .unwrap()
        .unwrap();
    assert_eq!(layer.local["harnesses"]["claude"]["program"], l);
    assert_eq!(
        inner_program(&shared, &layer.kept, "claude"),
        "/opt/team-claude"
    );
    let back = with_launchers(
        layer.local,
        &shared,
        layer.base.as_ref(),
        &layer.kept,
        &claude(None),
    )
    .unwrap()
    .unwrap();
    assert_eq!(back.local, Map::new());
    // None set: the PATH's.
    assert_eq!(
        inner_program(&Map::new(), &claude(None), "claude"),
        "claude"
    );
}

#[test]
fn codexs_launcher_stays_while_claudes_comes_and_goes() {
    let (c, x) = ("/cfg/run-free-claude", "/cfg/codex-launch");
    let codex: Programs = [("codex".to_string(), x.to_string())].into();
    let mut both = codex.clone();
    both.insert("claude".into(), c.into());
    // The shared layer names a Claude; the local one a Codex.
    let shared = obj(
        json!({ "harnesses": { "claude": { "program": "/opt/team-claude" }, "pi": { "enabled": false } } }),
    );
    let step = |l: &Layer, wanted: &Programs| {
        with_launchers(l.local.clone(), &shared, l.base.as_ref(), &l.kept, wanted).unwrap()
    };
    let start = Layer {
        local: obj(json!({ "theme": "dark" })),
        base: None,
        kept: Programs::new(),
    };
    let with = step(&start, &both).unwrap();
    assert_eq!(
        with.local["harnesses"],
        json!({ "claude": { "program": c }, "codex": { "program": x }, "pi": { "enabled": false } })
    );
    assert_eq!(step(&with, &both), None);
    // Run free goes: the shared layer's Claude is back, Codex's stays.
    let only = step(&with, &codex).unwrap();
    assert_eq!(
        only.local["harnesses"],
        json!({ "claude": { "program": "/opt/team-claude" }, "codex": { "program": x }, "pi": { "enabled": false } })
    );
    assert_eq!(step(&only, &codex), None);
    assert_eq!(step(&only, &both).unwrap(), with);
    // Both gone: as it was.
    assert_eq!(step(&only, &Programs::new()).unwrap(), start);
    assert_eq!(step(&with, &Programs::new()).unwrap(), start);

    // Programs of your own in the local layer are kept and put back, each.
    let own = Layer {
        local: obj(
            json!({ "harnesses": { "claude": { "program": "/my/claude" }, "codex": { "program": "/my/codex" } } }),
        ),
        ..start
    };
    let with = step(&own, &both).unwrap();
    assert_eq!(inner_program(&shared, &with.kept, "codex"), "/my/codex");
    let only = step(&with, &codex).unwrap();
    assert_eq!(
        only.local["harnesses"],
        json!({ "claude": { "program": "/my/claude" }, "codex": { "program": x } })
    );
    assert_eq!(step(&only, &Programs::new()).unwrap(), own);
}

fn files(d: &Path) -> Files {
    Files {
        config: d.join("obs/permissions.json"),
        claude: d.join("claude/settings.json"),
        claude_json: d.join("claude/.claude.json"),
        nebula_local: d.join("nebula/config.local.json"),
        nebula_shared: d.join("nebula/config.json"),
        exe: PathBuf::from("/opt/observatory/observatory"),
        codex: false,
        gemini: false,
    }
}

#[test]
fn the_sync_writes_the_launcher_and_its_settings_points_nebula_at_it_then_takes_it_out() {
    let d = scratch("sync");
    let at = files(&d);
    std::fs::create_dir_all(d.join("nebula")).unwrap();
    std::fs::write(
        &at.nebula_shared,
        r#"{ "harnesses": { "codex": { "enabled": false } } }"#,
    )
    .unwrap();
    std::fs::write(&at.nebula_local, r#"{ "pane_font": 13 }"#).unwrap();
    let read =
        |p: &Path| -> Value { serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap() };

    sync(&at, true).unwrap();
    let launcher = d.join("obs/run-free-claude");
    assert_eq!(
        read(&at.nebula_local),
        json!({ "pane_font": 13, "harnesses": { "codex": { "enabled": false }, "claude": { "program": launcher.to_string_lossy() } } })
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
    // The settings Claude is launched with carry the hook and keep hooks on.
    let settings = read(&d.join("obs/run-free-settings.json"));
    assert_eq!(settings["disableAllHooks"], false);
    assert_eq!(settings["skipDangerousModePermissionPrompt"], true);
    // A check that fails or runs out of time blocks the call.
    assert_eq!(
        settings["hooks"]["PreToolUse"][0]["hooks"][0]["onFailure"],
        "block"
    );
    let hook = settings["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
        .as_str()
        .unwrap();
    assert_eq!(
        hook,
        crate::permission_hooks::hook_command(
            "/opt/observatory/observatory",
            &at.config.to_string_lossy()
        )
    );
    // The shared layer is never written.
    assert_eq!(
        read(&at.nebula_shared),
        json!({ "harnesses": { "codex": { "enabled": false } } })
    );

    // A later sync takes the shared layer's change into the copy.
    std::fs::write(
        &at.nebula_shared,
        r#"{ "harnesses": { "codex": { "enabled": true } } }"#,
    )
    .unwrap();
    sync(&at, true).unwrap();
    assert_eq!(
        read(&at.nebula_local)["harnesses"]["codex"],
        json!({ "enabled": true })
    );

    // Codex is used here: its launcher goes in too, and stays without Run free.
    let with_codex = Files {
        codex: true,
        ..files(&d)
    };
    sync(&with_codex, true).unwrap();
    sync(&with_codex, false).unwrap();
    let codex = d.join("obs/codex-launch");
    assert_eq!(
        read(&at.nebula_local)["harnesses"],
        json!({ "codex": { "enabled": true, "program": codex.to_string_lossy() } })
    );
    assert!(std::fs::read_to_string(&codex)
        .unwrap()
        .contains("--no-daemon"));

    sync(&at, false).unwrap();
    assert_eq!(read(&at.nebula_local), json!({ "pane_font": 13 }));
    assert!(!d.join("obs/run-free-harnesses.json").exists());
    let _ = std::fs::remove_dir_all(&d);
}

/// Runs a script the test has just written. A process another test starts at
/// that moment holds the file open for writing until its own exec, and until
/// then this one is refused with "Text file busy": tried again for 5 s.
#[cfg(unix)]
fn output_once_free(cmd: &mut std::process::Command) -> std::process::Output {
    let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        match cmd.output() {
            Err(e)
                if e.kind() == std::io::ErrorKind::ExecutableFileBusy
                    && std::time::Instant::now() < until =>
            {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            out => return out.unwrap(),
        }
    }
}

#[cfg(unix)]
#[test]
fn the_launcher_needs_observatorys_printed_yes_in_time_and_falls_back_otherwise() {
    let d = scratch("script");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // A `claude` that prints what it was started with, and the root it got.
    write_executable(
        &bin.join("claude"),
        "#!/bin/sh\necho \"$@ root=$OBSERVATORY_RUN_FREE_ROOT\"\n",
    )
    .unwrap();
    let settings = d.join("run-free-settings.json");
    std::fs::write(&settings, "{}").unwrap();
    let run = |exe: &Path| -> String {
        let launcher = d.join("run-free-claude");
        write_executable(
            &launcher,
            &script(exe, &d.join("permissions.json"), &settings, 1, "claude"),
        )
        .unwrap();
        let out = output_once_free(
            std::process::Command::new(&launcher)
                .args(["--resume", "sid", "--", "it's fixed"])
                .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
                .env_remove("OBSERVATORY_RUN_FREE_ROOT"),
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    };
    let stub = |name: &str, body: &str| {
        let p = d.join(name);
        write_executable(&p, &format!("#!/bin/sh\n{body}\n")).unwrap();
        p
    };
    let yes = stub("yes", &format!("echo '{YES} /code/my shop'"));
    let silent = stub("silent", "exit 0");
    let other = stub("other", "echo maybe; exit 0");
    let slow = stub("slow", &format!("sleep 4; echo '{YES} /code/shop'"));
    let plain = "--resume sid -- it's fixed root=";
    assert_eq!(
        run(&yes),
        format!("--permission-mode bypassPermissions --settings {} --resume sid -- it's fixed root=/code/my shop", settings.display())
    );
    assert_eq!(run(&silent), plain);
    assert_eq!(run(&other), plain);
    let started = std::time::Instant::now();
    assert_eq!(run(&slow), plain);
    assert!(started.elapsed() < std::time::Duration::from_secs(4));
    assert_eq!(run(&d.join("gone")), plain);
    // No settings to hand over: no bypass either.
    std::fs::remove_file(&settings).unwrap();
    assert_eq!(run(&yes), plain);
    let _ = std::fs::remove_dir_all(&d);
}

#[cfg(unix)]
#[test]
fn the_hook_refuses_in_bypass_mode_when_observatory_cant_run_and_is_silent_otherwise() {
    let d = scratch("hookcmd");
    let command = crate::permission_hooks::hook_command(
        &d.join("gone").to_string_lossy(),
        "/x/permissions.json",
    );
    let run = |input: &str| {
        let mut child = std::process::Command::new("/bin/sh")
            .args(["-c", &command])
            .env("NEBULA_AGENT_ID", "a1")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        std::io::Write::write_all(child.stdin.as_mut().unwrap(), input.as_bytes()).unwrap();
        let out = child.wait_with_output().unwrap();
        (
            out.status.code(),
            String::from_utf8_lossy(&out.stdout).into_owned(),
            String::from_utf8_lossy(&out.stderr).into_owned(),
        )
    };
    let (code, out, err) = run(r#"{"permission_mode":"bypassPermissions","tool_name":"Bash"}"#);
    assert_eq!(code, Some(2));
    assert_eq!(out, "");
    assert!(err.contains("bypass mode refuses this call"), "{err}");
    assert_eq!(
        run(r#"{"permission_mode":"default","tool_name":"Bash"}"#),
        (Some(0), String::new(), String::new())
    );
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

#[test]
fn the_program_a_thread_starts_with_is_told_past_the_launchers() {
    let d = scratch("threads-program");
    let at = Files {
        codex: true,
        ..files(&d)
    };
    let is = |harness: &str| threads_program(&at, harness);
    let set = |path: &Path, program: Value| {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let v = json!({ "harnesses": { "claude": { "program": program } } });
        std::fs::write(path, v.to_string()).unwrap();
    };
    assert_eq!(is("claude").unwrap(), "claude");
    set(&at.nebula_shared, json!("claude-team"));
    assert_eq!(is("claude").unwrap(), "claude-team");
    assert_eq!(is("opencode").unwrap(), "opencode");
    // Behind the launchers, as sync puts them in.
    sync(&at, true).unwrap();
    assert_eq!(is("claude").unwrap(), "claude-team");
    assert_eq!(is("codex").unwrap(), "codex");
    // The local layer covers the shared one, and is kept behind a launcher.
    set(&at.nebula_local, json!("claude-work"));
    assert_eq!(is("claude").unwrap(), "claude-work");
    sync(&at, true).unwrap();
    assert_eq!(is("claude").unwrap(), "claude-work");
    // Nothing is guessed from settings that can't be read.
    set(&at.nebula_local, json!(null));
    assert!(is("claude").is_err());
    std::fs::write(&at.nebula_local, "{").unwrap();
    assert!(is("claude").is_err());
    let _ = std::fs::remove_dir_all(&d);
}
