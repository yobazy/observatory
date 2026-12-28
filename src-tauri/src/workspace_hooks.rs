//! A project's worktree scripts (the card's Worktree scripts, workspaceHooks.ts):
//! a setup command run in a new worktree right after Observatory creates
//! it, and an archive command run just before Observatory removes one. Each
//! runs through `/bin/sh -c` in the worktree, with the login shell's PATH
//! and `OBSERVATORY_ROOT_PATH`, `OBSERVATORY_WORKTREE_PATH` and
//! `OBSERVATORY_WORKSPACE_NAME` set, for at most two minutes, its output
//! (stdout then stderr, capped) written to a log: setup's to
//! `.observatory/setup.log` in the worktree, where its thread can read it
//! (kept out of git through the repo's `info/exclude`), archive's under the
//! app's data folder, since the worktree is about to go. A repo's own
//! `orca.yaml` `scripts.setup` / `scripts.archive` can stand in when the
//! card has none and says to.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/workspace-hooks/hooks.ts, setup-hook-env-vars.ts

use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const TIMEOUT: Duration = Duration::from_secs(120);
/// The most output kept from each of stdout and stderr.
const MAX_OUTPUT: u64 = 1024 * 1024;
const LOG_DIR: &str = ".observatory";

#[derive(Serialize, Debug, PartialEq)]
pub struct HookRun {
    pub ok: bool,
    /// None when it was stopped (a signal, or the timeout).
    pub code: Option<i32>,
    pub timed_out: bool,
    pub log: PathBuf,
    /// The output's last few hundred characters, for the notice.
    pub tail: String,
}

/// The environment a script gets, beside the login PATH.
pub fn hook_env(root: &str, worktree: &str, name: &str) -> Vec<(&'static str, String)> {
    vec![
        ("OBSERVATORY_ROOT_PATH", root.to_string()),
        ("OBSERVATORY_WORKTREE_PATH", worktree.to_string()),
        ("OBSERVATORY_WORKSPACE_NAME", name.to_string()),
    ]
}

/// `orca.yaml`'s `scripts.setup` and `scripts.archive`: a plain value on the
/// key's line, or a `|` / `>` block indented under it. Anything else in the
/// file is ignored.
pub fn orca_scripts(text: &str) -> (Option<String>, Option<String>) {
    let lines: Vec<&str> = text.lines().collect();
    let indent = |l: &str| l.len() - l.trim_start().len();
    let mut out = (None, None);
    let Some(start) = lines
        .iter()
        .position(|l| l.trim_end() == "scripts:" && indent(l) == 0)
    else {
        return out;
    };
    let mut i = start + 1;
    while i < lines.len() {
        let line = lines[i];
        if !line.trim().is_empty() && indent(line) == 0 {
            break;
        }
        let t = line.trim();
        let key = ["setup", "archive"]
            .into_iter()
            .find(|k| t.starts_with(&format!("{k}:")));
        i += 1;
        let Some(key) = key else { continue };
        let own = indent(line);
        let value = t[key.len() + 1..].trim();
        let script = if value.starts_with('|') || value.starts_with('>') {
            let mut body = Vec::new();
            let mut block_indent = None;
            while i < lines.len() {
                let l = lines[i];
                if !l.trim().is_empty() && indent(l) <= own {
                    break;
                }
                if !l.trim().is_empty() {
                    let bi = *block_indent.get_or_insert(indent(l));
                    body.push(l.get(bi..).unwrap_or(l.trim_start()).to_string());
                } else {
                    body.push(String::new());
                }
                i += 1;
            }
            let joined = if value.starts_with('>') {
                body.join(" ")
            } else {
                body.join("\n")
            };
            joined.trim().to_string()
        } else {
            value.trim_matches(|c| c == '"' || c == '\'').to_string()
        };
        if !script.is_empty() {
            if key == "setup" {
                out.0 = Some(script);
            } else {
                out.1 = Some(script);
            }
        }
    }
    out
}

/// Keep `.observatory/` out of git for every worktree of the repo, through
/// the repo's shared `info/exclude`, once.
pub(crate) fn exclude_log_dir(worktree: &Path) {
    exclude(
        worktree,
        "/.observatory/",
        "Observatory's worktree script logs",
    );
}

/// Add `pattern` to the repo's shared `info/exclude` (under a `# note` line)
/// unless it's there already. Whether it was added.
pub(crate) fn exclude(worktree: &Path, pattern: &str, note: &str) -> bool {
    let Ok(common) = crate::git::git(
        worktree,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    ) else {
        return false;
    };
    let exclude = Path::new(common.trim()).join("info/exclude");
    let now = std::fs::read_to_string(&exclude).unwrap_or_default();
    let bare = pattern.trim_start_matches('/');
    if now.lines().any(|l| l.trim() == pattern || l.trim() == bare) {
        return false;
    }
    if let Some(dir) = exclude.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let sep = if now.is_empty() || now.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    std::fs::write(&exclude, format!("{now}{sep}# {note}\n{pattern}\n")).is_ok()
}

fn tail(s: &str, n: usize) -> String {
    crate::router::tail(s, n)
}

/// Run `script` in `cwd` with `env`, writing its output to `log`.
pub fn run_script(
    script: &str,
    cwd: &Path,
    env: &[(&'static str, String)],
    path: &str,
    log: &Path,
    timeout: Duration,
) -> HookRun {
    let fail = |why: String| HookRun {
        ok: false,
        code: None,
        timed_out: false,
        log: log.to_path_buf(),
        tail: why,
    };
    if let Some(dir) = log.parent() {
        if let Err(e) = std::fs::create_dir_all(dir) {
            return fail(e.to_string());
        }
    }
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c")
        .arg(script)
        .current_dir(cwd)
        .env("PATH", path)
        .env("GIT_TERMINAL_PROMPT", "0")
        .envs(env.iter().map(|(k, v)| (*k, v.as_str())))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Its own process group, so a timeout stops what it started too.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return fail(format!("couldn't start the script: {e}")),
    };
    // Each pipe is read on its own thread and handed back through a channel,
    // so a process the script left running (`npm run dev &`), which keeps the
    // pipe open, can't hold the result up after the script itself exits.
    let drain = |pipe: Box<dyn Read + Send>| {
        let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let mut pipe = pipe;
            let _ = pipe.by_ref().take(MAX_OUTPUT).read_to_end(&mut buf);
            let _ = tx.send(buf);
            let _ = std::io::copy(&mut pipe, &mut std::io::sink());
        });
        rx
    };
    let out = drain(Box::new(child.stdout.take().expect("piped")));
    let err = drain(Box::new(child.stderr.take().expect("piped")));
    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) if Instant::now() >= deadline => {
                timed_out = true;
                #[cfg(unix)]
                {
                    let group = format!("-{}", child.id());
                    let _ = Command::new("kill").args(["-TERM", "--", &group]).status();
                    std::thread::sleep(Duration::from_secs(2));
                    let _ = Command::new("kill").args(["-KILL", "--", &group]).status();
                }
                let _ = child.kill();
                break child.wait().ok();
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => break None,
        }
    };
    let collect = |rx: std::sync::mpsc::Receiver<Vec<u8>>| {
        rx.recv_timeout(Duration::from_secs(2))
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .unwrap_or_else(|_| "(more output from a process it left running isn't shown)".into())
    };
    let stdout = collect(out);
    let stderr = collect(err);
    let code = status.and_then(|s| s.code());
    let ok = !timed_out && code == Some(0);
    let mut text = format!("$ {script}\n{stdout}");
    if !stderr.trim().is_empty() {
        text.push_str(&format!("\n{stderr}"));
    }
    text.push_str(&match (timed_out, code) {
        (true, _) => format!("\n[stopped after {}s]\n", timeout.as_secs()),
        (false, Some(c)) => format!("\n[exit {c}]\n"),
        (false, None) => "\n[stopped by a signal]\n".into(),
    });
    let _ = std::fs::write(log, &text);
    HookRun {
        ok,
        code,
        timed_out,
        log: log.to_path_buf(),
        tail: tail(&text, 600),
    }
}

/// The script to run: the card's, else orca.yaml's when the card says to,
/// read from the project's main checkout (`root`), never the worktree an
/// agent works in and could have edited.
pub fn script_for(kind: &str, given: Option<&str>, orca: bool, root: &Path) -> Option<String> {
    if let Some(s) = given.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(s.to_string());
    }
    if !orca {
        return None;
    }
    let text = std::fs::read_to_string(root.join("orca.yaml")).ok()?;
    let (setup, archive) = orca_scripts(&text);
    if kind == "setup" {
        setup
    } else {
        archive
    }
}

/// Where a worktree's setup log goes.
pub(crate) fn setup_log(worktree: &Path) -> PathBuf {
    worktree.join(LOG_DIR).join("setup.log")
}

/// Run a worktree's setup script, keeping at the log's top the lines
/// shared_files.rs wrote just before.
pub fn run_setup(
    script: &str,
    worktree: &Path,
    env: &[(&'static str, String)],
    path: &str,
    timeout: Duration,
) -> HookRun {
    let log = setup_log(worktree);
    let before = std::fs::read_to_string(&log)
        .ok()
        .filter(|t| t.starts_with(crate::shared_files::LOG_HEAD));
    let run = run_script(script, worktree, env, path, &log, timeout);
    if let (Some(before), Ok(text)) = (before, std::fs::read_to_string(&log)) {
        let _ = std::fs::write(&log, format!("{before}{text}"));
    }
    run
}

/// Run a worktree's setup or archive script. None when it has none.
#[tauri::command]
pub async fn workspace_hook(
    kind: String,
    root: String,
    worktree: String,
    name: String,
    command: Option<String>,
    orca: bool,
) -> Result<Option<HookRun>, String> {
    if kind != "setup" && kind != "archive" {
        return Err(format!("no worktree script called {kind}"));
    }
    let wt = PathBuf::from(&worktree);
    if !wt.is_dir() {
        return Err(format!("{worktree} isn't a folder"));
    }
    let log = if kind == "setup" {
        setup_log(&wt)
    } else {
        let safe: String = name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' {
                    c
                } else {
                    '-'
                }
            })
            .collect();
        crate::app_dirs::data_dir()?
            .join("worktree-scripts")
            .join(format!("{safe}-archive.log"))
    };
    tauri::async_runtime::spawn_blocking(move || {
        let Some(script) = script_for(&kind, command.as_deref(), orca, Path::new(&root)) else {
            return Ok(None);
        };
        let env = hook_env(&root, &worktree, &name);
        let path = crate::router::login_path();
        Ok(Some(if kind == "setup" {
            exclude_log_dir(&wt);
            run_setup(&script, &wt, &env, path, TIMEOUT)
        } else {
            run_script(&script, &wt, &env, path, &log, TIMEOUT)
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("observatory-wshooks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_script_runs_in_the_worktree_with_the_env_and_logs_its_output() {
        let dir = temp("run");
        let log = dir.join(".observatory/setup.log");
        let env = hook_env("/r/shop", dir.to_str().unwrap(), "fix-login");
        let run = run_script(
            "echo root=$OBSERVATORY_ROOT_PATH name=$OBSERVATORY_WORKSPACE_NAME; pwd; echo oops >&2",
            &dir,
            &env,
            "/usr/bin:/bin",
            &log,
            TIMEOUT,
        );
        assert!(run.ok, "{run:?}");
        assert_eq!(run.code, Some(0));
        let text = std::fs::read_to_string(&log).unwrap();
        assert!(text.contains("root=/r/shop name=fix-login"), "{text}");
        assert!(text.contains(dir.file_name().unwrap().to_str().unwrap()));
        assert!(text.contains("oops"));
        assert!(text.ends_with("[exit 0]\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failing_or_slow_script_says_so() {
        let dir = temp("fail");
        let log = dir.join("x.log");
        let run = run_script(
            "echo nope; exit 3",
            &dir,
            &[],
            "/usr/bin:/bin",
            &log,
            TIMEOUT,
        );
        assert!(!run.ok);
        assert_eq!(run.code, Some(3));
        assert!(run.tail.contains("nope") && run.tail.contains("[exit 3]"));
        let started = Instant::now();
        let slow = run_script(
            "sleep 30",
            &dir,
            &[],
            "/usr/bin:/bin",
            &log,
            Duration::from_millis(300),
        );
        assert!(slow.timed_out && !slow.ok);
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(std::fs::read_to_string(&log)
            .unwrap()
            .contains("[stopped after 0s]"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_process_the_script_leaves_running_doesnt_hold_it_up() {
        let dir = temp("bg");
        let log = dir.join("x.log");
        let started = Instant::now();
        let run = run_script(
            "echo started; sleep 30 &",
            &dir,
            &[],
            "/usr/bin:/bin",
            &log,
            TIMEOUT,
        );
        assert!(run.ok, "{run:?}");
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "{:?}",
            started.elapsed()
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn orca_yaml_scripts_are_read_as_plain_values_or_blocks() {
        let yaml = "name: shop\nscripts:\n  setup: |\n    pnpm install\n    cp ../.env .env\n  archive: \"echo bye\"\nother: 1\n";
        assert_eq!(
            orca_scripts(yaml),
            (
                Some("pnpm install\ncp ../.env .env".into()),
                Some("echo bye".into())
            )
        );
        assert_eq!(
            orca_scripts("scripts:\n  setup: >\n    npm\n    ci\n"),
            (Some("npm ci".into()), None)
        );
        assert_eq!(orca_scripts("other:\n  setup: no\n"), (None, None));
        assert_eq!(orca_scripts(""), (None, None));
    }

    #[test]
    fn the_cards_script_comes_first_and_orca_yaml_only_when_asked() {
        let dir = temp("pick");
        std::fs::write(dir.join("orca.yaml"), "scripts:\n  setup: make\n").unwrap();
        assert_eq!(
            script_for("setup", Some(" npm ci "), true, &dir).as_deref(),
            Some("npm ci")
        );
        assert_eq!(
            script_for("setup", None, true, &dir).as_deref(),
            Some("make")
        );
        assert_eq!(script_for("setup", Some(""), false, &dir), None);
        assert_eq!(script_for("archive", None, true, &dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_log_folder_is_excluded_from_git_once() {
        let dir = temp("exclude");
        let ok = Command::new("git")
            .arg("-C")
            .arg(&dir)
            .args(["init", "-q"])
            .status()
            .unwrap();
        assert!(ok.success());
        exclude_log_dir(&dir);
        exclude_log_dir(&dir);
        let text = std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap();
        assert_eq!(text.matches("/.observatory/").count(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
