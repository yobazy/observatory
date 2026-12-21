//! Threads that work together: agents from different providers on one machine
//! (Claude Code, Codex, Cursor, Pi, OpenCode) start each other, ask each
//! other questions and report back, the way Orca's orchestration does.
//!
//! - The command (cli.rs) is this binary: `observatory team start|ask|send|
//!   reply|check|done|list`. Who's asking is nebula's `NEBULA_AGENT_ID`,
//!   which every CLI's shell has, so it's the same for every provider.
//! - The mail (store.rs) is a SQLite file only this user reads. A message is
//!   never typed into a thread: the watcher (watch.rs) types one line saying
//!   there's mail once the thread is idle at an empty prompt, and the thread
//!   reads it with `check`. One asleep is woken for it.
//! - Nobody waits on a thread that went quiet: one that stops without saying
//!   it's done, or reads a question and never answers, is told on (plan.rs).
//! - How threads know: a skill put in Claude Code's and Codex's skill folders
//!   (skill.rs), and for a teammate, the brief its task comes in (brief.rs).
//! - Limits: a teammate may start one of its own and no deeper, a thread has
//!   at most four at once and a whole team eight, and two threads at most 30
//!   messages an hour. The scope guard's project rules hold for every
//!   provider (desk.rs asks it), and a thread the guard hasn't heard of yet
//!   keeps to its own project.
//! - It's off until Settings › Agents turns it on: no command works, nothing
//!   is typed, and the skill is taken away.
//!
//! The design follows Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/runtime/orchestration.

mod brief;
mod cli;
mod desk;
mod plan;
mod skill;
mod store;
#[cfg(test)]
mod tests;
mod view;
pub mod watch;

pub use cli::{run as run_cli, TEAM};
pub use view::*;

use std::path::PathBuf;

/// The pref that turns it on (Settings › Agents), off until you do.
const PREF: &str = "agentTeams";

/// What a command says while it's off.
const OFF: &str = "Working with other agents is off. The user turns it on in Settings › Agents.";

/// Where the mail is: one folder for every build on this machine, since a
/// dev build's threads and the installed app's are the same daemon's.
/// `OBSERVATORY_TEAM_DIR` is the sandbox's.
fn dir() -> PathBuf {
    std::env::var_os("OBSERVATORY_TEAM_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::scope_guard::home().join(".config/observatory/team"))
}

/// The threads with mail they haven't read (autoclean/ leaves those be).
pub(crate) fn unread_for() -> Result<Vec<String>, String> {
    let dir = dir();
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mail = store::Store::open(&dir)?.unread()?;
    Ok(mail.into_iter().map(|m| m.to).collect())
}

fn on() -> bool {
    crate::settings::read_desktop_prefs()
        .get(PREF)
        .and_then(serde_json::Value::as_bool)
        == Some(true)
}

/// The command as a thread types it: by its path from home, since only
/// Claude Code's threads have it on their PATH.
fn command() -> String {
    let bin = crate::scope_guard::guard_dir().join("bin/observatory");
    match bin.strip_prefix(crate::scope_guard::home()) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => bin.display().to_string(),
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// A thread, as the mail needs to know it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub status: String,
    /// Its CLI has taken a prompt. One held at a trust or sign-in screen
    /// hasn't, though nebula calls it running.
    pub begun: bool,
    pub alive: bool,
    pub archived: bool,
    pub changed_at: i64,
    pub project: String,
    pub project_id: String,
    pub worktree_id: String,
    pub branch: String,
    /// On the project's main checkout.
    pub main: bool,
}

/// The CLIs whose turns nebula hears end, so a thread of theirs can be told
/// it has mail. The others count as running for as long as they're open.
const KINDS: &[(&str, &str)] = &[
    ("claude", "Claude Code"),
    ("codex", "Codex"),
    ("cursor", "Cursor"),
    ("pi", "Pi"),
    ("open_code", "OpenCode"),
];

fn kind_label(kind: &str) -> &str {
    KINDS
        .iter()
        .find(|(k, _)| *k == kind)
        .map_or(kind, |(_, l)| l)
}

impl Person {
    /// `"Fix login" (Codex)`.
    fn label(&self) -> String {
        format!("\"{}\" ({})", self.name, kind_label(&self.kind))
    }

    /// Its turn is over, and no prompt of its own waits on you.
    fn idle(&self) -> bool {
        matches!(
            self.status.as_str(),
            "fresh" | "finished" | "terminated" | "disconnected"
        )
    }
}

/// The daemon's threads, as people.
fn people(
    projects: &[nebula_core::Project],
    worktrees: &[nebula_core::Worktree],
    agents: &[nebula_core::Agent],
) -> Vec<Person> {
    agents
        .iter()
        .filter(|a| a.cloud_session_id.is_none())
        .filter_map(|a| {
            let w = worktrees.iter().find(|w| w.id == a.worktree_id)?;
            let p = projects.iter().find(|p| p.id == w.project_id)?;
            Some(Person {
                id: a.id.0.clone(),
                name: a.name.clone(),
                kind: serde_json::to_value(a.kind)
                    .ok()
                    .and_then(|v| v.as_str().map(String::from))
                    .unwrap_or_default(),
                status: a.status.as_str().to_string(),
                begun: a.session_id.is_some() || !a.recent_prompts.is_empty(),
                alive: a.alive,
                archived: a.archived,
                changed_at: a.status_changed_at,
                project: p.name.clone(),
                project_id: p.id.0.clone(),
                worktree_id: w.id.0.clone(),
                branch: w.branch.clone(),
                main: w.is_main,
            })
        })
        .collect()
}
