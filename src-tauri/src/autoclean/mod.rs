//! Worktrees clean themselves up (S160): once the work checked out in one has
//! landed and every thread there has been finished for 30 minutes, its threads
//! are archived and it's removed, unless anything says it's still wanted. Two
//! more rules, off until you turn them on (S171), take one nothing was changed
//! in, and one nobody has touched for some days. One evaluator (run.rs) finds
//! what each rule would take, for the look that removes and for Settings' list.
//!
//! Each machine cleans its own. `observatory serve` and the desktop app both
//! run the watcher (watch.rs), and only the holder of the `autoclean` lease
//! (health/lease.rs) acts, so pc's go with the Mac closed. rules.rs judges by
//! the threads, checks.rs by git, reply.rs by what each thread last said (word.rs), and
//! run.rs asks them in order and does the removal. What the apps alone know
//! (pins, drafts, queued messages) they send here (`autoclean_note`), and it's
//! kept in one file (store.rs) with the switch and the log.

mod checks;
mod named;
pub(crate) mod reply;
mod rules;
mod run;
mod status;
mod store;
mod waiting;
pub mod watch;
pub(crate) mod word;
pub(crate) mod world;

#[cfg(test)]
mod checks_tests;
#[cfg(test)]
mod quiet_tests;
#[cfg(test)]
mod reply_tests;
#[cfg(test)]
mod rules_tests;
#[cfg(test)]
mod tests;

use crate::health::lease;
use rules::{Match, Rules};
use serde::Serialize;
use std::path::PathBuf;
use store::{Kept, Note, Removed};

/// The lease's name: its files are `autoclean-<daemon>.lock` and `.serve`.
const LEASE: &str = "autoclean";
/// Removals the apps show.
const SHOWN: usize = 20;

/// One folder for every build on this machine, as lead_record.rs has it: the
/// installed app, Dev and Live share a daemon, so they share this too.
fn dir() -> PathBuf {
    crate::app_dirs::installed_config_dir().unwrap_or_else(|_| std::env::temp_dir())
}

fn key() -> String {
    lease::daemon_key(&nebula_core::paths::socket_path())
}

fn file() -> PathBuf {
    store::path(&dir(), &key())
}

/// The machine's clean up, as the apps show it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// The merged rule, as apps from before the others read it.
    pub on: bool,
    pub rules: Rules,
    /// When it last looked them all over (ms); 0: not yet.
    pub looked: i64,
    /// What a rule takes, or would if it were on.
    pub matches: Vec<Match>,
    /// Matches you haven't been shown, which wait for that.
    pub unseen: Vec<String>,
    /// "serve", "app", or none.
    pub runner: Option<&'static str>,
    pub kept: Vec<Kept>,
    /// What went, the latest first.
    pub log: Vec<Removed>,
}

#[tauri::command]
pub fn autoclean_state() -> Result<State, String> {
    let s = store::read(&file())?;
    Ok(State {
        on: !s.off,
        rules: s.rules(),
        looked: s.looked,
        matches: s.matches,
        unseen: s.unseen,
        runner: lease::holder_named(&dir(), LEASE, &key()).map(|r| r.name()),
        kept: s.kept,
        log: s.log.into_iter().rev().take(SHOWN).collect(),
    })
}

/// Go by these rules on this machine. `reviewed`: the worktrees you saw
/// would go; one that isn't among them refuses the change.
#[tauri::command]
pub fn autoclean_rules(rules: Rules, reviewed: Vec<String>) -> Result<State, String> {
    let now = chrono::Utc::now().timestamp_millis();
    store::change(&file(), |s| s.go_by(rules, &reviewed, now))??;
    autoclean_state()
}

/// Turn the merged rule on or off, for an app from before the others.
#[tauri::command]
pub fn autoclean_set(on: bool) -> Result<State, String> {
    store::change(&file(), |s| s.off = !on)?;
    autoclean_state()
}

/// Everything held here now, for a lead's ARCHIVE too (lead_hand/).
pub(crate) fn held_now() -> Result<Vec<store::Hold>, String> {
    let own = watch::own_prefs(&crate::settings::read_desktop_prefs());
    let now = chrono::Utc::now().timestamp_millis();
    Ok(rules::holds(&store::read(&file())?.notes, &own, now))
}

/// What an app holds on this machine, in place of what it said before.
#[tauri::command]
pub fn autoclean_note(mut note: Note) -> Result<(), String> {
    if note.client.is_empty() || note.client.len() > 64 {
        return Err("the app didn't say which it is".into());
    }
    note.at = chrono::Utc::now().timestamp_millis();
    store::change(&file(), |s| s.noted(note))
}
