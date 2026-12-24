//! The Read view's next-prompt suggestions (nextprompts.ts), asked of the
//! thread's own agent on its own small model: Haiku for a Claude thread, a
//! Luna for a Codex one, and for OpenCode a light model of the provider the
//! thread is on. It runs on the machine the thread runs on, where that
//! agent's login is (remoteRoute.ts).
//!
//! Another agent is never asked instead: a thread may be on Codex or a local
//! model to keep its words away from everyone else. An agent that isn't
//! here, isn't signed in or has no safe way to be asked gives an error, which
//! shows as no suggestions. A `suggestCommand` of the user's own is used for
//! every thread.
//!
//! Each run is a question and nothing else: no tools, no saved conversation,
//! none of the user's hooks or MCP servers, in an empty folder, and outside
//! the thread's environment, so nebula doesn't take it for the thread.

use crate::permission_hooks::Files;
use crate::suggest_shell::Shell;
use crate::{codex_log, codex_models, opencode_log, router, run_free_launch, suggest_shell};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

/// Suggestions are only worth having while you're still reading the reply.
const TIMEOUT: Duration = Duration::from_secs(60);
/// For asking OpenCode what it's set up with.
const LOOK_TIMEOUT: Duration = Duration::from_secs(20);

const OFF: &str = "Next-prompt suggestions are off";

/// `--safe-mode` leaves out hooks, plugins, skills and CLAUDE.md, and keeps
/// the login and whatever its settings have for Haiku.
const CLAUDE: &str = r#"claude -p --model haiku --no-session-persistence --safe-mode --strict-mcp-config --tools """#;

/// Codex has no switch for "no tools", so each kind is turned off by name.
/// Its small models reach every tool through code mode, whose host is off
/// too. What's left can't write: the sandbox is read-only.
const CODEX: &str = "codex exec --ephemeral --ignore-user-config --ignore-rules \
    --skip-git-repo-check --sandbox read-only --web-search disabled --no-subagents \
    --no-read-memories --disable code_mode_host --disable shell_tool --disable unified_exec \
    --disable apps --disable plugins --disable hooks --disable goals --disable view_image \
    --disable image_generation --disable browser_use --disable computer_use --effort low --model";

/// `--pure` leaves out plugins, nebula's among them.
const OPENCODE: &str =
    "opencode run --pure --agent observatory-suggest --title Suggestions --model";

/// Who answers.
#[derive(Debug, PartialEq)]
enum Ask {
    /// The command set in Settings.
    Own(Vec<String>),
    Claude,
    Codex,
    OpenCode,
}

/// Who answers for a thread of `kind`: nobody when suggestions are off, the
/// user's own command when there is one, else the thread's agent or nobody.
fn who(on: bool, command: Option<&str>, kind: Option<&str>) -> Result<Ask, String> {
    if !on || command.is_some_and(|c| c.eq_ignore_ascii_case("off")) {
        return Err(OFF.into());
    }
    if let Some(command) = command {
        return router::split_command(command).map(Ask::Own);
    }
    match kind {
        Some("claude") => Ok(Ask::Claude),
        Some("codex") => Ok(Ask::Codex),
        Some("open_code") => Ok(Ask::OpenCode),
        kind => Err(format!(
            "No suggestions for {} threads",
            kind.unwrap_or("these")
        )),
    }
}

/// `line` as words, and `model` after them.
fn on_model(line: &str, model: &str) -> Vec<String> {
    let mut words = router::split_command(line).unwrap_or_default();
    words.push(model.to_string());
    words
}

/// Variables that say which thread a process belongs to, which a CLI started
/// from inside one would report as. Logins are in others, and stay.
fn names_a_thread(var: &str) -> bool {
    const PREFIXES: [&str; 6] = [
        "NEBULA_",
        "OBSERVATORY_",
        "ORCA_",
        "CLAUDE_CODE_SESSION_",
        "CLAUDE_CODE_MESSAGING_",
        "CLAUDE_CODE_CHILD_",
    ];
    const NAMES: [&str; 6] = [
        "CLAUDECODE",
        "CLAUDE_CODE_ENTRYPOINT",
        "CODEX_THREAD_ID",
        "OPENCODE_PID",
        // These two would let OpenCode's run do more than it's given.
        "OPENCODE_PERMISSION",
        "OPENCODE_AUTO_SHARE",
    ];
    PREFIXES.iter().any(|p| var.starts_with(p)) || NAMES.contains(&var)
}

/// Have `c` run as nobody's thread.
pub(crate) fn no_thread(c: &mut Command) {
    for (var, _) in std::env::vars_os() {
        if names_a_thread(&var.to_string_lossy()) {
            c.env_remove(&var);
        }
    }
}

/// Run `words` as nobody's thread, with the environment of `places` and then
/// `env`.
fn run(
    words: &[String],
    input: String,
    places: &Places,
    timeout: Duration,
    env: &[(&str, String)],
) -> Result<String, String> {
    let dir = router::neutral_dir();
    let mut words = words.to_vec();
    if let Some(program) = &places.program {
        words[0].clone_from(program);
    }
    router::run_apart(&words, input, &dir, &places.path, timeout, |c| {
        let theirs = places.env.iter().filter(|(k, _)| !names_a_thread(k));
        for name in &places.unset {
            c.env_remove(name);
        }
        c.envs(theirs).envs(env.iter().map(|(k, v)| (k, v)));
        no_thread(c);
    })
}

/// The small model this Codex login has: the newest Luna its own picker
/// lists. Its list is kept newest first.
fn codex_model(models: &[codex_models::CodexModel]) -> Option<&str> {
    models
        .iter()
        .map(|m| m.slug.as_str())
        .find(|slug| slug.ends_with("-luna"))
}

/// Whether Codex's config sends its words anywhere but OpenAI. The run
/// leaves the config out (it starts the user's MCP servers), so it would go
/// to OpenAI whatever the config says.
fn codex_goes_elsewhere(config: &str) -> bool {
    const KEYS: [&str; 5] = [
        "model_provider",
        "oss_provider",
        "openai_base_url",
        "chatgpt_base_url",
        "profile",
    ];
    config.lines().any(|line| {
        let Some((key, value)) = line.split_once('=') else {
            return false;
        };
        let key = key.trim().trim_matches(['"', '\'']);
        let value = value.split('#').next().unwrap_or_default().trim();
        KEYS.contains(&key)
            && !(key == "model_provider" && value.trim_matches(['"', '\'']) == "openai")
    })
}

/// The run for the Codex conversation `session`, which has to be on OpenAI
/// itself: a profile or a launch flag can put one thread on another provider
/// than the config does.
fn codex_words(home: &Path, session: Option<&str>) -> Result<Vec<String>, String> {
    let on = session
        .and_then(|s| codex_log::log_in(&home.join("sessions"), s))
        .and_then(|log| codex_log::provider(&log));
    if on.as_deref() != Some("openai") {
        return Err("This thread isn't known to be on OpenAI".into());
    }
    let config = match std::fs::read_to_string(home.join("config.toml")) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Codex's config can't be read: {e}")),
    };
    if codex_goes_elsewhere(&config) {
        return Err("Codex is set to another provider than OpenAI".into());
    }
    // The log says which provider a profile chose, not whether the profile
    // has OpenAI's requests go through another address.
    let profiles = std::fs::read_dir(home).into_iter().flatten().flatten();
    for file in profiles.map(|e| e.path()) {
        let name = file.file_name().unwrap_or_default().to_string_lossy();
        if name.ends_with(".config.toml")
            && !std::fs::read_to_string(&file).is_ok_and(|text| !text.contains("_base_url"))
        {
            return Err("A Codex profile has an address of its own".into());
        }
    }
    let models = codex_models::listed(home);
    let model = codex_model(&models).ok_or("This Codex login lists no small model")?;
    Ok(on_model(CODEX, model))
}

/// A model as `opencode models --verbose` has it: "provider/id", then its
/// JSON over the lines after.
fn opencode_models(text: &str) -> Vec<(String, Value)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        if line.starts_with(['{', '}', ' ', '\t']) {
            if let Some((_, json)) = out.last_mut() {
                json.push_str(line);
            }
        } else if line.contains('/') {
            out.push((line.trim().to_string(), String::new()));
        }
    }
    out.into_iter()
        .map(|(id, json)| (id, serde_json::from_str(&json).unwrap_or_default()))
        .collect()
}

/// The light model for a thread on `provider`, from what OpenCode lists for
/// it: the kinds OpenCode itself picks from for its titles when no
/// `small_model` is set, the newest first. None when it has none of them;
/// Azure's and Bedrock's names depend on how the account is set up.
fn light_model(provider: &str, models: &[(String, Value)]) -> Option<String> {
    let kinds: &[&str] = match provider {
        "amazon-bedrock" => return None,
        p if p.starts_with("azure") => return None,
        p if p.starts_with("opencode") => &["gpt-nano"],
        p if p.starts_with("github-copilot") => {
            &["gpt-mini", "gemini-flash", "gpt-nano", "claude-haiku"]
        }
        _ => &["gemini-flash", "gpt-nano", "claude-haiku"],
    };
    let of = format!("{provider}/");
    kinds.iter().find_map(|kind| {
        models
            .iter()
            .filter(|(id, m)| id.starts_with(&of) && m["family"] == *kind)
            .max_by_key(|(id, m)| (m["release_date"].as_str().unwrap_or(""), id.clone()))
            .map(|(id, _)| id.clone())
    })
}

/// What OpenCode is given for the run, over the user's own config: an agent
/// that may use nothing, the user's MCP servers off, and nothing shared.
fn opencode_config(config: &Value) -> Value {
    let mcp: Map<String, Value> = config["mcp"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, server)| {
            let mut server = server.clone();
            server["enabled"] = json!(false);
            (name.clone(), server)
        })
        .collect();
    json!({
        "share": "disabled",
        "autoupdate": false,
        "mcp": mcp,
        "agent": { "observatory-suggest": {
            "mode": "primary",
            "prompt": "Answer the message as it asks, in text only.",
            "permission": { "*": "deny" },
        } },
    })
}

/// Ask OpenCode, on a model of the thread's own provider: `small_model` when
/// it's one of those, else the provider's light one. Another provider's
/// `small_model` isn't used, as the thread's words would go there. The conversation is kept in memory.
fn ask_opencode(prompt: String, provider: &str, places: &Places) -> Result<String, String> {
    let base = [
        ("OPENCODE_DB", ":memory:".to_string()),
        ("OPENCODE_DISABLE_PROJECT_CONFIG", "1".to_string()),
    ];
    let look = |line: &str, last: &str| {
        run(
            &on_model(line, last),
            String::new(),
            places,
            LOOK_TIMEOUT,
            &base,
        )
    };
    // It holds the user's keys, so it's never in an error.
    let config: Value = serde_json::from_str(&look("opencode --pure debug", "config")?)
        .map_err(|_| "OpenCode's config can't be read")?;
    let small = config["small_model"].as_str();
    let small = small.filter(|m| m.split_once('/').is_some_and(|(p, _)| p == provider));
    let models = opencode_models(&look("opencode models --pure --verbose", provider)?);
    let model = match small {
        Some(small) => models
            .iter()
            .find(|(id, _)| id == small)
            .map(|(id, _)| id.clone()),
        None => light_model(provider, &models),
    }
    .ok_or("OpenCode has no light model for this thread")?;
    let mut env = base.to_vec();
    env.push((
        "OPENCODE_CONFIG_CONTENT",
        opencode_config(&config).to_string(),
    ));
    run(&on_model(OPENCODE, &model), prompt, places, TIMEOUT, &env)
}

/// Where the agents keep their things on this machine.
#[derive(Default)]
struct Places {
    path: String,
    /// The CLI's own file, when the shell names one.
    program: Option<String>,
    /// What a thread's CLI has in its environment, over the app's own.
    env: HashMap<String, String>,
    /// What the app has and a thread's CLI doesn't.
    unset: Vec<String>,
    codex: Option<PathBuf>,
    opencode: Option<PathBuf>,
}

/// Where a run of `ask` finds things.
fn places(ask: &Ask) -> Result<Places, String> {
    let cli = match ask {
        // The user's own command runs as it always has.
        Ask::Own(_) => {
            return Ok(Places {
                path: router::login_path().to_string(),
                ..Places::default()
            });
        }
        Ask::Claude => "claude",
        Ask::Codex => "codex",
        Ask::OpenCode => "opencode",
    };
    agents_places(cli, &Files::here()?, suggest_shell::threads_shell)
}

/// One rule for every agent: it's asked only when nebula would start its
/// plain CLI. That's nebula's own setting first, then what the user's shell
/// makes of the name. Anything else could be on another provider.
fn agents_places(
    cli: &str,
    at: &Files,
    shell: impl FnOnce() -> Result<Shell, String>,
) -> Result<Places, String> {
    let set = run_free_launch::threads_program(at, cli)?;
    let shell = shell()?;
    let program = Some(shell.runs(cli, &set)?);
    let codex = shell.env.get("CODEX_HOME").map(PathBuf::from);
    Ok(Places {
        path: shell.env.get("PATH").cloned().unwrap_or_default(),
        codex: codex.or_else(codex_models::home),
        opencode: opencode_log::database(),
        program,
        env: shell.env,
        unset: shell.unset,
    })
}

/// The thread asked for.
#[derive(Default)]
struct Thread {
    session: Option<String>,
    /// Its checkout.
    folder: Option<PathBuf>,
}

/// The main checkout of the linked worktree at `folder`; None when it isn't
/// one.
fn main_checkout(folder: &Path) -> Option<PathBuf> {
    let link = std::fs::read_to_string(folder.join(".git")).ok()?;
    let git_dir = folder.join(link.trim().strip_prefix("gitdir:")?.trim());
    let common = std::fs::read_to_string(git_dir.join("commondir")).ok()?;
    let common = git_dir.join(common.trim()).canonicalize().ok()?;
    common.parent().map(Path::to_path_buf)
}

/// Whether the checkout's own settings may put its threads on another
/// provider than the user's. The run is outside the checkout, so it wouldn't
/// follow them there. In a worktree, Claude Code reads the main checkout's
/// local settings too. Codex's rollout says where it is instead.
fn folder_goes_elsewhere(ask: &Ask, folder: &Path) -> bool {
    let (files, marks): (&[&str], &[&str]) = match ask {
        Ask::Claude => (
            &[".claude/settings.json", ".claude/settings.local.json"],
            &["CLAUDE_CODE_USE_", "_BASE_URL"],
        ),
        Ask::OpenCode => (
            &[
                "opencode.json",
                "opencode.jsonc",
                ".opencode/opencode.json",
                ".opencode/opencode.jsonc",
            ],
            &["\"provider\""],
        ),
        Ask::Own(_) | Ask::Codex => return false,
    };
    let folders = [Some(folder.to_path_buf()), main_checkout(folder)];
    folders.iter().flatten().any(|folder| {
        files
            .iter()
            .any(|f| match std::fs::read_to_string(folder.join(f)) {
                Ok(text) => marks.iter().any(|m| text.contains(m)),
                Err(e) => e.kind() != std::io::ErrorKind::NotFound,
            })
    })
}

/// `ask`'s answer to the suggestions prompt. An error means no suggestions:
/// nobody else is asked.
fn answer(ask: Ask, prompt: String, thread: &Thread, places: &Places) -> Result<String, String> {
    if !matches!(ask, Ask::Own(_)) {
        let folder = thread.folder.as_deref().filter(|f| f.is_absolute());
        let folder = folder.ok_or("Its checkout isn't known")?;
        if folder_goes_elsewhere(&ask, folder) {
            return Err("The project has a provider of its own".into());
        }
    }
    let session = thread.session.as_deref();
    let words = match ask {
        Ask::Own(words) => words,
        Ask::Claude => router::split_command(CLAUDE)?,
        Ask::Codex => codex_words(places.codex.as_deref().ok_or("Codex isn't here")?, session)?,
        Ask::OpenCode => {
            let db = places.opencode.as_deref().ok_or("OpenCode isn't here")?;
            let provider = opencode_log::provider(db, session.unwrap_or_default())
                .map_err(|e| e.to_string())?
                .ok_or("This thread's provider isn't known")?;
            return ask_opencode(prompt, &provider, places);
        }
    };
    run(&words, prompt, places, TIMEOUT, &[])
}

/// Whether a project's own settings may put its Claude threads on another
/// provider than the user's.
pub(crate) fn claude_goes_elsewhere(folder: &Path) -> bool {
    folder_goes_elsewhere(&Ask::Claude, folder)
}

/// Ask the user's own Claude, on the model it's set to, with no tools (the
/// weekly review, week/).
pub(crate) fn ask_claude(prompt: String, timeout: Duration) -> Result<String, String> {
    let words = router::split_command(&CLAUDE.replace(" --model haiku", ""))?;
    run(&words, prompt, &places(&Ask::Claude)?, timeout, &[])
}

/// Suggest next prompts: the suggestions prompt (nextprompts.ts) to the
/// thread's own agent, or the `suggestCommand` CLI, its reply back as text.
/// `kind`, `session` and `folder` are the thread's.
#[tauri::command]
pub async fn suggest_prompts(
    prompt: String,
    kind: Option<String>,
    session: Option<String>,
    folder: Option<PathBuf>,
) -> Result<String, String> {
    let on = crate::settings::read_desktop_prefs()
        .get("suggestNext")
        .and_then(Value::as_bool)
        // On unless turned off (2026-12-21), as Orca has them.
        .unwrap_or(true);
    let ask = who(
        on,
        router::configured("suggestCommand").as_deref(),
        kind.as_deref(),
    )?;
    tauri::async_runtime::spawn_blocking(move || {
        let places = places(&ask)?;
        answer(ask, prompt, &Thread { session, folder }, &places)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "suggest_tests.rs"]
mod tests;
