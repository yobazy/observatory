//! Whether a worktree's threads are all done with, from what nebula and the
//! apps say of them. Pure: run.rs asks git, the logs and GitHub after it.

use super::store::{Hold, Note};
use serde::{Deserialize, Serialize};

/// How long every thread has been finished before its worktree goes.
pub const REST_MS: i64 = 30 * 60_000;
/// How long "open in front of you" holds after an app last said so; an app
/// says it again each minute, and one that's closed no longer does.
const OPEN_MS: i64 = 3 * 60_000;
pub const DAY_MS: i64 = 24 * 60 * 60_000;

/// What a machine clears, each switched in Settings.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    /// Its work landed.
    pub merged: bool,
    /// Nothing was ever committed or left in it, and a day went by.
    pub unchanged: bool,
    /// Nothing happened there for this many days; none: never on age alone.
    pub idle_days: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Rule {
    Merged,
    Unchanged,
    Idle,
}

/// A worktree nothing holds, and what the rules go by. Found whether or not
/// a rule is on, so Settings can say what one would take.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Match {
    pub worktree: String,
    pub path: String,
    pub branch: String,
    pub project: String,
    /// The commit it was judged at.
    pub head: String,
    pub merged: bool,
    pub unchanged: bool,
    /// When anything last happened there, once that's a day ago and the quiet
    /// rules may take it.
    pub quiet: Option<i64>,
    /// Why it's still there though a rule takes it.
    pub held: Option<String>,
}

impl Match {
    /// The first rule that takes it now, as autocleanRules.ts has it too.
    pub fn due(&self, rules: &Rules, now: i64) -> Option<Rule> {
        if rules.merged && self.merged {
            return Some(Rule::Merged);
        }
        let rests = now - self.quiet?;
        if rules.unchanged && self.unchanged && rests >= DAY_MS {
            return Some(Rule::Unchanged);
        }
        let days = i64::from(rules.idle_days.filter(|d| *d > 0)?);
        (rests >= days * DAY_MS).then_some(Rule::Idle)
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Thread {
    pub id: String,
    pub name: String,
    pub kind: String,
    /// nebula's word: "finished", "running", …
    pub status: String,
    pub changed_at: i64,
    pub archived: bool,
    pub archived_at: i64,
    pub created_at: i64,
    pub session: Option<String>,
    /// Runs in Claude Cloud, or is nebula's orchestrator.
    pub special: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Tree {
    pub id: String,
    pub path: String,
    pub branch: String,
    pub is_main: bool,
    /// Made outside the folder nebula makes the project's in, by a thread or
    /// its agents, so nebula may have no thread to go by.
    pub outside: bool,
    pub repo: String,
    pub project: String,
    pub threads: Vec<Thread>,
    /// A terminal of yours is open there.
    pub terminal: bool,
}

impl Tree {
    pub fn open(&self) -> impl Iterator<Item = &Thread> {
        self.threads.iter().filter(|t| !t.archived)
    }

    /// In the project's own folder with no thread in it yet: you may have made
    /// it to start in, so only the quiet rules may take it.
    pub fn unused(&self) -> bool {
        self.threads.is_empty() && !self.outside
    }

    /// When a thread there last did anything or was put away.
    pub fn rested_at(&self) -> Option<i64> {
        let at = |t: &Thread| match t.archived {
            true => t.archived_at,
            false => t.changed_at,
        };
        self.threads.iter().map(at).max()
    }
}

/// What the apps hold now: an "open" one only while its app keeps saying it.
pub fn holds(notes: &[Note], own: &[Hold], now: i64) -> Vec<Hold> {
    notes
        .iter()
        .flat_map(|n| {
            let fresh = now - n.at < OPEN_MS;
            n.holds.iter().filter(move |h| fresh || h.why != "open")
        })
        .chain(own)
        .cloned()
        .collect()
}

pub(super) fn held(why: &str, name: &str) -> String {
    match why {
        "pinned" => format!("{name} is pinned"),
        "flagged" => format!("{name} is flagged to follow up"),
        "reminder" => format!("you asked to be reminded of {name}"),
        "draft" => format!("{name} has a message you haven't sent"),
        "queued" => format!("{name} has a message queued"),
        "open" => format!("{name} is open in front of you"),
        "lead" => format!("{name} is a lead"),
        "mail" => format!("{name} has mail from another thread"),
        "message" => format!("{name} has a message from your phone on its way"),
        "note" => "you left a note on it".into(),
        "schedule" => "a scheduled task works in it".into(),
        _ => format!("the app is holding {name}"),
    }
}

/// What a thread that isn't done is at, or none.
pub(super) fn unfinished(t: &Thread) -> Option<&'static str> {
    match t.status.as_str() {
        "finished" => None,
        "running" => Some("is working"),
        "needs_feedback" => Some("is waiting on your answer"),
        "fresh" => Some("hasn't started"),
        _ => Some("stopped before it finished"),
    }
}

/// Why the worktree stays by what's known of its threads, or none.
pub fn stays(tree: &Tree, holds: &[Hold], now: i64) -> Option<String> {
    if tree.is_main {
        return Some("it's the project's main checkout".into());
    }
    if let Some(h) = holds
        .iter()
        .find(|h| h.worktree.as_deref() == Some(&tree.id) || h.path.as_deref() == Some(&tree.path))
    {
        return Some(held(&h.why, "it"));
    }
    for t in tree.open() {
        if let Some(h) = holds.iter().find(|h| h.agent.as_deref() == Some(&t.id)) {
            return Some(held(&h.why, &t.name));
        }
    }
    for t in tree.open() {
        let name = &t.name;
        if t.special {
            return Some(format!("{name} isn't an ordinary thread"));
        }
        if let Some(at) = unfinished(t) {
            return Some(format!("{name} {at}"));
        }
    }
    if tree.terminal {
        return Some("a terminal is open there".into());
    }
    // With none, checks.rs goes by when anything last changed there.
    if tree.rested_at().is_some_and(|at| now - at < REST_MS) {
        return Some("its threads finished less than 30 minutes ago".into());
    }
    None
}
