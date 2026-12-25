//! Pushes about threads whose news went to the thread that started them
//! (S194). The app's own rule says which those are, with the icon's number
//! (toParent.ts, icon/count.rs). Such a push waits here: it goes after all
//! once the rule says it's yours, as when a failure isn't picked up or its
//! reply turns out to ask you something, and never once its thread has moved on.

use super::answer::Kind;
use super::push::{Change, Threads};
use crate::origins::Asked;
use nebula_core::Agent;
use serde::{Deserialize, Serialize};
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

/// Whether it's a lead's thread, as the assistant's file tells them.
pub fn is_lead(threads: &Threads, a: &nebula_core::Agent) -> bool {
    let wt = threads.worktrees.get(a.worktree_id.as_str());
    let at = wt.zip(threads.project_of(a));
    at.is_some_and(|(wt, p)| crate::assistant::context::leads_name(&a.name, wt.is_main, &p.name))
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

/// How long after it a push that waited is still worth sending: of a thread
/// that finished, and of one that stopped, which may wait an hour for its
/// parent and then for this server.
const FINISHED_MS: i64 = 60 * 60_000;
const STOPPED_MS: i64 = 24 * 60 * 60_000;

/// The pushes that wait, each a change and what its push says. Kept with the
/// schedule (schedule.rs), so a restart doesn't lose one.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Back(Vec<(Change, String)>);

impl Back {
    pub fn hold(&mut self, c: Change, body: String) {
        self.0.retain(|(was, _)| was.agent != c.agent);
        self.0.push((c, body));
    }

    /// Those that are yours now; without those whose threads moved on, and
    /// those too old to buzz about, as when a lead is archived: the lists
    /// have them. Only once the daemon's threads are in.
    pub fn yours(&mut self, threads: &Threads, now: i64) -> Vec<(Change, String)> {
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
        let late = |c: &Change| {
            now - c.at
                > if c.kind == Kind::Finished {
                    FINISHED_MS
                } else {
                    STOPPED_MS
                }
        };
        go.into_iter().filter(|(c, _)| !late(c)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::super::schedule::Schedule;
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
            back.hold(c, "It stopped.".into());
        };
        stop(&mut t, "a", 10);
        stop(&mut t, "b", 20);
        t.turns.given = HashSet::from(["a".into(), "b".into()]);
        assert!(back.yours(&t, 40).is_empty());
        // The server restarts: they still wait.
        let s = Schedule {
            back,
            ..Default::default()
        };
        let kept = serde_json::to_string(&s).unwrap();
        let mut back = serde_json::from_str::<Schedule>(&kept).unwrap().back;
        t.turns.given.remove("a");
        let sent = back.yours(&t, 40);
        assert_eq!(sent.len(), 1);
        assert_eq!(
            (sent[0].0.agent.as_str(), sent[0].1.as_str()),
            ("a", "It stopped.")
        );
        // Restarted meanwhile: nothing is said of the stop.
        t.apply(status("b", AgentStatus::Running, 30));
        t.turns.given.clear();
        assert!(back.yours(&t, 40).is_empty());
        assert_eq!(back, Back::default());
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

    #[test]
    fn after_a_restart_an_answer_to_another_agent_is_still_one_and_old_news_isnt_sent() {
        let mut t = with(&[thread("a", false)]);
        t.apply(status("a", AgentStatus::Running, 5));
        let done = t.apply(status("a", AgentStatus::Finished, 6)).unwrap();
        let mut s = Schedule {
            asked: t.turns.asked.clone(),
            ..Default::default()
        };
        s.back.hold(done, "Done.".into());
        let kept = serde_json::to_string(&s).unwrap();
        let mut s: Schedule = serde_json::from_str(&kept).unwrap();
        // The rule is asked with when that turn began, as before it.
        let mut a = thread("a", true);
        a.status_changed_at = 6;
        let mut t = with(&[a]);
        t.turns.asked = s.asked;
        assert_eq!(t.world()["asked"], json!({ "a": 5 }));
        t.turns.given = HashSet::from(["a".into()]);
        assert!(s.back.yours(&t, 40).is_empty());
        t.turns.given.clear();
        let mut late = s.back.clone();
        assert_eq!(s.back.yours(&t, 40).len(), 1);
        assert!(late.yours(&t, 7 + FINISHED_MS).is_empty());
    }
}
