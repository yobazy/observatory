//! The assistant (S97): one Claude thread you text from the phone's Chat
//! tab, as Claude Duet has. It lives on the machine set as its home (pc,
//! the always-on one, by default), in a folder of its own
//! (`~/.local/share/observatory/assistant/`), and `observatory serve` there
//! starts it and keeps it alive (watch.rs): restarted if it ends, made again
//! if it's gone. A lease (health/lease.rs) keeps that to one process per
//! daemon.
//!
//! The serve writes the folder's CLAUDE.md once (answer like a text, longer
//! work into tasks) and never again, so an edit of yours stays. Beside it,
//! `context.md` is the serve's to refresh (context.rs): the projects and
//! threads on each machine, by where they stand. The assistant starts tasks
//! with nebula's own orchestrator commands, so it needs no app open: its
//! thread is nebula's orchestrator row, which the daemon lets spawn.
//!
//! Whether it runs here is this machine's `assistantOn` pref
//! (desktop.json), which the phone's Settings writes; unset, a Linux machine
//! (pc) runs it and a Mac doesn't.

pub mod context;
pub mod plan;
pub mod run;
pub mod watch;

#[cfg(test)]
mod tests;

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// The lease's name: its files are `assistant-<daemon>.lock` and `.serve`.
pub const LEASE: &str = "assistant";
/// What its thread and project are called.
pub const NAME: &str = "Assistant";
/// The instructions the serve writes once.
pub const CLAUDE_MD: &str = include_str!("CLAUDE.md");
/// Its permissions, written once beside CLAUDE.md: the orchestrator
/// commands it starts and reads tasks with, without a prompt each time.
const SETTINGS: &str = r#"{
  "permissions": {
    "allow": [
      "Bash(nebula orchestrator spawn:*)",
      "Bash(nebula orchestrator list:*)",
      "Bash(nebula orchestrator read:*)",
      "Read(./context.md)"
    ]
  }
}
"#;

/// The assistant's folder: `$XDG_DATA_HOME/observatory/assistant`, else
/// `~/.local/share/…`, on a Mac too. The phone and Tasks (taskStates.ts)
/// know its thread by the folder's end, `/observatory/assistant`.
pub fn folder() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| dirs::home_dir().map(|h| h.join(".local/share")))?;
    Some(base.join("observatory").join("assistant"))
}

/// Whether `repo` is the assistant's folder (its project), by the folder's
/// end, as the phone and Tasks tell it.
pub fn is_its_folder(repo: &str) -> bool {
    repo.trim_end_matches('/')
        .ends_with("/observatory/assistant")
}

/// Whether this machine's prefs turn the assistant on: `assistantOn`, else
/// on for Linux (pc, which is always on) and off for a Mac.
pub fn on_in(prefs: &Value) -> bool {
    prefs
        .get("assistantOn")
        .and_then(Value::as_bool)
        .unwrap_or(cfg!(target_os = "linux"))
}

/// The machine the prefs say the assistant lives on, if they say.
pub fn home_in(prefs: &Value) -> Option<String> {
    prefs
        .get("assistantHome")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|h| !h.is_empty())
        .map(String::from)
}

/// Which of its files the serve wrote just now.
#[derive(Debug, Default, PartialEq)]
pub struct Wrote {
    pub claude_md: bool,
    pub settings: bool,
}

/// The folder, its CLAUDE.md and its `.claude/settings.json`, each made
/// only when it isn't there: what's there is the user's.
pub fn ensure_files(dir: &Path) -> Result<Wrote, String> {
    std::fs::create_dir_all(dir.join(".claude")).map_err(|e| e.to_string())?;
    let once = |path: PathBuf, text: &str| -> Result<bool, String> {
        if path.exists() {
            return Ok(false);
        }
        std::fs::write(&path, text).map_err(|e| format!("{}: {e}", path.display()))?;
        Ok(true)
    };
    Ok(Wrote {
        claude_md: once(dir.join("CLAUDE.md"), CLAUDE_MD)?,
        settings: once(dir.join(".claude/settings.json"), SETTINGS)?,
    })
}

/// Write `context.md` when it says something new. True when written.
pub fn refresh_context(dir: &Path, text: &str) -> Result<bool, String> {
    let path = dir.join("context.md");
    if std::fs::read_to_string(&path).ok().as_deref() == Some(text) {
        return Ok(false);
    }
    std::fs::write(&path, text).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(true)
}

/// What the serve says of the assistant here, for the phone's Chat and
/// Settings.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// This machine's prefs turn it on.
    pub on: bool,
    /// This process keeps it (it holds the lease).
    pub kept: bool,
    /// Its thread, once there is one.
    pub agent_id: Option<String>,
    pub folder: Option<String>,
    /// Why it isn't running, when it isn't: in a line.
    pub why: Option<String>,
    /// The machine this one's prefs say the assistant lives on
    /// (`assistantHome`, which the phone writes, S98).
    pub home: Option<String>,
}

fn status_cell() -> &'static Mutex<Status> {
    static S: OnceLock<Mutex<Status>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(Status::default()))
}

pub(crate) fn set_status(s: Status) {
    if let Ok(mut cell) = status_cell().lock() {
        *cell = s;
    }
}

/// `assistant_status`: this machine's word on the assistant now. `on` is
/// read from the prefs each time, so a change shows before the next tick.
pub fn status() -> Status {
    let mut s = status_cell().lock().map(|s| s.clone()).unwrap_or_default();
    let prefs = crate::settings::read_desktop_prefs();
    s.on = on_in(&prefs);
    s.home = home_in(&prefs);
    if s.folder.is_none() {
        s.folder = folder().map(|f| f.display().to_string());
    }
    s
}

fn others_cell() -> &'static Mutex<Vec<context::Machine>> {
    static M: OnceLock<Mutex<Vec<context::Machine>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(Vec::new()))
}

/// `assistant_note_machines`: the other machines as a phone sees them, for
/// the context file, since this serve has no connection to them. Each is
/// kept until a phone says it again, with when it was seen.
/// Answers what it knew of them before, so what finished since can go
/// into a check-in (S98).
pub fn note_machines(machines: Vec<context::Machine>) -> Vec<context::Machine> {
    let Ok(mut m) = others_cell().lock() else {
        return Vec::new();
    };
    let before = m.clone();
    for mut new in machines.into_iter().filter(|x| !x.here) {
        new.projects.truncate(context::MAX_PROJECTS);
        m.retain(|old| old.name != new.name);
        m.push(new);
    }
    before
}

pub(crate) fn others() -> Vec<context::Machine> {
    others_cell().lock().map(|m| m.clone()).unwrap_or_default()
}
