//! Pushes about threads whose news went to the thread that started them
//! (S194). The app's own rule says which those are, with the icon's number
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

#[cfg(test)]
mod tests {
    use super::*;
    use nebula_core::{AgentId, AgentStatus, Entity, ServerEvent};
    use serde_json::json;

    fn thread(id: &str, unseen: bool) -> Agent {
        serde_json::from_value(json!({
            "id": id, "worktree_id": "w", "name": id, "status": "finished", "archived": false,
            "unseen": unseen, "session_id": null, "sort_order": 0, "alive": true,
        }))
        .unwrap()
    }

    fn status(id: &str, status: AgentStatus, changed_at: i64) -> ServerEvent {
        ServerEvent::StatusChanged {
            agent: AgentId(id.into()),
            status,
            changed_at,
            unseen: status == AgentStatus::Finished,
        }
    }

    fn with(agents: &[Agent]) -> Threads {
        let mut t = Threads::default();
        for a in agents {
            t.apply(ServerEvent::EntityUpserted {
                entity: Entity::Agent(a.clone()),
            });
        }
        t
    }

    #[test]
    fn a_push_waits_until_its_thread_is_yours_and_goes_with_the_turn() {
        let mut t = with(&[thread("a", false), thread("b", false)]);
        let mut back = Back::default();
        let mut stop = |t: &mut Threads, id: &str, at| {
            t.apply(status(id, AgentStatus::Running, at));
            let c = t
                .apply(status(id, AgentStatus::Terminated, at + 1))
                .unwrap();
            let n = super::super::pusher::note_of(&c, "It stopped.".into());
            back.hold(c, n);
        };
        stop(&mut t, "a", 10);
        stop(&mut t, "b", 20);
        t.turns.given = HashSet::from(["a".into(), "b".into()]);
        assert!(back.yours(&t).is_empty());
        t.turns.given.remove("a");
        let sent = back.yours(&t);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].1.thread.as_deref(), Some("a"));
        // Restarted meanwhile: nothing is said of the stop.
        t.apply(status("b", AgentStatus::Running, 30));
        t.turns.given.clear();
        assert!(back.yours(&t).is_empty());
        assert!(back.is_empty());
    }

    #[test]
    fn a_turn_is_known_to_have_found_its_thread_read() {
        let mut t = with(&[thread("read", false), thread("unread", true)]);
        for id in ["read", "unread"] {
            t.apply(status(id, AgentStatus::Running, 5));
        }
        assert_eq!(t.world()["asked"], json!({ "read": 5 }));
        // Unread only because it answered another agent.
        t.apply(status("read", AgentStatus::Finished, 6));
        t.turns.given = HashSet::from(["read".into()]);
        t.apply(status("read", AgentStatus::Running, 7));
        assert_eq!(t.world()["asked"], json!({ "read": 7 }));
        t.turns.given.clear();
        t.apply(status("read", AgentStatus::Finished, 8));
        t.apply(status("read", AgentStatus::Running, 9));
        assert_eq!(t.world()["asked"], json!({}));
    }
}
