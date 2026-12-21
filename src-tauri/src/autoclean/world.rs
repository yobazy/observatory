//! What nebula has on this machine, as its events tell it, for watch.rs.

use super::checks;
use super::rules::{Thread, Tree};
use crate::daemon::{self, Sink};
use base64::{engine::general_purpose::STANDARD, Engine};
use nebula_core::{
    Agent, AgentRole, Entity, EntityId, Project, ServerEvent, TerminalTab, Worktree,
};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::{mpsc, oneshot};

pub type Reply = Result<(), String>;
pub type Tails = Arc<Mutex<HashMap<u64, oneshot::Sender<Option<Vec<u8>>>>>>;
pub type Acks = Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>;

#[derive(Default)]
pub struct World {
    /// The daemon has said what there is: before that, nothing is gone.
    pub heard: bool,
    pub projects: HashMap<String, Project>,
    pub worktrees: HashMap<String, Worktree>,
    pub agents: HashMap<String, Agent>,
    pub terminals: HashMap<String, TerminalTab>,
}

pub struct Events {
    pub world: Arc<Mutex<World>>,
    pub acks: Acks,
    pub tails: Tails,
    pub gone: mpsc::UnboundedSender<()>,
}

impl Sink for Events {
    fn emit(&self, event: &str, payload: Value) {
        if event == daemon::LINK {
            if payload.get("state").and_then(Value::as_str) == Some("disconnected") {
                let _ = self.gone.send(());
            }
            return;
        }
        if event != daemon::EVENT {
            return;
        }
        if let Some(t) = payload.get("OutputTail") {
            let id = t.get("req_id").and_then(Value::as_u64).unwrap_or(0);
            let data = t.pointer("/tail/data").and_then(Value::as_str);
            let bytes = data.and_then(|d| STANDARD.decode(d).ok());
            if let Some(tx) = self.tails.lock().ok().and_then(|mut m| m.remove(&id)) {
                let _ = tx.send(bytes);
            }
            return;
        }
        let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
            return;
        };
        let answer = |id: u64, r: Reply| {
            if let Some(tx) = self.acks.lock().ok().and_then(|mut m| m.remove(&id)) {
                let _ = tx.send(r);
            }
        };
        let Ok(mut w) = self.world.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot {
                projects,
                worktrees,
                agents,
                terminals,
                ..
            } => {
                w.heard = true;
                w.projects = projects.into_iter().map(|p| (p.id.0.clone(), p)).collect();
                w.worktrees = worktrees.into_iter().map(|t| (t.id.0.clone(), t)).collect();
                w.agents = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
                w.terminals = terminals.into_iter().map(|t| (t.id.0.clone(), t)).collect();
            }
            ServerEvent::EntityUpserted { entity } => match entity {
                Entity::Project(p) => drop(w.projects.insert(p.id.0.clone(), p)),
                Entity::Worktree(t) => drop(w.worktrees.insert(t.id.0.clone(), t)),
                Entity::Agent(a) => drop(w.agents.insert(a.id.0.clone(), a)),
                Entity::Terminal(t) => drop(w.terminals.insert(t.id.0.clone(), t)),
                _ => {}
            },
            ServerEvent::EntityRemoved { id } => match id {
                EntityId::Project(p) => drop(w.projects.remove(&p.0)),
                EntityId::Worktree(t) => drop(w.worktrees.remove(&t.0)),
                EntityId::Agent(a) => drop(w.agents.remove(&a.0)),
                EntityId::Terminal(t) => drop(w.terminals.remove(&t.0)),
                _ => {}
            },
            ServerEvent::StatusChanged { agent, status, .. } => {
                if let Some(a) = w.agents.get_mut(&agent.0) {
                    if a.status != status {
                        a.status_changed_at = now();
                    }
                    a.status = status;
                }
            }
            ServerEvent::Ack { req_id, .. } => answer(req_id, Ok(())),
            ServerEvent::Error {
                req_id: Some(req_id),
                message,
            } => answer(req_id, Err(message)),
            _ => {}
        }
    }
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// When a nebula id was made: the time a ULID starts with. 0 when it's none.
fn made_at(id: &str) -> i64 {
    const DIGITS: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    if id.len() != 26 || !id.is_ascii() {
        return 0;
    }
    id[..10]
        .chars()
        .try_fold(0i64, |n, c| {
            Some(n * 32 + DIGITS.find(c.to_ascii_uppercase())? as i64)
        })
        .unwrap_or(0)
}

/// Every worktree as the rules read it.
pub fn trees_of(w: &World) -> Vec<Tree> {
    let mut out: Vec<Tree> = w
        .worktrees
        .values()
        .filter_map(|t| {
            let project = w.projects.get(&t.project_id.0)?;
            let mut threads: Vec<Thread> = w
                .agents
                .values()
                .filter(|a| a.worktree_id == t.id)
                .map(|a| Thread {
                    id: a.id.0.clone(),
                    name: a.name.clone(),
                    kind: a.kind.as_str().into(),
                    status: a.status.as_str().into(),
                    changed_at: a.status_changed_at,
                    archived: a.archived,
                    archived_at: a.archived_at,
                    created_at: made_at(&a.id.0),
                    session: a.session_id.clone(),
                    special: a.cloud_session_id.is_some() || a.role != AgentRole::Worker,
                })
                .collect();
            threads.sort_by(|a, b| a.id.cmp(&b.id));
            Some(Tree {
                id: t.id.0.clone(),
                path: t.path.to_string_lossy().into_owned(),
                branch: t.branch.clone(),
                is_main: t.is_main,
                outside: checks::own_folder(&project.repo_path)
                    .is_none_or(|own| !t.path.starts_with(own)),
                repo: project.repo_path.to_string_lossy().into_owned(),
                project: project.name.clone(),
                threads,
                terminal: w
                    .terminals
                    .values()
                    .any(|x| x.worktree_id == t.id && x.alive),
            })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_nebula_id_says_when_it_was_made() {
        assert_eq!(made_at("01ARZ3NDEKTSV4RRFFQ69G5FAV"), 1_469_922_850_259);
        assert_eq!(made_at("w1"), 0);
    }
}
