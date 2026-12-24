//! Pushes about threads whose news went to the thread that started them
//! (S189). The app's own rule says which those are, with the icon's number
//! (toParent.ts, icon/count.rs). Such a push waits here: it goes after all
//! once the rule says it's yours, as when a failure isn't picked up or its
//! reply turns out to ask you something, and never once its thread has moved on.

use super::push::{Change, Note, Threads};
use crate::origins::Asked;
use nebula_core::Agent;
use std::collections::{BTreeMap, HashSet};

/// What a thread's turn was, for the rule.
#[derive(Default)]
pub struct Turns {
    /// When a turn began that found its thread's last reply read, by thread:
    /// that turn may answer another agent's question, not you.
    pub asked: BTreeMap<String, i64>,
    /// Whose news went to another thread, at the last count.
    pub given: HashSet<String>,
}

impl Turns {
    /// `a`, finished until now, has a new status at `at`.
    pub fn left(&mut self, a: &Agent, at: i64) {
        if !a.unseen || self.given.contains(&a.id.0) {
            self.asked.insert(a.id.0.clone(), at);
        } else {
            self.asked.remove(&a.id.0);
        }
    }
}

/// The threads as origins.rs is asked about them.
pub fn asks(threads: &Threads) -> Vec<Asked> {
    threads
        .open()
        .map(|a| Asked {
            id: a.id.0.clone(),
            prompts: a
                .recent_prompts
                .iter()
                .map(|p| (p.submitted_at, p.text.clone()))
                .collect(),
        })
        .collect()
}

/// The pushes that wait.
#[derive(Default)]
pub struct Back(Vec<(Change, Note)>);

impl Back {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn hold(&mut self, c: Change, n: Note) {
        self.0.retain(|(was, _)| was.agent != c.agent);
        self.0.push((c, n));
    }

    /// Those that are yours now; without those whose threads moved on.
    pub fn yours(&mut self, threads: &Threads) -> Vec<(Change, Note)> {
        let still = |c: &Change| {
            threads
                .agent(&c.agent)
                .is_some_and(|a| !a.archived && a.status_changed_at == c.at)
        };
        self.0.retain(|(c, _)| still(c));
        let (wait, go) = std::mem::take(&mut self.0)
            .into_iter()
            .partition(|(c, _)| threads.turns.given.contains(&c.agent));
        self.0 = wait;
        go
    }
}
