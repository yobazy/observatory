use super::*;
use serde_json::json;

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("observatory-pserve-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn repos() -> Vec<PathBuf> {
    ["/srv/shop", "/srv/blog", "/srv/api"]
        .iter()
        .map(PathBuf::from)
        .collect()
}

fn rule(root: &str, level: &str) -> ProjectRule {
    ProjectRule {
        root: root.into(),
        level: level.into(),
        lead: None,
    }
}

#[test]
fn a_projects_own_level_comes_from_nebulas_settings_else_the_desktop_default() {
    let settings = json!({ "projects": {
        "/srv/shop": { "permissions": "free", "run_command": "npm start" },
        "/srv/blog": { "permissions": "ask" },
        "/srv/api": { "permissions": "nonsense" },
    }});
    assert_eq!(
        rules(&settings, &json!({}), &repos()),
        vec![rule("/srv/shop", "free")]
    );
    // The default reaches the ones without a level of their own.
    assert_eq!(
        rules(
            &settings,
            &json!({ "permissionsDefault": "free" }),
            &repos()
        ),
        vec![rule("/srv/api", "free"), rule("/srv/shop", "free")]
    );
    assert_eq!(
        rules(
            &json!({}),
            &json!({ "permissionsDefault": "review" }),
            &repos()
        ),
        vec![
            rule("/srv/api", "review"),
            rule("/srv/blog", "review"),
            rule("/srv/shop", "review")
        ]
    );
    assert_eq!(rules(&json!({}), &json!({}), &repos()), vec![]);
}

#[test]
fn an_ask_me_project_inside_a_run_free_one_is_named_and_a_lookalike_is_not() {
    let repos: Vec<PathBuf> = ["/srv/work", "/srv/work/blog", "/srv/work2"]
        .iter()
        .map(PathBuf::from)
        .collect();
    let settings = json!({ "projects": { "/srv/work": { "permissions": "free" } } });
    assert_eq!(
        rules(&settings, &json!({}), &repos),
        vec![rule("/srv/work", "free"), rule("/srv/work/blog", "ask")]
    );
}

#[test]
fn the_serve_puts_run_free_in_and_takes_it_out_when_the_setting_goes_back() {
    let d = scratch("sync");
    let at = Files {
        config: d.join("config/permissions.json"),
        claude: d.join("claude/settings.json"),
        claude_json: d.join("claude/.claude.json"),
        nebula_local: d.join("nebula/config.local.json"),
        nebula_shared: d.join("nebula/config.json"),
        exe: PathBuf::from("/opt/observatory/observatory"),
        codex: false,
        gemini: false,
    };
    std::fs::create_dir_all(d.join("claude")).unwrap();
    std::fs::write(&at.claude, r#"{ "model": "opus" }"#).unwrap();
    // A desktop app named a lead before; the serve keeps it.
    std::fs::create_dir_all(d.join("config")).unwrap();
    std::fs::write(&at.config, r#"{ "projects": [], "skip": ["lead-1"] }"#).unwrap();
    let read =
        |p: &Path| -> Value { serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap() };

    let free = json!({ "projects": { "/srv/shop": { "permissions": "free" } } });
    sync(rules(&free, &json!({}), &repos()), &at).unwrap();
    let config = read(&at.config);
    assert_eq!(
        config["projects"],
        json!([{ "root": "/srv/shop", "level": "free" }])
    );
    assert_eq!(config["skip"], json!(["lead-1"]));
    let claude = read(&at.claude);
    assert_eq!(claude["model"], "opus");
    let hook = &claude["hooks"]["PreToolUse"][0]["hooks"][0]["command"];
    assert!(hook
        .as_str()
        .unwrap()
        .contains("'/opt/observatory/observatory' --permissions --config"));
    assert!(claude["hooks"].get("PermissionRequest").is_none());
    // Bypass mode's warning is never turned off in your own settings.
    assert!(claude.get("skipDangerousModePermissionPrompt").is_none());
    // Its threads start through the launcher.
    let launcher = d.join("config/run-free-claude");
    assert_eq!(
        read(&at.nebula_local)["harnesses"]["claude"]["program"],
        launcher.to_string_lossy().as_ref()
    );

    // The default at Run free brings every project in.
    sync(
        rules(
            &json!({}),
            &json!({ "permissionsDefault": "free" }),
            &repos(),
        ),
        &at,
    )
    .unwrap();
    assert_eq!(read(&at.config)["projects"].as_array().unwrap().len(), 3);

    // Back to Ask me: the hook goes, the rest of the settings stay.
    sync(
        rules(
            &json!({}),
            &json!({ "permissionsDefault": "ask" }),
            &repos(),
        ),
        &at,
    )
    .unwrap();
    assert_eq!(read(&at.config)["projects"], json!([]));
    assert_eq!(read(&at.claude), json!({ "model": "opus" }));
    assert_eq!(read(&at.nebula_local), json!({}));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_desktop_app_holding_its_mark_keeps_the_serve_out() {
    let d = scratch("mark");
    assert!(!app_there(&d, "k1"));
    let held = hold_mark(&d, "k1").unwrap();
    assert!(app_there(&d, "k1"));
    // Another daemon's serve isn't kept out.
    assert!(!app_there(&d, "k2"));
    drop(held);
    // A child another test forks shares the locked file until it execs, so
    // the lock can outlive the drop by a moment.
    let gone = (0..200).any(|_| {
        let there = app_there(&d, "k1");
        if there {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        !there
    });
    assert!(gone);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_lead_that_decides_deletes_is_named_only_on_reviewer_approves() {
    let entry = |level: &str| json!({ "permissions": level, "lead_decides": "lead-9" });
    let settings = json!({ "projects": {
        "/srv/shop": entry("review"),
        "/srv/blog": entry("free"),
        "/srv/api": entry("ask"),
    }});
    let with = |root: &str| ProjectRule {
        lead: Some("lead-9".into()),
        ..rule(root, "review")
    };
    assert_eq!(
        rules(&settings, &json!({}), &repos()),
        vec![rule("/srv/blog", "free"), with("/srv/shop")]
    );
    // On the machine's default too, and off when it's blank.
    let settings = json!({ "projects": {
        "/srv/shop": { "lead_decides": "lead-9" },
        "/srv/blog": { "lead_decides": " " },
    }});
    assert_eq!(
        rules(
            &settings,
            &json!({ "permissionsDefault": "review" }),
            &repos()
        ),
        vec![
            rule("/srv/api", "review"),
            rule("/srv/blog", "review"),
            with("/srv/shop")
        ]
    );
}
