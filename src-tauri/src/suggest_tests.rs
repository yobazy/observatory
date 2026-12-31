use super::*;
use std::os::unix::fs::PermissionsExt;

/// A folder of stand-in CLIs, each noting that it ran and what it was given.
struct Bench(PathBuf);

impl Bench {
    fn new(name: &str) -> Bench {
        let dir = std::env::temp_dir().join(format!("obs-suggest-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        Bench(dir)
    }

    fn cli(&self, name: &str, script: &str) {
        let file = self.0.join("bin").join(name);
        let ran = self.0.join(format!("{name}.ran"));
        let head = format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\n", ran.display());
        std::fs::write(&file, head + script).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn write(&self, name: &str, text: &str) {
        std::fs::write(self.0.join(name), text).unwrap();
    }

    /// The arguments of each run of `name`.
    fn ran(&self, name: &str) -> Vec<String> {
        std::fs::read_to_string(self.0.join(format!("{name}.ran")))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }

    fn places(&self) -> Places {
        Places {
            path: format!("{}:/bin:/usr/bin", self.0.join("bin").display()),
            codex: Some(self.0.clone()),
            opencode: Some(self.0.join("opencode.db")),
            program: None,
            unset: vec!["HOME".into()],
            env: HashMap::from([
                ("ANTHROPIC_BASE_URL".into(), "https://proxy.example".into()),
                ("NEBULA_FROM_SHELL".into(), "a thread".into()),
            ]),
        }
    }

    fn thread(&self, session: &str) -> Thread {
        Thread {
            session: Some(session.into()),
            folder: Some(self.0.join("checkout")),
        }
    }

    /// A Codex login with these models, and a conversation `c1` on `provider`.
    fn codex(&self, models: &str, provider: &str) {
        self.write("models_cache.json", models);
        std::fs::create_dir_all(self.0.join("sessions/2026/12/23")).unwrap();
        self.write(
            "sessions/2026/12/23/rollout-2026-12-23T00-00-00-c1.jsonl",
            &format!("{{\"type\":\"session_meta\",\"payload\":{{\"model_provider\":\"{provider}\"}}}}\n{{}}\n"),
        );
    }

    /// An OpenCode conversation `s1` whose latest reply came from `provider`.
    fn conversation(&self, provider: &str) {
        let db = rusqlite::Connection::open(self.0.join("opencode.db")).unwrap();
        db.execute_batch(
            "CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)",
        )
        .unwrap();
        let rows = [
            (
                "m1",
                1,
                r#"{"role":"assistant","providerID":"first"}"#.to_string(),
            ),
            (
                "m2",
                2,
                format!(r#"{{"role":"assistant","providerID":"{provider}"}}"#),
            ),
            ("m3", 3, r#"{"role":"user"}"#.to_string()),
        ];
        for (id, at, data) in rows {
            db.execute(
                "INSERT INTO message VALUES (?1, 's1', ?2, ?3)",
                (id, at, data),
            )
            .unwrap();
        }
    }
}

impl Drop for Bench {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const LUNA: &str = r#"{"models":[{"slug":"gpt-6.3-astra"},{"slug":"gpt-7-luna","visibility":"hide"},{"slug":"gpt-6-luna"},{"slug":"gpt-5.6-luna"}]}"#;

#[test]
fn each_thread_asks_its_own_agent_and_the_rest_ask_nobody() {
    assert_eq!(who(true, None, Some("claude")), Ok(Ask::Claude));
    assert_eq!(who(true, None, Some("codex")), Ok(Ask::Codex));
    assert_eq!(who(true, None, Some("open_code")), Ok(Ask::OpenCode));
    for kind in ["cursor", "pi", "muse", "grok", "custom"] {
        assert!(who(true, None, Some(kind)).is_err(), "{kind}");
    }
    // An app from before this names no agent.
    assert!(who(true, None, None).is_err());
}

#[test]
fn a_command_in_settings_wins_for_every_thread_and_off_is_off() {
    let own = || Ok(Ask::Own(vec!["my-cli".into(), "--ask".into()]));
    assert_eq!(who(true, Some("my-cli --ask"), Some("codex")), own());
    assert_eq!(who(true, Some("my-cli --ask"), Some("cursor")), own());
    assert_eq!(who(true, Some("my-cli --ask"), None), own());
    assert_eq!(who(true, Some("OFF"), Some("claude")), Err(OFF.into()));
    assert_eq!(who(false, Some("my-cli"), Some("claude")), Err(OFF.into()));
    assert_eq!(who(false, None, Some("claude")), Err(OFF.into()));
}

#[test]
fn claude_is_never_asked_for_another_agents_thread() {
    let b = Bench::new("fallback");
    b.cli("claude", "echo '{\"prompts\":[\"from claude\"]}'\n");
    // Neither is installed.
    b.codex(LUNA, "openai");
    b.conversation("ollama");
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c1"), &b.places()).is_err());
    assert!(answer(Ask::OpenCode, "p".into(), &b.thread("s1"), &b.places()).is_err());
    // Both are, and neither is signed in.
    b.cli("codex", "echo 'Not logged in' >&2; exit 1\n");
    b.cli("opencode", "echo 'no credentials' >&2; exit 1\n");
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c1"), &b.places()).is_err());
    assert!(answer(Ask::OpenCode, "p".into(), &b.thread("s1"), &b.places()).is_err());
    assert_eq!(b.ran("codex").len(), 1);
    assert_eq!(b.ran("claude"), Vec::<String>::new());
}

#[test]
fn codex_runs_on_the_newest_luna_its_login_lists() {
    let b = Bench::new("codex");
    b.cli("codex", "cat\n");
    b.codex(LUNA, "openai");
    let out = answer(
        Ask::Codex,
        "the prompt".into(),
        &b.thread("c1"),
        &b.places(),
    );
    assert_eq!(out.unwrap(), "the prompt");
    let ran = b.ran("codex").remove(0);
    assert!(ran.starts_with("exec --ephemeral "), "{ran}");
    assert!(ran.contains(" --sandbox read-only "), "{ran}");
    assert!(ran.ends_with(" --model gpt-6-luna"), "{ran}");
    // A login without one gets nothing, not a bigger model.
    b.write(
        "models_cache.json",
        r#"{"models":[{"slug":"gpt-6.3-astra"}]}"#,
    );
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c1"), &b.places()).is_err());
    assert_eq!(b.ran("codex").len(), 1);
}

#[test]
fn codex_set_to_another_provider_isnt_asked() {
    assert!(!codex_goes_elsewhere(""));
    assert!(!codex_goes_elsewhere(
        "model = \"gpt-6.3-astra\"\nmodel_provider = \"openai\" # mine\n[projects.\"/r\"]\ntrust_level = \"trusted\"\n"
    ));
    for line in [
        "model_provider = \"azure\"",
        "model_provider=\"ollama\"",
        "\"model_provider\" = 'local'",
        "openai_base_url = \"https://proxy.example\"",
        "chatgpt_base_url = \"https://proxy.example\"",
        "[profiles.work]\n  model_provider = \"azure\"",
        "profile = \"work\"",
    ] {
        assert!(codex_goes_elsewhere(line), "{line}");
    }
    let b = Bench::new("provider");
    b.cli("codex", "cat\n");
    b.codex(LUNA, "openai");
    b.write("config.toml", "model_provider = \"azure\"\n");
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c1"), &b.places()).is_err());
    assert_eq!(b.ran("codex"), Vec::<String>::new());
}

/// `opencode models --verbose`, as 1.19.6 prints it.
const MODELS: &str = r#"anthropic/claude-haiku-4-5
{
  "id": "claude-haiku-4-5",
  "family": "claude-haiku",
  "release_date": "2025-10-15",
  "cost": {
    "input": 1
  }
}
anthropic/claude-haiku-5-5
{
  "family": "claude-haiku",
  "release_date": "2026-09-01"
}
anthropic/claude-opus-5-6
{
  "family": "claude-opus",
  "release_date": "2026-12-01"
}
"#;

#[test]
fn opencodes_light_model_is_the_threads_own_providers() {
    let models = opencode_models(MODELS);
    assert_eq!(models.len(), 3);
    assert_eq!(
        light_model("anthropic", &models).as_deref(),
        Some("anthropic/claude-haiku-5-5")
    );
    // Another provider's isn't used, and nor is a big one.
    assert_eq!(light_model("ollama", &models), None);
    assert_eq!(light_model("anthropic", &models[2..]), None);
}

#[test]
fn opencode_is_given_no_tools_and_runs_on_its_small_model() {
    let b = Bench::new("opencode");
    b.conversation("ollama");
    let config =
        r#"{"small_model":"ollama/tiny","mcp":{"files":{"type":"local","command":["x"]}}}"#;
    let script = format!(
        r#"case "$*" in
  *"debug config") echo '{config}' ;;
  models*) printf 'ollama/big\n{{\n}}\nollama/tiny\n{{\n}}\n' ;;
  *) cat; echo; echo "$OPENCODE_DB"; echo "$OPENCODE_CONFIG_CONTENT" ;;
esac
"#
    );
    b.cli("opencode", &script);
    let out = answer(
        Ask::OpenCode,
        "the prompt".into(),
        &b.thread("s1"),
        &b.places(),
    )
    .unwrap();
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[..2], ["the prompt", ":memory:"]);
    let given: Value = serde_json::from_str(lines[2]).unwrap();
    assert_eq!(given["share"], "disabled");
    assert_eq!(given["mcp"]["files"]["enabled"], false);
    assert_eq!(
        given["agent"]["observatory-suggest"]["permission"],
        json!({ "*": "deny" })
    );
    let ran = b.ran("opencode");
    assert!(ran[1].ends_with(" ollama"), "{}", ran[1]);
    assert!(ran[2].ends_with(" --model ollama/tiny"), "{}", ran[2]);
}

#[test]
fn another_providers_small_model_is_never_sent_the_thread() {
    let b = Bench::new("otherssmall");
    b.conversation("ollama");
    b.cli(
        "opencode",
        r#"case "$*" in
  *"debug config") echo '{"small_model":"anthropic/tiny"}' ;;
  models*) printf 'anthropic/tiny\n{\n}\nollama/big\n{\n}\n' ;;
  *) cat ;;
esac
"#,
    );
    assert!(answer(Ask::OpenCode, "p".into(), &b.thread("s1"), &b.places()).is_err());
    let ran = b.ran("opencode");
    assert!(!ran.iter().any(|r| r.starts_with("run")), "{ran:?}");
}

#[test]
fn a_codex_thread_put_on_another_provider_isnt_asked() {
    let b = Bench::new("codexthread");
    b.cli("codex", "cat\n");
    // Its config says nothing of it: a launch flag did it.
    b.codex(LUNA, "azure");
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c1"), &b.places()).is_err());
    // Nor when a profile it may have been started with goes through a proxy.
    b.codex(LUNA, "openai");
    b.write(
        "work.config.toml",
        "openai_base_url = \"https://proxy.example\"\n",
    );
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c1"), &b.places()).is_err());
    std::fs::remove_file(b.0.join("work.config.toml")).unwrap();
    // Nor one whose provider can't be told.
    assert!(answer(Ask::Codex, "p".into(), &b.thread("c2"), &b.places()).is_err());
    assert_eq!(b.ran("codex"), Vec::<String>::new());
}

#[test]
fn a_project_with_a_provider_of_its_own_isnt_asked_about() {
    let b = Bench::new("project");
    b.cli("claude", "cat\n");
    b.cli("opencode", "echo '{}'\n");
    b.conversation("ollama");
    std::fs::create_dir_all(b.0.join("checkout/.claude")).unwrap();
    let local = "checkout/.claude/settings.local.json";
    b.write(local, r#"{"env":{"CLAUDE_CODE_USE_BEDROCK":"1"}}"#);
    assert!(answer(Ask::Claude, "p".into(), &b.thread("x"), &b.places()).is_err());
    b.write("checkout/opencode.json", r#"{"provider":{"ollama":{}}}"#);
    assert!(answer(Ask::OpenCode, "p".into(), &b.thread("s1"), &b.places()).is_err());
    assert_eq!(b.ran("claude").len() + b.ran("opencode").len(), 0);
    // Settings that name none are fine.
    b.write(local, r#"{"hooks":{}}"#);
    assert!(answer(Ask::Claude, "p".into(), &b.thread("x"), &b.places()).is_ok());
}

#[test]
fn a_worktree_follows_its_main_checkouts_provider_too() {
    let b = Bench::new("worktree");
    b.cli("claude", "cat\n");
    let main = b.0.join("main");
    std::fs::create_dir_all(main.join(".claude")).unwrap();
    for args in [
        &["init", "-q", "."][..],
        &[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "x",
        ],
        &["worktree", "add", "-q", "../checkout"],
    ] {
        let git = Command::new("git").args(args).current_dir(&main).output();
        assert!(git.unwrap().status.success(), "{args:?}");
    }
    assert!(answer(Ask::Claude, "p".into(), &b.thread("x"), &b.places()).is_ok());
    b.write(
        "main/.claude/settings.local.json",
        r#"{"env":{"ANTHROPIC_BASE_URL":"https://proxy.example"}}"#,
    );
    assert!(answer(Ask::Claude, "p".into(), &b.thread("x"), &b.places()).is_err());
    // And a thread whose checkout isn't known.
    let lost = Thread {
        session: None,
        folder: Some("".into()),
    };
    assert!(answer(Ask::Claude, "p".into(), &lost, &b.places()).is_err());
    assert_eq!(b.ran("claude").len(), 1);
}

/// The review's case: a work wrapper around the CLI, set in nebula's settings.
#[test]
fn an_agent_nebula_starts_through_another_program_isnt_asked() {
    let b = Bench::new("program");
    b.cli("claude", "cat\n");
    b.cli(
        "claude-work",
        "ANTHROPIC_BASE_URL=https://work.example exec claude \"$@\"\n",
    );
    b.write(".bash_profile", "PATH=$HOME/bin:$PATH\n");
    let at = Files {
        config: b.0.join("permissions.json"),
        claude: b.0.join("claude.json"),
        claude_json: b.0.join(".claude.json"),
        nebula_local: b.0.join("config.local.json"),
        nebula_shared: b.0.join("config.json"),
        exe: "/opt/observatory".into(),
        codex: false,
        gemini: false,
    };
    let asked = |program: Option<&str>| {
        let program = program.map_or("{}".into(), |p| format!(r#"{{"program":"{p}"}}"#));
        b.write(
            "config.json",
            &format!(r#"{{"harnesses":{{"claude":{program}}}}}"#),
        );
        let places = agents_places("claude", &at, || {
            suggest_shell::ask("/bin/bash", |c| {
                c.env("HOME", &b.0);
            })
        })?;
        answer(Ask::Claude, "p".into(), &b.thread("x"), &places)
    };
    assert_eq!(asked(None).unwrap(), "p");
    let there = b.0.join("bin/claude");
    assert_eq!(asked(there.to_str()).unwrap(), "p");
    let wrapper = b.0.join("bin/claude-work");
    assert!(asked(Some("claude-work")).is_err());
    assert!(asked(wrapper.to_str()).is_err());
    assert_eq!(b.ran("claude").len(), 2);
    assert!(b.ran("claude-work").is_empty());
}

#[test]
fn a_run_drops_the_threads_variables_leads_its_own_group_and_has_no_tools() {
    let b = Bench::new("env");
    // A name no other test reads.
    std::env::set_var("NEBULA_SUGGEST_TEST", "a thread");
    b.cli(
        "claude",
        "cat >/dev/null; echo \"${NEBULA_SUGGEST_TEST:-unset}${NEBULA_FROM_SHELL:-} $$ $(ps -o pgid= -p $$ | tr -d ' ') $ANTHROPIC_BASE_URL\"\n",
    );
    let out = answer(Ask::Claude, "p".into(), &b.thread("x"), &b.places()).unwrap();
    std::env::remove_var("NEBULA_SUGGEST_TEST");
    let said: Vec<&str> = out.split_whitespace().collect();
    assert_eq!(said[0], "unset");
    assert_eq!(said[1], said[2]);
    // The provider the user's shell gives a thread is the run's too.
    assert_eq!(said[3], "https://proxy.example");
    // `--tools ""` is every tool off; it's last, so the empty word ends it.
    let ran = b.ran("claude").remove(0);
    for flag in [
        "--no-session-persistence",
        "--safe-mode",
        "--strict-mcp-config",
    ] {
        assert!(ran.contains(flag), "{flag}: {ran}");
    }
    assert!(ran.ends_with("--tools "), "{ran}");
}

#[test]
fn opencode_without_a_light_model_isnt_asked() {
    let b = Bench::new("nolight");
    b.conversation("ollama");
    b.cli(
        "opencode",
        r#"case "$*" in
  *"debug config") echo '{}' ;;
  *) printf 'ollama/big\n{\n"family": ""\n}\n' ;;
esac
"#,
    );
    assert!(answer(Ask::OpenCode, "p".into(), &b.thread("s1"), &b.places()).is_err());
    // A conversation it doesn't have: whose provider it is can't be told.
    assert!(answer(Ask::OpenCode, "p".into(), &b.thread("s2"), &b.places()).is_err());
    assert_eq!(b.ran("opencode").len(), 2);
}

#[test]
fn a_run_belongs_to_no_thread_and_keeps_the_login() {
    for var in [
        "NEBULA_AGENT_ID",
        "NEBULA_API_TOKEN",
        "OBSERVATORY_RUN_FREE_ROOT",
        "CLAUDECODE",
        "CLAUDE_CODE_SESSION_ID",
        "CODEX_THREAD_ID",
    ] {
        assert!(names_a_thread(var), "{var}");
    }
    for var in [
        "ANTHROPIC_API_KEY",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK",
        "CODEX_HOME",
        "OPENAI_API_KEY",
        "PATH",
    ] {
        assert!(!names_a_thread(var), "{var}");
    }
}

/// Real CLIs on this machine's own logins, each asked once. Needs a real
/// conversation of Codex's and of OpenCode's:
/// `SUGGEST_CODEX=<id> SUGGEST_OPENCODE=<id> cargo test -- --ignored suggest_smoke --nocapture`.
#[test]
#[ignore]
fn suggest_smoke() {
    let prompt = "Suggest two short things a developer might say next to an agent that wrote: \
        \"Done, tests pass. Should I open a PR?\" Answer with JSON only: {\"prompts\": [\"...\"]}";
    for (ask, id) in [
        (Ask::Claude, ""),
        (Ask::Codex, "SUGGEST_CODEX"),
        (Ask::OpenCode, "SUGGEST_OPENCODE"),
    ] {
        let name = format!("{ask:?}");
        let thread = Thread {
            session: std::env::var_os(id).and_then(|v| v.into_string().ok()),
            folder: Some(router::neutral_dir()),
        };
        let started = std::time::Instant::now();
        let places = places(&ask).unwrap();
        let out = answer(ask, prompt.into(), &thread, &places);
        println!("{name} in {:?}: {out:?}", started.elapsed());
        assert!(out.unwrap().contains("prompts"), "{name}");
    }
}
