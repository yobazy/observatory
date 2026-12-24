//! What the weekly review keeps: its settings, the reviews and what was
//! chosen, in one file only this user can read (`week.json` beside
//! desktop.json). The words a suggestion quotes as evidence are in it.

use super::gather::Moment;
use super::measures::{Moved, Which};
use crate::health::lease;
use serde::{Deserialize, Serialize};
use std::path::Path;

const FILE: &str = "week.json";
/// A year of them.
const REVIEWS: usize = 52;
/// One that takes longer than this stopped halfway.
pub const LONGEST_MS: i64 = 15 * 60_000;

/// All off until you say so.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub on: bool,
    /// Read what you wrote in the threads of `projects`, by their folder.
    pub talk: bool,
    pub projects: Vec<String>,
}

/// Something a suggestion rests on, in words.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub id: String,
    /// "number", "signal", "error", "moment" or "message".
    pub kind: String,
    pub text: String,
}

/// A change to a file agents are instructed by: `old`, once in it, becomes
/// `new`; with no `old`, `new` goes at its end.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Change {
    pub file: String,
    pub old: String,
    pub new: String,
    /// The file as it was read; another since isn't changed.
    pub hash: String,
    /// The project it's in: it's changed by a task there, not here.
    #[serde(default)]
    pub project: Option<String>,
    #[serde(default)]
    pub applied: Option<i64>,
    /// Put back as it was.
    #[serde(default)]
    pub reverted: Option<i64>,
    /// Where in the file it was made.
    #[serde(default)]
    pub around: Option<Around>,
}

/// The text right before and after a change that was made.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Around {
    pub before: String,
    pub after: String,
}

/// Its number before it shipped and after, as many weeks each.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Check {
    pub at: i64,
    pub weeks: i64,
    pub moved: Moved,
    pub was: Option<f64>,
    pub is: Option<f64>,
    #[serde(default)]
    pub seen: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Chose {
    Picked,
    Rejected,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Suggestion {
    pub id: String,
    pub title: String,
    /// What's wrong, and what to do about it.
    pub why: String,
    /// What should get better, in words.
    pub gain: String,
    /// The number it should move, and what it was that week.
    pub which: Which,
    pub was: f64,
    pub cases: usize,
    pub evidence: Vec<Item>,
    #[serde(default)]
    pub change: Option<Change>,
    /// Written by an agent that had read what you wrote: its words may be yours.
    #[serde(default)]
    pub own: bool,
    #[serde(default)]
    pub chose: Option<Chose>,
    #[serde(default)]
    pub chose_at: Option<i64>,
    /// In use since, and the pull request it came in.
    #[serde(default)]
    pub shipped: Option<i64>,
    #[serde(default)]
    pub pr: Option<u64>,
    /// Whether it helped, and what came of the tries before this one.
    #[serde(default)]
    pub check: Option<Check>,
    #[serde(default)]
    pub tries: Vec<Check>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum End {
    /// Read; with no suggestions, nothing was worth fixing.
    Read,
    /// Nothing stood out, so nobody was asked.
    Quiet,
    TooLittle,
    Failed,
}

impl Suggestion {
    pub fn answered(&self) -> bool {
        self.chose.is_some()
    }
}

/// How much of the week it read.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct Read {
    pub tasks: usize,
    pub events: usize,
    pub moments: usize,
    pub messages: usize,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Review {
    pub at: i64,
    pub end: End,
    /// Why it failed, or the agent's line on a week with nothing to fix.
    #[serde(default)]
    pub say: String,
    #[serde(default)]
    pub read: Read,
    #[serde(default)]
    pub suggestions: Vec<Suggestion>,
    #[serde(default)]
    pub seen: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Kept {
    pub settings: Settings,
    pub reviews: Vec<Review>,
    /// You pressed Review now.
    pub asked: bool,
    pub started: Option<i64>,
    /// Notes of moments marked on other machines (moments.rs).
    pub moments: Vec<Moment>,
}

impl Kept {
    pub fn running(&self, now: i64) -> bool {
        self.started.is_some_and(|t| now - t < LONGEST_MS)
    }

    pub fn suggestion(&mut self, id: &str) -> Result<&mut Suggestion, String> {
        let mut all = self.reviews.iter_mut().flat_map(|r| &mut r.suggestions);
        let found = all.find(|s| s.id == id);
        found.ok_or_else(|| "That suggestion is gone.".into())
    }

    /// Turned off, what was read for it isn't kept either.
    pub fn set(&mut self, settings: Settings) {
        if !settings.on {
            self.moments.clear();
        }
        if !settings.talk {
            let all = self.reviews.iter_mut().flat_map(|r| &mut r.suggestions);
            all.for_each(|s| s.evidence.retain(|e| e.kind != "message"));
        }
        self.settings = settings;
    }

    /// `None` takes a choice back. One that's in is past choosing: a page that
    /// was open since before would lose what came of it.
    pub fn choose(&mut self, id: &str, chose: Option<Chose>, now: i64) -> Result<(), String> {
        let s = self.suggestion(id)?;
        if s.shipped.is_some() {
            return Err("That one is in already. Look again for what you can do.".into());
        }
        (s.chose, s.chose_at) = (chose, chose.map(|_| now));
        Ok(())
    }

    /// One more, in place of the last when that one failed.
    pub fn add(&mut self, r: Review) {
        self.reviews.retain(|r| r.end != End::Failed);
        self.reviews.push(r);
        let extra = self.reviews.len().saturating_sub(REVIEWS);
        self.reviews.drain(..extra);
        (self.asked, self.started) = (false, None);
    }
}

pub fn read(dir: &Path) -> Result<Kept, String> {
    match std::fs::read(dir.join(FILE)) {
        Ok(text) => {
            let mut kept: Kept = serde_json::from_slice(&text)
                .map_err(|e| format!("Couldn't make out {FILE}: {e}"))?;
            // A change approved before S182 didn't say it was in.
            for s in kept.reviews.iter_mut().flat_map(|r| &mut r.suggestions) {
                let applied = s.change.as_ref().and_then(|c| c.applied);
                s.shipped = s.shipped.or(applied);
            }
            Ok(kept)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Kept::default()),
        Err(e) => Err(format!("Couldn't read {FILE}: {e}")),
    }
}

pub fn change<T>(dir: &Path, f: impl FnOnce(&mut Kept) -> T) -> Result<T, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    lease::exclusive(&dir.join("week.lock"), || {
        let was = read(dir)?;
        let mut kept = was.clone();
        let out = f(&mut kept);
        if kept != was {
            let text = serde_json::to_vec_pretty(&kept).map_err(|e| e.to_string())?;
            crate::serve::push::write_private(&dir.join(FILE), &text)?;
        }
        Ok(out)
    })
}
