//! Dispatch's router: the to-do list goes to the user's agent CLI in
//! headless mode (`claude -p`, `codex exec`, ...) with the prompt on stdin,
//! and its reply comes back for the webview to read as a plan. Which CLI is
//! the desktop app's `routerCommand` pref. It's split into words and run
//! directly, never through a shell, in an empty folder of its own. The
//! tagging prompt (tagging.ts) runs the same way, through `tagCommand`, and
//! so does the triage queue (triage.ts), through `triageCommand`. The Read
//! view's next-prompt suggestions pick their own command (suggest.rs).
//! The Matrix's Suggest scores (riceSuggest.ts) goes through `tagCommand` too,
//! with a cheap model when it isn't set.

use serde_json::Value;
use std::io::{Read, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Plain `claude -p`, minus what a router call doesn't need: no session
/// saved to history or usage scans, and no tools, since it only reads the
/// prompt and replies. A `routerCommand` pref replaces it whole.
pub const DEFAULT_COMMAND: &str = r#"claude -p --no-session-persistence --tools """#;
/// Matches DEFAULT_TRIAGE_COMMAND in triage.ts: a cheap model, no saved
/// session, and no tools, since it only reads the thread tails it's given.
const TRIAGE_COMMAND: &str = r#"claude -p --model haiku --no-session-persistence --tools """#;
/// Routing a long list on a slow model can take a while, but not forever.
const TIMEOUT: Duration = Duration::from_secs(120);
/// Far more than any plan; the rest of a runaway reply is dropped.
const MAX_OUTPUT: u64 = 1024 * 1024;
/// How long output is still read once a command run apart has ended.
const LEFT_OPEN: Duration = Duration::from_secs(1);
/// How much of stderr a failure shows.
const MAX_ERROR: usize = 600;

/// The command line as words: whitespace splits, single and double quotes
/// group, a backslash escapes the next character. Err on an open quote.
pub fn split_command(line: &str) -> Result<Vec<String>, String> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut in_word = false;
    let mut quote: Option<char> = None;
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some('"'), '\\') | (None, '\\') => {
                if let Some(next) = chars.next() {
                    word.push(next);
                }
                in_word = true;
            }
            (Some(_), c) => word.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                in_word = true;
            }
            (None, c) if c.is_whitespace() => {
                if in_word {
                    words.push(std::mem::take(&mut word));
                    in_word = false;
                }
            }
            (None, c) => {
                word.push(c);
                in_word = true;
            }
        }
    }
    if quote.is_some() {
        return Err("The command has an unclosed quote".into());
    }
    if in_word {
        words.push(word);
    }
    Ok(words)
}

/// The PATH a login shell sets up: an app opened from Finder has almost
/// none, and agent CLIs (node scripts, often) need it to find what they run.
/// Read once; the app's own PATH when the shell can't be asked.
pub(crate) fn login_path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        Command::new(shell)
            .args(["-l", "-c", "printf %s \"$PATH\""])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| std::env::var("PATH").unwrap_or_default())
    })
}

/// `program` as a file to run: a path as given, else the first match on `path`.
fn resolve(program: &str, path: &str) -> Option<PathBuf> {
    if program.contains('/') {
        let p = PathBuf::from(program);
        return p.is_file().then_some(p);
    }
    std::env::split_paths(path)
        .map(|dir| dir.join(program))
        .find(|p| p.is_file())
}

/// A command pref from desktop.json, when it's set.
pub(crate) fn configured(key: &str) -> Option<String> {
    crate::settings::read_desktop_prefs()
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .map(str::to_string)
}

/// An empty folder to run in, so the CLI picks up no project's notes.
pub(crate) fn neutral_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("observatory-router");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub(crate) fn tail(text: &str, max: usize) -> String {
    let text = text.trim();
    let start = text.len().saturating_sub(max);
    let start = (start..=text.len())
        .find(|&i| text.is_char_boundary(i))
        .unwrap_or(0);
    let cut = &text[start..];
    if start > 0 {
        format!("…{cut}")
    } else {
        cut.to_string()
    }
}

/// Run `words` with `input` on stdin in `cwd`: stdout, or a readable error.
pub(crate) fn run(
    words: &[String],
    input: String,
    cwd: &Path,
    path: &str,
    timeout: Duration,
) -> Result<String, String> {
    run_in(words, input, cwd, path, timeout, false, |_| {})
}

/// `run`, away from the app: in a session of its own, with no terminal to
/// wait on, and what it leaves running is stopped with it. `prepare` has a
/// last word on the command.
pub(crate) fn run_apart(
    words: &[String],
    input: String,
    cwd: &Path,
    path: &str,
    timeout: Duration,
    prepare: impl FnOnce(&mut Command),
) -> Result<String, String> {
    run_in(words, input, cwd, path, timeout, true, |c| {
        prepare(c);
        // SAFETY: setsid is async-signal-safe and touches no memory.
        unsafe {
            c.pre_exec(|| match setsid() {
                -1 => Err(std::io::Error::last_os_error()),
                _ => Ok(()),
            });
        }
    })
}

extern "C" {
    fn setsid() -> i32;
}

fn run_in(
    words: &[String],
    input: String,
    cwd: &Path,
    path: &str,
    timeout: Duration,
    apart: bool,
    prepare: impl FnOnce(&mut Command),
) -> Result<String, String> {
    let (program, args) = words.split_first().ok_or("The command is empty")?;
    let bin = resolve(program, path).ok_or_else(|| {
        format!(
            "Couldn't find {program}. Install it, or set a command in Settings that's installed."
        )
    })?;
    let mut command = Command::new(&bin);
    command
        .args(args)
        .current_dir(cwd)
        .env("PATH", path)
        .env("NO_COLOR", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    prepare(&mut command);
    let mut child = command
        .spawn()
        .map_err(|e| format!("Couldn't run {program}: {e}"))?;
    let mut stdin = child.stdin.take().expect("piped");
    std::thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    // Read up to the cap, then keep draining so the child never blocks on a full pipe.
    let drain = |mut pipe: Box<dyn Read + Send>| {
        let kept = Arc::new(Mutex::new(Vec::new()));
        let into = kept.clone();
        let reader = std::thread::spawn(move || {
            let mut chunk = [0; 8192];
            while let Ok(n @ 1..) = pipe.read(&mut chunk) {
                let mut kept = into.lock().unwrap_or_else(|e| e.into_inner());
                let room = (MAX_OUTPUT as usize).saturating_sub(kept.len());
                kept.extend_from_slice(&chunk[..n.min(room)]);
            }
        });
        (reader, kept)
    };
    // What a pipe gave. Something the command left running can hold it open,
    // which a command run apart isn't waited for.
    let said = |(reader, kept): (std::thread::JoinHandle<()>, Arc<Mutex<Vec<u8>>>)| {
        let until = Instant::now() + LEFT_OPEN;
        while apart && !reader.is_finished() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        if !apart || reader.is_finished() {
            let _ = reader.join();
        }
        let kept = kept.lock().unwrap_or_else(|e| e.into_inner());
        String::from_utf8_lossy(&kept).into_owned()
    };
    let out = drain(Box::new(child.stdout.take().expect("piped")));
    let err = drain(Box::new(child.stderr.take().expect("piped")));
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if Instant::now() >= deadline => {
                if apart {
                    crate::review::kill_group(child.id());
                }
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "{program} took longer than {}s to reply",
                    timeout.as_secs()
                ));
            }
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    };
    if apart {
        crate::review::kill_group(child.id());
    }
    let stdout = said(out);
    if !status.success() {
        let stderr = said(err);
        let why = if stderr.trim().is_empty() {
            &stdout
        } else {
            &stderr
        };
        let why = tail(why, MAX_ERROR);
        let code = status
            .code()
            .map_or_else(|| "was stopped".to_string(), |c| format!("exited with {c}"));
        return Err(if why.is_empty() {
            format!("{program} {code}")
        } else {
            format!("{program} {code}: {why}")
        });
    }
    if stdout.trim().is_empty() {
        return Err(format!("{program} replied with nothing"));
    }
    Ok(stdout)
}

/// Route a to-do list: the router prompt (router.ts) to the configured CLI,
/// its reply back as text.
#[tauri::command]
pub async fn route_list(prompt: String) -> Result<String, String> {
    let words = router_words(configured("routerCommand").as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        run(&words, prompt, &neutral_dir(), login_path(), TIMEOUT)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The router command as words: the user's, when set, or the default.
fn router_words(command: Option<&str>) -> Result<Vec<String>, String> {
    split_command(command.unwrap_or(DEFAULT_COMMAND))
}

/// The tagging command as words; Err when it isn't set, since tagging has
/// no default and is off until it is.
fn tag_words(command: Option<&str>) -> Result<Vec<String>, String> {
    let words = split_command(command.unwrap_or_default())?;
    if words.is_empty() {
        return Err("No tagging command is set".into());
    }
    Ok(words)
}

/// Tag threads: the tagging prompt (tagging.ts) to the `tagCommand` CLI,
/// its reply back as text.
#[tauri::command]
pub async fn tag_threads(prompt: String) -> Result<String, String> {
    let words = tag_words(configured("tagCommand").as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        run(&words, prompt, &neutral_dir(), login_path(), TIMEOUT)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The scoring command as words: the tagging command when it's set, else
/// the triage default (a cheap model, no saved session, no tools).
fn score_words(command: Option<&str>) -> Result<Vec<String>, String> {
    split_command(command.unwrap_or(TRIAGE_COMMAND))
}

/// Suggest RICE scores for ideas: the scoring prompt (riceSuggest.ts) to
/// the `tagCommand` CLI, or the default, its reply back as text.
#[tauri::command]
pub async fn score_ideas(prompt: String) -> Result<String, String> {
    let words = score_words(configured("tagCommand").as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        run(&words, prompt, &neutral_dir(), login_path(), TIMEOUT)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The triage command as words: Err unless triage is turned on, since every
/// pass is a model call; a cheap model when no command is set.
fn triage_words(on: bool, command: Option<&str>) -> Result<Vec<String>, String> {
    if !on {
        return Err("The triage queue is off".into());
    }
    split_command(command.unwrap_or(TRIAGE_COMMAND))
}

/// Triage threads: the triage prompt (triage.ts) to the `triageCommand` CLI,
/// its reply back as text.
#[tauri::command]
pub async fn triage_threads(prompt: String) -> Result<String, String> {
    let on = crate::settings::read_desktop_prefs()
        .get("triageOn")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let words = triage_words(on, configured("triageCommand").as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        run(&words, prompt, &neutral_dir(), login_path(), TIMEOUT)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(s: &str) -> Vec<String> {
        split_command(s).unwrap()
    }

    #[test]
    fn splits_commands_without_a_shell() {
        assert_eq!(words("claude -p"), ["claude", "-p"]);
        assert_eq!(
            words("  codex   exec --skip-git-repo-check "),
            ["codex", "exec", "--skip-git-repo-check"]
        );
        assert_eq!(
            words(r#"claude -p --tools "" --model 'claude haiku'"#),
            ["claude", "-p", "--tools", "", "--model", "claude haiku"]
        );
        assert_eq!(words(r"a\ b c"), ["a b", "c"]);
        assert_eq!(words("echo $HOME; rm"), ["echo", "$HOME;", "rm"]);
        assert!(split_command("claude \"-p").is_err());
        assert!(words("   ").is_empty());
    }

    #[test]
    fn triage_is_off_until_turned_on_then_a_cheap_model_without_tools() {
        assert_eq!(
            triage_words(false, None).unwrap_err(),
            "The triage queue is off"
        );
        assert!(triage_words(false, Some("codex exec")).is_err());
        assert_eq!(
            triage_words(true, None).unwrap(),
            [
                "claude",
                "-p",
                "--model",
                "haiku",
                "--no-session-persistence",
                "--tools",
                ""
            ]
        );
        assert_eq!(
            triage_words(true, Some("codex exec --skip-git-repo-check")).unwrap(),
            ["codex", "exec", "--skip-git-repo-check"]
        );
        let command = r#"sh -c 'cat >/dev/null; echo "{\"sessions\":[]}"'"#;
        let out = run(
            &triage_words(true, Some(command)).unwrap(),
            "the triage prompt".into(),
            &neutral_dir(),
            "/bin:/usr/bin",
            TIMEOUT,
        );
        assert_eq!(out.unwrap().trim(), r#"{"sessions":[]}"#);
    }

    #[test]
    fn finds_programs_on_the_given_path() {
        assert_eq!(
            resolve("sh", "/nowhere:/bin"),
            Some(PathBuf::from("/bin/sh"))
        );
        assert_eq!(resolve("/bin/sh", ""), Some(PathBuf::from("/bin/sh")));
        assert_eq!(resolve("no-such-router-cli", "/bin:/usr/bin"), None);
    }

    fn sh(script: &str) -> Vec<String> {
        vec!["sh".into(), "-c".into(), script.into()]
    }

    #[test]
    fn returns_stdout_with_the_prompt_on_stdin() {
        let out = run(
            &sh("cat"),
            "{\"tasks\":[]}".into(),
            &neutral_dir(),
            "/bin:/usr/bin",
            TIMEOUT,
        );
        assert_eq!(out.unwrap(), "{\"tasks\":[]}");
    }

    #[test]
    fn reports_failures_readably() {
        let path = "/bin:/usr/bin";
        let err = run(
            &sh("echo nope >&2; exit 3"),
            String::new(),
            &neutral_dir(),
            path,
            TIMEOUT,
        )
        .unwrap_err();
        assert_eq!(err, "sh exited with 3: nope");
        let err = run(&sh("true"), String::new(), &neutral_dir(), path, TIMEOUT).unwrap_err();
        assert_eq!(err, "sh replied with nothing");
        let err = run(
            &["no-such-router-cli".into()],
            String::new(),
            &neutral_dir(),
            path,
            TIMEOUT,
        )
        .unwrap_err();
        assert!(err.starts_with("Couldn't find no-such-router-cli"), "{err}");
        let err = run(
            &sh("sleep 5"),
            String::new(),
            &neutral_dir(),
            path,
            Duration::from_millis(300),
        )
        .unwrap_err();
        assert!(err.contains("took longer"), "{err}");
    }

    #[test]
    fn caps_the_output() {
        let out = run(
            &sh("head -c 3000000 /dev/zero"),
            String::new(),
            &neutral_dir(),
            "/bin:/usr/bin",
            TIMEOUT,
        )
        .unwrap();
        assert_eq!(out.len() as u64, MAX_OUTPUT);
    }

    #[test]
    fn tags_through_the_tagging_command_and_not_without_one() {
        let command = r#"sh -c 'cat >/dev/null; echo "{\"threads\":[]}"'"#;
        let words = tag_words(Some(command)).unwrap();
        let out = run(
            &words,
            "the tagging prompt".into(),
            &neutral_dir(),
            "/bin:/usr/bin",
            TIMEOUT,
        );
        assert_eq!(out.unwrap().trim(), r#"{"threads":[]}"#);
        assert_eq!(tag_words(None).unwrap_err(), "No tagging command is set");
        assert_eq!(
            tag_words(Some("  ")).unwrap_err(),
            "No tagging command is set"
        );
    }

    #[test]
    fn scores_through_the_tagging_command_or_a_cheap_model_without_one() {
        assert_eq!(
            score_words(None).unwrap(),
            [
                "claude",
                "-p",
                "--model",
                "haiku",
                "--no-session-persistence",
                "--tools",
                ""
            ]
        );
        assert_eq!(
            score_words(Some("codex exec --skip-git-repo-check")).unwrap(),
            ["codex", "exec", "--skip-git-repo-check"]
        );
    }

    #[test]
    fn the_default_router_saves_no_session_and_uses_no_tools() {
        assert_eq!(
            router_words(None).unwrap(),
            ["claude", "-p", "--no-session-persistence", "--tools", ""]
        );
        // A command set in Settings is run as typed, flags and all.
        assert_eq!(
            router_words(Some("codex exec --skip-git-repo-check")).unwrap(),
            ["codex", "exec", "--skip-git-repo-check"]
        );
        assert_eq!(router_words(Some("claude -p")).unwrap(), ["claude", "-p"]);
    }

    /// One real call of the default router: `cargo test -- --ignored router_smoke`.
    #[test]
    #[ignore]
    fn router_smoke() {
        let words = split_command(DEFAULT_COMMAND).unwrap();
        let out = run(
            &words,
            "Reply with this JSON only: {\"tasks\":[]}".into(),
            &neutral_dir(),
            login_path(),
            TIMEOUT,
        );
        let out = out.unwrap();
        assert!(out.contains("tasks"), "{out}");
    }
}
