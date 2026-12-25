//! What a machine's clean up keeps in one file: its switch, what each app
//! holds threads for, what stays and why, what went, and the removal under
//! way. One file per nebula daemon, in the installed app's folder whichever
//! build this is, so every copy of the app on the machine goes by the same.

use super::rules::{Match, Rules};
use crate::health::lease;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// How old a list may be for you to go by it: a look is due each minute.
const LOOKED_MS: i64 = 10 * 60_000;
/// Removals kept in the log.
const LOG: usize = 200;

/// Something an app holds, by the thread, the worktree or its folder.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hold {
    pub agent: Option<String>,
    pub worktree: Option<String>,
    pub path: Option<String>,
    /// "pinned", "flagged", "reminder", "draft", "queued", "lead", "note",
    /// "open".
    pub why: String,
}

/// A project's archive script, as its card in an app has it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Script {
    pub repo: String,
    pub command: Option<String>,
    pub orca: bool,
}

/// All one app holds on this machine, as it last said.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Note {
    /// The app's own id, so its next note takes this one's place.
    pub client: String,
    /// The desktop app (or its page in a browser), where threads are pinned.
    pub desktop: bool,
    pub holds: Vec<Hold>,
    pub scripts: Vec<Script>,
    /// When it came, by this machine's clock.
    pub at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub worktree: String,
    pub path: String,
    pub why: String,
}

/// A thread that went with its worktree. Its conversation stays on disk.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Gone {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub session: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub at: i64,
    pub worktree: String,
    pub path: String,
    pub branch: String,
    pub project: String,
    /// The commit that was checked out.
    pub head: String,
    /// "#12 merged", "everything in it is in main", "nothing was changed in it".
    pub why: String,
    pub threads: Vec<Gone>,
    /// What else there is to say: "the branch stayed: …".
    pub note: Option<String>,
}

/// A removal under way, written before its first step so that one cut off
/// halfway can be put back.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub removed: Removed,
    /// The threads it archives.
    pub archived: Vec<String>,
}

/// A removal git or nebula refused at the last step.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Refused {
    pub worktree: String,
    pub head: String,
    pub why: String,
    pub at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Store {
    /// Merged ones aren't cleaned up.
    pub off: bool,
    pub unchanged: bool,
    pub idle_days: Option<u32>,
    /// When a look last got to the end (ms), and what it found.
    pub looked: i64,
    pub matches: Vec<Match>,
    /// Worktrees the last look couldn't judge, as with GitHub out of reach.
    pub unsure: Vec<String>,
    /// Those that were when you turned a rule on: they weren't on the list you
    /// saw, so the quiet rules leave them until they have been.
    pub unseen: Vec<String>,
    /// When this machine first looked (ms).
    pub since: i64,
    pub notes: Vec<Note>,
    pub kept: Vec<Kept>,
    pub log: Vec<Removed>,
    pub pending: Vec<Pending>,
    /// Removals that were refused, not tried again until it moves on.
    pub refused: Vec<Refused>,
    /// The commit each worktree that stays had its leftovers cleared at.
    pub tidied: BTreeMap<String, String>,
}

impl Store {
    pub fn rules(&self) -> Rules {
        Rules {
            merged: !self.off,
            unchanged: self.unchanged,
            idle_days: self.idle_days,
        }
    }

    /// Go by `rules` from now on, unless that takes a worktree you haven't
    /// seen on the list: `reviewed` are the ones you have.
    pub fn go_by(&mut self, rules: Rules, reviewed: &[String], now: i64) -> Result<(), String> {
        let was = self.rules();
        // Whether a rule that goes by age takes more than it did.
        let days = |r: &Rules| r.idle_days.filter(|d| *d > 0).unwrap_or(u32::MAX);
        let more = rules.unchanged && !was.unchanged || days(&rules) < days(&was);
        if more && now - self.looked > LOOKED_MS {
            return Err("this machine hasn't looked over its worktrees lately".into());
        }
        let new = self.matches.iter().find(|m| {
            m.due(&was, now).is_none()
                && m.due(&rules, now).is_some()
                && !reviewed.contains(&m.worktree)
        });
        if let Some(m) = new {
            return Err(format!(
                "{} matches now too: look at the list again",
                m.branch
            ));
        }
        self.unseen.retain(|w| !reviewed.contains(w));
        if more {
            let unsure = self.unsure.iter().filter(|w| !reviewed.contains(w));
            self.unseen.extend(unsure.cloned());
            self.unseen.sort();
            self.unseen.dedup();
        }
        self.off = !rules.merged;
        self.unchanged = rules.unchanged;
        self.idle_days = rules.idle_days.filter(|d| *d > 0);
        Ok(())
    }

    pub fn logged(&mut self, r: Removed) {
        self.log.push(r);
        let extra = self.log.len().saturating_sub(LOG);
        self.log.drain(..extra);
    }

    /// Each app's last word takes the place of its one before. A page that
    /// holds nothing and hasn't been back in a day is forgotten: every private
    /// window is a new one.
    pub fn noted(&mut self, note: Note) {
        let since = note.at - 24 * 60 * 60_000;
        self.notes.retain(|n| {
            let holds = n.holds.iter().any(|h| h.why != "open");
            n.client != note.client && (n.desktop || holds || !n.scripts.is_empty() || n.at > since)
        });
        self.notes.push(note);
    }
}

pub fn path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("autoclean-{key}.json"))
}

/// What the file holds; none yet is a fresh start. One that can't be made
/// out is an error: it may well have said to leave things alone.
pub fn read(path: &Path) -> Result<Store, String> {
    match std::fs::read(path) {
        Ok(text) => serde_json::from_slice(&text)
            .map_err(|e| format!("{} can't be made out: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Store::default()),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

/// Change the file under its lock; written whole and renamed into place.
pub fn change<T>(path: &Path, f: impl FnOnce(&mut Store) -> T) -> Result<T, String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    lease::exclusive(&path.with_extension("json.lock"), || {
        let mut store = read(path)?;
        let before = store.clone();
        let out = f(&mut store);
        if store != before {
            let text = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, text)
                .and_then(|()| std::fs::rename(&tmp, path))
                .map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
        }
        Ok(out)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_page_that_held_nothing_is_forgotten_after_a_day() {
        const NOW: i64 = 1_800_000_000_000;
        let day = 24 * 60 * 60_000;
        let note = |client: &str, desktop, holds, at| Note {
            client: client.into(),
            desktop,
            holds,
            at,
            ..Note::default()
        };
        let mut s = Store::default();
        s.noted(note("window", false, vec![], NOW - day));
        s.noted(note("phone", false, vec![Hold::default()], NOW - day));
        s.noted(note("mac", true, vec![], NOW - day));
        s.noted(note("page", false, vec![], NOW - 1));
        s.noted(note("page", false, vec![], NOW));
        let left: Vec<_> = s.notes.iter().map(|n| n.client.as_str()).collect();
        assert_eq!(left, ["phone", "mac", "page"]);
    }
}
