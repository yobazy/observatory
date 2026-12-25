//! The assistant (S97): one Claude thread you text from the phone's Chat
//! tab, as Claude Duet has. It lives on the machine set as its home (pc,
//! the always-on one, by default), in a folder of its own
//! (`~/.local/share/observatory/assistant/`), and `observatory serve` there
//! starts it and keeps it alive (watch.rs): restarted if it ends, made again
//! if it's gone. A lease (health/lease.rs) keeps that to one process per
//! daemon.
//!
//! The serve writes the folder's CLAUDE.md (answer like a text, longer work
//! into tasks), and a newer one only over a text it wrote itself, so an edit
//! of yours stays. Beside it, `context.md` is the serve's to refresh
//! (context.rs): what waits on you first, then the projects and threads on
//! each machine (this one's from its daemon and asking.rs, the others' from
//! others.rs), by where they stand. `notes.md` is the assistant's own, for
//! what you ask it to remember: the serve never touches it. The assistant starts tasks
//! with nebula's own orchestrator commands, so it needs no app open: its
//! thread is nebula's orchestrator row, which the daemon lets spawn.
//!
//! Whether it runs here is this machine's `assistantOn` pref
//! (desktop.json), which the phone's Settings writes; unset, a Linux machine
//! (pc) runs it and a Mac doesn't.

mod asking;
pub mod context;
mod desk;
pub mod others;
pub mod pass_on;
pub mod plan;
pub mod run;
pub mod watch;

#[cfg(test)]
mod context_tests;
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
/// The instructions the serve writes.
pub const CLAUDE_MD: &str = include_str!("CLAUDE.md");
/// Every CLAUDE.md released before this one: a folder that still has one,
/// byte for byte, gets the new one. Changing CLAUDE.md? Keep the text it had
/// in `shipped/` and add it here.
const CLAUDE_MD_BEFORE: &[&str] = &[
    include_str!("shipped/CLAUDE-1.md"),
    include_str!("shipped/CLAUDE-2.md"),
    include_str!("shipped/CLAUDE-3.md"),
    include_str!("shipped/CLAUDE-4.md"),
    include_str!("shipped/CLAUDE-5.md"),
];
/// Its permissions, written beside CLAUDE.md: the orchestrator
/// commands it starts and reads tasks with, passing your words on
/// (pass_on/, which decides for itself what goes), and its own notes, without
/// a prompt each time. What else it sends to a thread always asks you, in
/// Claude Code's auto mode too.
const SETTINGS: &str = r#"{
  "permissions": {
    "allow": [
      "Bash(nebula orchestrator spawn:*)",
      "Bash(nebula orchestrator list:*)",
      "Bash(nebula orchestrator read:*)",
      "Bash(~/.config/observatory/bin/observatory assistant pass-on)",
      "Read(./context.md)",
      "Read(./notes.md)",
      "Edit(./notes.md)"
    ],
    "ask": [
      "Bash(nebula ask:*)",
      "Bash(nebula orchestrator send:*)",
      "Bash(~/.config/observatory/bin/observatory team:*)",
      "SendMessage"
    ]
  }
}
"#;
/// Every SETTINGS released before this one, as CLAUDE_MD_BEFORE.
const SETTINGS_BEFORE: &[&str] = &[
    include_str!("shipped/settings-1.json"),
    include_str!("shipped/settings-2.json"),
];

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

/// This machine as the context file last had it, and when, for the brief.
static HERE: std::sync::Mutex<Option<(std::time::Instant, context::Machine)>> =
    std::sync::Mutex::new(None);
/// It's looked at every ten seconds: older than this, the keeper has stopped.
const HERE_FOR: std::time::Duration = std::time::Duration::from_secs(60);

fn set_here(m: &context::Machine) {
    if let Ok(mut h) = HERE.lock() {
        *h = Some((std::time::Instant::now(), m.clone()));
    }
}

/// This machine's threads as the context file has them; none while no
/// assistant is kept here.
pub fn here_now() -> Option<context::Machine> {
    let h = HERE.lock().ok()?;
    let (at, m) = h.as_ref()?;
    (at.elapsed() < HERE_FOR).then(|| m.clone())
}

/// Which of its files the serve wrote just now.
#[derive(Debug, Default, PartialEq)]
pub struct Wrote {
    pub claude_md: bool,
    pub settings: bool,
}

/// Write `text` at `path` when nothing is there, or what's there is one of
/// `before`, the texts we wrote ourselves; anything else is the user's, as a
/// link to a file kept elsewhere is. True when written.
fn keep(path: &Path, text: &str, before: &[&str]) -> Result<bool, String> {
    if path.is_symlink() {
        return Ok(false);
    }
    match std::fs::read(path) {
        Ok(now) if !before.iter().any(|b| b.as_bytes() == now) => return Ok(false),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Ok(false),
        _ => {}
    }
    // In one go: half a file would look like an edit from then on.
    crate::permission_hooks::write_atomic(path, text)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(true)
}

/// The folder, its CLAUDE.md and its `.claude/settings.json`, each made when
/// it isn't there and brought up to date while it's still as we wrote it.
pub fn ensure_files(dir: &Path) -> Result<Wrote, String> {
    std::fs::create_dir_all(dir.join(".claude")).map_err(|e| e.to_string())?;
    Ok(Wrote {
        claude_md: keep(&dir.join("CLAUDE.md"), CLAUDE_MD, CLAUDE_MD_BEFORE)?,
        settings: keep(
            &dir.join(".claude/settings.json"),
            SETTINGS,
            SETTINGS_BEFORE,
        )?,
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
