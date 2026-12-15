//! The command a thread runs: `observatory spawn`, `observatory machines`
//! and `observatory projects --on <machine>`. It reads its arguments, asks
//! this machine's Observatory over its socket (endpoint.rs) with the token in
//! the environment, and says the answer in a line or a list.

use super::{socket_path, TOKEN_VAR};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

pub const SPAWN: &str = "spawn";
pub const MACHINES: &str = "machines";
pub const PROJECTS: &str = "projects";

pub const USAGE: &str =
    "Usage: observatory spawn --on <machine> --project <name> [--worktree <branch> [--base <ref>]]
                         [--kind claude|codex] [--model <id>] [--effort <level>] \"<task>\"
       observatory machines                  the machines --on takes
       observatory projects --on <machine>   the projects there

Starts a thread on another machine you've paired in Settings › Machines, with
the task as its first prompt, and prints its name and id. --model and --effort
are for that thread only; without them it starts on Settings' for the kind. It runs inside an
Observatory thread, which has the token it needs.";

/// How long the answer may take: a new worktree on a big repo is slow.
const WAIT: Duration = Duration::from_secs(150);

/// What a thread asks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "lowercase")]
pub enum Ask {
    Machines,
    Projects { on: String },
    Spawn(Spawn),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Spawn {
    pub on: String,
    pub project: String,
    #[serde(default)]
    pub worktree: Option<String>,
    #[serde(default)]
    pub base: Option<String>,
    pub kind: String,
    pub task: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

/// The flags each command takes a value for.
const VALUED: &[&str] = &[
    "--on",
    "--project",
    "--worktree",
    "--base",
    "--kind",
    "--model",
    "--effort",
];

/// `args` as an Ask, or a one-line reason it isn't one.
pub fn parse(args: &[String]) -> Result<Ask, String> {
    let (cmd, rest) = args
        .split_first()
        .ok_or("Say what to do: spawn, machines or projects.")?;
    let mut flags: Vec<(String, String)> = Vec::new();
    let mut words: Vec<String> = Vec::new();
    let mut it = rest.iter();
    let mut flags_done = false;
    while let Some(a) = it.next() {
        if flags_done || !a.starts_with("--") {
            words.push(a.clone());
            continue;
        }
        if a == "--" {
            flags_done = true;
            continue;
        }
        let (name, value) = match a.split_once('=') {
            Some((n, v)) => (n.to_string(), Some(v.to_string())),
            None => (a.clone(), None),
        };
        if !VALUED.contains(&name.as_str()) {
            return Err(format!("{name} isn't something observatory {cmd} takes."));
        }
        let value = match value {
            Some(v) => v,
            None => it.next().cloned().ok_or(format!("{name} needs a value."))?,
        };
        if value.trim().is_empty() {
            return Err(format!("{name} needs a value."));
        }
        flags.push((name, value.trim().to_string()));
    }
    let get = |name: &str| {
        flags
            .iter()
            .rev()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.clone())
    };
    let allow = |ok: &[&str]| match flags.iter().find(|(n, _)| !ok.contains(&n.as_str())) {
        Some((n, _)) => Err(format!("{n} isn't something observatory {cmd} takes.")),
        None => Ok(()),
    };
    let on = || {
        get("--on").ok_or_else(|| {
            "Which machine? Add --on <machine> (observatory machines lists them).".to_string()
        })
    };
    match cmd.as_str() {
        MACHINES => {
            allow(&[])?;
            if let Some(w) = words.first() {
                return Err(format!("observatory machines takes nothing more, not {w}."));
            }
            Ok(Ask::Machines)
        }
        PROJECTS => {
            allow(&["--on"])?;
            if let Some(w) = words.first() {
                return Err(format!("observatory projects takes only --on, not {w}."));
            }
            Ok(Ask::Projects { on: on()? })
        }
        SPAWN => {
            let on = on()?;
            let project = get("--project").ok_or_else(|| {
                format!("Which project? Add --project <name> (observatory projects --on {on} lists them).")
            })?;
            let kind = get("--kind").unwrap_or_else(|| "claude".into());
            if kind != "claude" && kind != "codex" {
                return Err(format!("--kind is claude or codex, not {kind}."));
            }
            let (model, effort) = (get("--model"), get("--effort"));
            crate::serve::spawn::check_launch(&kind, model.as_deref(), effort.as_deref())?;
            let worktree = get("--worktree");
            let base = get("--base");
            if base.is_some() && worktree.is_none() {
                return Err(
                    "--base goes with --worktree <branch>: it's where the new branch starts."
                        .into(),
                );
            }
            let task = words.join(" ").trim().to_string();
            if task.is_empty() {
                return Err("What should it do? Give the task last, in quotes.".into());
            }
            Ok(Ask::Spawn(Spawn {
                on,
                project,
                worktree,
                base,
                kind,
                task,
                model,
                effort,
            }))
        }
        other => Err(format!(
            "observatory {other} isn't a command here: spawn, machines or projects."
        )),
    }
}

/// The line sent to the socket: the ask, the token and who's asking. No
/// token, no line: the command runs only inside an Observatory thread.
pub fn request(ask: &Ask, token: Option<&str>, from: Option<&str>) -> Result<String, String> {
    let token = token.map(str::trim).filter(|t| !t.is_empty()).ok_or_else(|| {
        format!("{TOKEN_VAR} isn't set, so this can't start anything. observatory spawn runs inside an Observatory thread, which has it.")
    })?;
    let mut line = serde_json::to_value(ask).map_err(|e| e.to_string())?;
    line["token"] = json!(token);
    if let Some(from) = from.filter(|f| !f.trim().is_empty()) {
        line["from"] = json!(from);
    }
    Ok(line.to_string())
}

/// What the command prints for an answer.
pub fn say(ask: &Ask, ok: &Value) -> String {
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match ask {
        Ask::Machines => {
            let list = ok
                .get("machines")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if list.is_empty() {
                return "No other machines yet: add one in Settings › Machines.".into();
            }
            list.iter()
                .map(|m| match m.get("paired").and_then(Value::as_bool) {
                    Some(true) => s(m, "name"),
                    _ => format!(
                        "{} (not paired: pair it in Settings › Machines)",
                        s(m, "name")
                    ),
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        Ask::Projects { on } => {
            let names: Vec<String> = ok
                .get("projects")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
            if names.is_empty() {
                format!("{on} has no projects yet.")
            } else {
                names.join("\n")
            }
        }
        Ask::Spawn(sp) => format!(
            "Started {} on {} in {} ({}): {}",
            s(ok, "name"),
            sp.on,
            s(ok, "project"),
            s(ok, "branch"),
            s(ok, "id")
        ),
    }
}

/// One line to the socket at `path`, and its answer: `ok`, or the reason.
fn call(path: &Path, line: &str) -> Result<Value, String> {
    let mut stream = UnixStream::connect(path).map_err(|_| {
        "Observatory isn't running on this machine (the app, or observatory serve), so nothing can start.".to_string()
    })?;
    stream
        .set_read_timeout(Some(WAIT))
        .map_err(|e| e.to_string())?;
    stream
        .write_all(format!("{line}\n").as_bytes())
        .map_err(|e| e.to_string())?;
    let mut answer = String::new();
    BufReader::new(&stream)
        .read_line(&mut answer)
        .map_err(|_| "Observatory didn't answer in time.".to_string())?;
    let v: Value = serde_json::from_str(&answer)
        .map_err(|_| "Observatory's answer wasn't one this command reads.".to_string())?;
    match (v.get("ok"), v.get("err")) {
        (Some(ok), _) => Ok(ok.clone()),
        (_, Some(err)) => Err(err.as_str().unwrap_or("It refused.").to_string()),
        _ => Err("Observatory's answer wasn't one this command reads.".into()),
    }
}

pub fn run(args: &[String]) -> i32 {
    if args.iter().any(|a| a == "-h" || a == "--help") {
        println!("{USAGE}");
        return 0;
    }
    let ask = match parse(args) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("observatory: {e}\n\n{USAGE}");
            return 2;
        }
    };
    let token = std::env::var(TOKEN_VAR).ok();
    let from = std::env::var("NEBULA_AGENT_ID").ok();
    let answer = request(&ask, token.as_deref(), from.as_deref())
        .and_then(|line| call(&socket_path(), &line));
    match answer {
        Ok(ok) => {
            println!("{}", say(&ask, &ok));
            0
        }
        Err(e) => {
            eprintln!("observatory: {e}");
            1
        }
    }
}
