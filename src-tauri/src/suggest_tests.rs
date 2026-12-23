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
        }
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
    b.write("models_cache.json", LUNA);
    b.conversation("ollama");
    assert!(answer(Ask::Codex, "p".into(), None, &b.places()).is_err());
    assert!(answer(Ask::OpenCode, "p".into(), Some("s1"), &b.places()).is_err());
    // Both are, and neither is signed in.
    b.cli("codex", "echo 'Not logged in' >&2; exit 1\n");
    b.cli("opencode", "echo 'no credentials' >&2; exit 1\n");
    assert!(answer(Ask::Codex, "p".into(), None, &b.places()).is_err());
    assert!(answer(Ask::OpenCode, "p".into(), Some("s1"), &b.places()).is_err());
    assert_eq!(b.ran("codex").len(), 1);
    assert_eq!(b.ran("claude"), Vec::<String>::new());
}

#[test]
fn codex_runs_on_the_newest_luna_its_login_lists() {
    let b = Bench::new("codex");
    b.cli("codex", "cat\n");
    b.write("models_cache.json", LUNA);
    let out = answer(Ask::Codex, "the prompt".into(), None, &b.places());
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
    assert!(answer(Ask::Codex, "p".into(), None, &b.places()).is_err());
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
    b.write("models_cache.json", LUNA);
    b.write("config.toml", "model_provider = \"azure\"\n");
    assert!(answer(Ask::Codex, "p".into(), None, &b.places()).is_err());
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
    let out = answer(Ask::OpenCode, "the prompt".into(), Some("s1"), &b.places()).unwrap();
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
    assert!(answer(Ask::OpenCode, "p".into(), Some("s1"), &b.places()).is_err());
    // A conversation it doesn't have: whose provider it is can't be told.
    assert!(answer(Ask::OpenCode, "p".into(), Some("s2"), &b.places()).is_err());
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

/// Real CLIs on this machine's own logins, each asked once:
/// `SUGGEST_SESSION=<an OpenCode session> cargo test -- --ignored suggest_smoke --nocapture`.
#[test]
#[ignore]
fn suggest_smoke() {
    let places = Places {
        path: router::login_path().to_string(),
        codex: codex_models::home(),
        opencode: opencode_log::database(),
    };
    let session = std::env::var("SUGGEST_SESSION").ok();
    let prompt = "Suggest two short things a developer might say next to an agent that wrote: \
        \"Done, tests pass. Should I open a PR?\" Answer with JSON only: {\"prompts\": [\"...\"]}";
    for ask in [Ask::Claude, Ask::Codex, Ask::OpenCode] {
        let name = format!("{ask:?}");
        let started = std::time::Instant::now();
        let out = answer(ask, prompt.into(), session.as_deref(), &places);
        println!("{name} in {:?}: {out:?}", started.elapsed());
        assert!(out.unwrap().contains("prompts"), "{name}");
    }
}
