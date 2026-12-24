//! Keeping the agent CLIs up to date: which of Claude Code, Codex, Pi and
//! OpenCode are on the login PATH, the version each reports, the newest
//! release on npm, and the command that updates it the way it was installed
//! (npm, pnpm, bun, Homebrew, or the CLI's own updater). The webview asks
//! soon after launch and then daily (agentCli.ts); nothing updates until you
//! click. A running thread keeps the copy it started with.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/agent-cli-update/agent-cli-update-agents.ts (install methods and
//! update commands) and agent-cli-updater-output.ts (output as plain text).

use crate::router::{login_path, run};
use serde::Serialize;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// An update's output lines as it runs, `{ id, line }`.
const PROGRESS_EVENT: &str = "agent-cli://update";
const VERSION_TIMEOUT: Duration = Duration::from_secs(15);
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(20);
/// npm or brew on a slow connection can take minutes, but not forever.
const UPDATE_TIMEOUT: Duration = Duration::from_secs(600);
/// Enough of an update's output to say why it failed.
const MAX_OUTPUT: usize = 16_000;

struct Cli {
    id: &'static str,
    name: &'static str,
    bin: &'static str,
    package: &'static str,
    /// Its own update command's arguments, and the first version that has it.
    own: Option<(&'static [&'static str], Option<&'static str>)>,
    /// Homebrew formulas and casks it ships as.
    kegs: &'static [&'static str],
}

const CLIS: &[Cli] = &[
    Cli {
        id: "claude",
        name: "Claude Code",
        bin: "claude",
        package: "@anthropic-ai/claude-code",
        own: Some((&["update"], None)),
        kegs: &["claude-code", "claude-code@latest"],
    },
    // Older builds read `codex update` as a prompt and start a session.
    Cli {
        id: "codex",
        name: "Codex",
        bin: "codex",
        package: "@openai/codex",
        own: Some((&["update"], Some("0.126.0"))),
        kegs: &["codex"],
    },
    // Pi ships on npm only and has no updater of its own.
    Cli {
        id: "pi",
        name: "Pi",
        bin: "pi",
        package: "@mariozechner/pi-coding-agent",
        own: None,
        kegs: &[],
    },
    // `opencode upgrade` follows how it was installed, and stays on its major.
    Cli {
        id: "opencode",
        name: "OpenCode",
        bin: "opencode",
        package: "opencode-ai",
        own: Some((&["upgrade"], None)),
        kegs: &["opencode"],
    },
];

/// How an installed CLI updates: the command, and whether the app runs it or
/// shows it for you to run.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    /// "npm", "pnpm", "bun", "brew", "own" (its own updater) or "manual".
    pub how: &'static str,
    pub words: Vec<String>,
    pub runnable: bool,
}

impl Plan {
    fn new(how: &'static str, words: &[&str], runnable: bool) -> Plan {
        let words = words.iter().map(|w| w.to_string()).collect();
        Plan {
            how,
            words,
            runnable,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliVersion {
    pub id: &'static str,
    pub name: &'static str,
    pub installed: String,
    /// The newest release, when it could be looked up.
    pub latest: Option<String>,
    /// `latest` is newer than `installed`.
    pub newer: bool,
    /// The update command, as you'd type it.
    pub command: String,
    pub runnable: bool,
    pub how: &'static str,
    /// Why the newest release couldn't be looked up.
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliUpdated {
    pub ok: bool,
    pub command: String,
    /// What the command printed, as plain text.
    pub output: String,
    /// The version it reports afterwards.
    pub version: Option<String>,
}

/// The first `1.2.3` or `1.2.3-beta.4` in a CLI's `--version` output
/// ("2.1.340 (Claude Code)", "codex-cli 0.46.0", "v1.0.3").
pub fn parse_version(text: &str) -> Option<String> {
    let b = text.as_bytes();
    let digits = |mut i: usize| {
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        (i > start).then_some(i)
    };
    let mut i = 0;
    while i < b.len() {
        let fresh = i == 0 || !(b[i - 1].is_ascii_digit() || b[i - 1] == b'.');
        if fresh && b[i].is_ascii_digit() {
            let core = digits(i)
                .filter(|&j| b.get(j) == Some(&b'.'))
                .and_then(|j| digits(j + 1))
                .filter(|&j| b.get(j) == Some(&b'.'))
                .and_then(|j| digits(j + 1));
            if let Some(mut end) = core {
                if b.get(end) == Some(&b'-') {
                    let pre = b[end + 1..]
                        .iter()
                        .take_while(|c| c.is_ascii_alphanumeric() || **c == b'.' || **c == b'-')
                        .count();
                    if pre > 0 {
                        end += 1 + pre;
                    }
                }
                return Some(text[i..end].trim_end_matches(['.', '-']).to_string());
            }
        }
        i += 1;
    }
    None
}

fn parts(v: &str) -> (Vec<u64>, Option<&str>) {
    let (core, pre) = match v.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (v, None),
    };
    (
        core.split('.').map(|n| n.parse().unwrap_or(0)).collect(),
        pre,
    )
}

/// `a` is a later release than `b`. A prerelease comes before its release.
pub fn is_newer(a: &str, b: &str) -> bool {
    let ((ca, pa), (cb, pb)) = (parts(a), parts(b));
    if ca != cb {
        return ca > cb;
    }
    match (pa, pb) {
        (None, Some(_)) => true,
        (Some(x), Some(y)) => {
            let num = |s: &str| {
                s.split('.')
                    .map(|p| p.parse::<u64>().ok())
                    .collect::<Vec<_>>()
            };
            num(x) > num(y)
        }
        _ => false,
    }
}

/// The global package a path inside `node_modules` belongs to.
fn npm_package(real: &str) -> Option<&str> {
    let rest = real.split_once("/node_modules/")?.1;
    let mut segs = rest.split('/');
    let first = segs.next().filter(|s| !s.is_empty())?;
    if first.starts_with('@') {
        let second = segs.next().filter(|s| !s.is_empty())?;
        Some(&rest[..first.len() + 1 + second.len()])
    } else {
        Some(first)
    }
}

/// `("--cask", "claude-code")` for a file inside a Homebrew cask, `("", "codex")`
/// for a formula; only the CLI's own kegs count, so a version manager's shim
/// isn't taken for the CLI.
fn brew_keg(cli: &Cli, real: &str) -> Option<(bool, &'static str)> {
    for (dir, cask) in [("/Caskroom/", true), ("/Cellar/", false)] {
        if let Some((_, rest)) = real.split_once(dir) {
            let keg = rest.split('/').next()?;
            return cli.kegs.iter().find(|k| **k == keg).map(|k| (cask, *k));
        }
    }
    None
}

/// OpenCode 2 is a new npm package; `opencode upgrade` keeps each on its own.
fn package_for(cli: &Cli, installed: &str) -> &'static str {
    if cli.id == "opencode" && !is_newer("2.0.0", installed) {
        "@opencode/cli"
    } else {
        cli.package
    }
}

/// How `cli`, at `installed`, whose file is really at `real`, is updated.
fn plan(cli: &Cli, installed: &str, real: &str) -> Plan {
    let real = real.replace('\\', "/");
    if let Some(pkg) = npm_package(&real) {
        let latest = format!("{pkg}@latest");
        return if real.contains("/.bun/") {
            Plan::new("bun", &["bun", "add", "-g", &latest], true)
        } else if real.contains("/pnpm/") {
            Plan::new("pnpm", &["pnpm", "add", "-g", &latest], true)
        } else {
            Plan::new("npm", &["npm", "install", "-g", &latest], true)
        };
    }
    if let Some((cask, keg)) = brew_keg(cli, &real) {
        let words: &[&str] = if cask {
            &["brew", "upgrade", "--cask", keg]
        } else {
            &["brew", "upgrade", keg]
        };
        return Plan::new("brew", words, true);
    }
    match cli.own {
        Some((args, since)) if since.is_none_or(|s| !is_newer(s, installed)) => {
            let words: Vec<&str> = std::iter::once(cli.bin)
                .chain(args.iter().copied())
                .collect();
            Plan::new("own", &words, true)
        }
        _ => {
            let latest = format!("{}@latest", package_for(cli, installed));
            Plan::new("manual", &["npm", "install", "-g", &latest], false)
        }
    }
}

/// `program`, the first match on `path`.
pub(crate) fn on_path(program: &str, path: &str) -> Option<PathBuf> {
    std::env::split_paths(path)
        .map(|dir| dir.join(program))
        .find(|p| p.is_file())
}

fn scratch_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("observatory-agent-cli");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn quiet(words: &[&str], path: &str, timeout: Duration) -> Result<String, String> {
    let words: Vec<String> = words.iter().map(|w| w.to_string()).collect();
    run(&words, String::new(), &scratch_dir(), path, timeout)
}

/// The newest release of `pkg`: npm's answer when npm is installed (it
/// follows your registry), else the public registry's, through curl.
fn latest_release(pkg: &str, path: &str) -> Result<String, String> {
    let text = if on_path("npm", path).is_some() {
        quiet(&["npm", "view", pkg, "version"], path, LOOKUP_TIMEOUT)?
    } else {
        let url = format!(
            "https://registry.npmjs.org/{}/latest",
            pkg.replace('/', "%2f")
        );
        let body = quiet(
            &["curl", "-fsSL", "--max-time", "15", &url],
            path,
            LOOKUP_TIMEOUT,
        )?;
        serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("version")?.as_str().map(str::to_string))
            .unwrap_or_default()
    };
    parse_version(&text).ok_or_else(|| format!("No version in the registry's reply for {pkg}"))
}

fn cli_by_id(id: &str) -> Option<&'static Cli> {
    CLIS.iter().find(|c| c.id == id)
}

/// The installed CLI's version and update plan, or None when it isn't installed.
fn installed(cli: &Cli, path: &str) -> Option<(String, Plan)> {
    let found = on_path(cli.bin, path)?;
    let text = quiet(&[found.to_str()?, "--version"], path, VERSION_TIMEOUT).ok()?;
    let version = parse_version(&text)?;
    let real = std::fs::canonicalize(&found).unwrap_or(found);
    let plan = plan(cli, &version, &real.to_string_lossy());
    Some((version, plan))
}

fn check_one(cli: &'static Cli, path: &str) -> Option<CliVersion> {
    let (version, plan) = installed(cli, path)?;
    let (latest, error) = match latest_release(package_for(cli, &version), path) {
        Ok(v) => (Some(v), None),
        Err(e) => (None, Some(e)),
    };
    Some(CliVersion {
        id: cli.id,
        name: cli.name,
        newer: latest.as_deref().is_some_and(|l| is_newer(l, &version)),
        installed: version,
        latest,
        command: plan.words.join(" "),
        runnable: plan.runnable,
        how: plan.how,
        error,
    })
}

/// Every installed CLI, checked side by side.
pub fn check(path: &str) -> Vec<CliVersion> {
    std::thread::scope(|s| {
        let jobs: Vec<_> = CLIS
            .iter()
            .map(|c| s.spawn(move || check_one(c, path)))
            .collect();
        jobs.into_iter()
            .filter_map(|j| j.join().ok().flatten())
            .collect()
    })
}

/// Text from a terminal as a person reads it afterwards: no colour codes,
/// and a line that redraws itself (a spinner, a progress bar) keeps only
/// its last frame.
pub fn plain_output(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('[') => {
                let mut params = String::new();
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        // A long move left sends the cursor back to the line's start.
                        if c == 'D' && params.len() >= 3 {
                            out.push('\r');
                        }
                        break;
                    }
                    params.push(c);
                }
            }
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\u{7}' || (c == '\u{1b}' && chars.next_if_eq(&'\\').is_some()) {
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out.split('\n')
        .map(|line| {
            line.split('\r')
                .rfind(|f| !f.trim().is_empty())
                .unwrap_or("")
                .trim_end()
        })
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

/// Run `words` with both outputs merged, calling `on_line` with each line
/// (or redrawn frame) as it comes. Whether it exited 0, and what it printed.
pub fn run_streaming(
    words: &[String],
    path: &str,
    timeout: Duration,
    mut on_line: impl FnMut(&str),
) -> (bool, String) {
    let Some((program, args)) = words.split_first() else {
        return (false, "The command is empty".into());
    };
    let Some(bin) = on_path(program, path) else {
        return (false, format!("Couldn't find {program} on your PATH."));
    };
    let child = Command::new(&bin)
        .args(args)
        .current_dir(scratch_dir())
        .env("PATH", path)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => return (false, format!("Couldn't run {program}: {e}")),
    };
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let pipes: [Box<dyn Read + Send>; 2] = [
        Box::new(child.stdout.take().expect("piped")),
        Box::new(child.stderr.take().expect("piped")),
    ];
    for mut pipe in pipes {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
    }
    drop(tx);
    let deadline = Instant::now() + timeout;
    let mut raw: Vec<u8> = Vec::new();
    let mut shown = String::new();
    let mut timed_out = false;
    let mut exited = false;
    loop {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(chunk) => {
                // Keep the end: that's where a failure says why.
                raw.extend_from_slice(&chunk);
                if raw.len() > MAX_OUTPUT * 4 {
                    raw.drain(..raw.len() - MAX_OUTPUT * 4);
                }
                let plain = plain_output(&String::from_utf8_lossy(&raw));
                let last = plain.lines().next_back().unwrap_or("").to_string();
                if !last.is_empty() && last != shown {
                    on_line(&last);
                    shown = last;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            // It has exited and gone quiet, but something it started still
            // holds its output open: that isn't worth waiting for.
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let gone = matches!(child.try_wait(), Ok(Some(_)));
                if gone && exited {
                    break;
                }
                exited = gone;
            }
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            timed_out = true;
            break;
        }
    }
    let status = child.wait();
    let mut output = crate::router::tail(&plain_output(&String::from_utf8_lossy(&raw)), MAX_OUTPUT);
    if timed_out {
        let secs = timeout.as_secs();
        let took = if secs >= 60 {
            format!("{} minutes", secs / 60)
        } else {
            format!("{secs}s")
        };
        output.push_str(&format!("\n\nStopped after {took} without finishing."));
        return (false, output.trim().to_string());
    }
    (status.is_ok_and(|s| s.success()), output)
}

/// Update one CLI the way it was installed, then read its version again: a
/// command that exits cleanly but leaves the version where it was hasn't
/// updated it, unless it was already on the newest release (Claude Code
/// updates itself in the background, so it can be by the time you click).
pub fn update(id: &str, path: &str, on_line: impl FnMut(&str)) -> Result<CliUpdated, String> {
    let cli = cli_by_id(id).ok_or_else(|| format!("No agent CLI called {id}"))?;
    let (before, plan) =
        installed(cli, path).ok_or_else(|| format!("{} isn't installed.", cli.name))?;
    let command = plan.words.join(" ");
    if !plan.runnable {
        return Err(format!("Run {command} yourself to update {}.", cli.name));
    }
    let (ran, mut output) = run_streaming(&plan.words, path, UPDATE_TIMEOUT, on_line);
    let version = installed(cli, path).map(|(v, _)| v);
    let newest = |v: &str| {
        latest_release(package_for(cli, v), path).is_ok_and(|latest| !is_newer(&latest, v))
    };
    let moved = version
        .as_deref()
        .is_some_and(|v| is_newer(v, &before) || (ran && newest(v)));
    if ran && !moved {
        let now = version.as_deref().unwrap_or("no version");
        output = format!("{output}\n\n{} still reports {now} afterwards.", cli.name)
            .trim()
            .to_string();
    }
    Ok(CliUpdated {
        ok: ran && moved,
        command,
        output,
        version,
    })
}

/// The installed agent CLIs, their versions and the newest releases.
#[tauri::command]
pub async fn agent_cli_versions() -> Result<Vec<CliVersion>, String> {
    tauri::async_runtime::spawn_blocking(|| check(login_path()))
        .await
        .map_err(|e| e.to_string())
}

/// Update one agent CLI, sending its output as it runs.
#[tauri::command]
pub async fn agent_cli_update(app: AppHandle, id: String) -> Result<CliUpdated, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ping = id.clone();
        update(&id, login_path(), |line| {
            let _ = app.emit(
                PROGRESS_EVENT,
                serde_json::json!({ "id": ping, "line": line }),
            );
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
