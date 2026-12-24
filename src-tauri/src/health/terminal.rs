//! A daemon connection that follows the threads and reads and types into
//! their terminals: the watcher's own (watch.rs), lent to whoever has a
//! message for a thread at its limit menu (mod.rs `open_limit_menu`).

use super::limit_menu::{limit_menu, Menu};
use super::limit_open;
use super::plan::Thread;
use super::screen;
use crate::daemon::{self, DaemonState, Sink};
use crate::serve::held_watch::keys;
use nebula_core::{Agent, ClientRequest, Entity, EntityId, ServerEvent, SessionRef};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

type Tails = Arc<Mutex<HashMap<u64, oneshot::Sender<Option<screen::Tail>>>>>;

/// The daemon's events, as the threads they describe and the tails asked for.
struct Events {
    threads: Arc<Mutex<HashMap<String, Agent>>>,
    tails: Tails,
    gone: mpsc::UnboundedSender<()>,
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
            if let Some(tx) = self.tails.lock().ok().and_then(|mut m| m.remove(&id)) {
                let _ = tx.send(screen::Tail::of(t));
            }
            return;
        }
        let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
            return;
        };
        let Ok(mut threads) = self.threads.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot { agents, .. } => {
                *threads = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
            }
            ServerEvent::EntityUpserted {
                entity: Entity::Agent(a),
            } => drop(threads.insert(a.id.0.clone(), a)),
            ServerEvent::EntityRemoved {
                id: EntityId::Agent(a),
            } => drop(threads.remove(&a.0)),
            ServerEvent::StatusChanged { agent, status, .. } => {
                if let Some(a) = threads.get_mut(&agent.0) {
                    a.status = status;
                }
            }
            _ => {}
        }
    }
}

fn thread_of(a: &Agent) -> Thread {
    let kind = serde_json::to_value(a.kind)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default();
    Thread {
        id: a.id.0.clone(),
        name: a.name.clone(),
        kind,
        session: a.session_id.clone(),
        model: a.model.clone(),
        archived: a.archived,
        alive: a.alive,
        status: a.status.as_str().to_string(),
        status_changed_at: a.status_changed_at,
        last_prompt_at: a
            .recent_prompts
            .iter()
            .map(|p| p.submitted_at)
            .max()
            .unwrap_or(0),
    }
}

pub struct Terminals {
    pub state: DaemonState,
    threads: Arc<Mutex<HashMap<String, Agent>>>,
    tails: Tails,
    req: AtomicU64,
}

impl Terminals {
    /// Connect, and hear on the channel when the connection goes.
    pub async fn open() -> Option<(Terminals, mpsc::UnboundedReceiver<()>)> {
        let (gone, heard) = mpsc::unbounded_channel();
        let threads = Arc::new(Mutex::new(HashMap::new()));
        let tails = Tails::default();
        let sink = Arc::new(Events {
            threads: threads.clone(),
            tails: tails.clone(),
            gone,
        });
        let state = DaemonState::default();
        daemon::open(sink, &state, false).await.ok()?;
        let req = AtomicU64::new(1 << 40);
        let it = Terminals {
            state,
            threads,
            tails,
            req,
        };
        Some((it, heard))
    }

    pub fn threads(&self) -> Vec<Thread> {
        self.threads
            .lock()
            .map(|t| t.values().map(thread_of).collect())
            .unwrap_or_default()
    }

    pub fn alive(&self, id: &str) -> bool {
        self.threads
            .lock()
            .ok()
            .and_then(|t| t.get(id).map(|a| a.alive))
            .unwrap_or(false)
    }

    /// The end of a thread's terminal, or None.
    pub async fn tail(&self, id: &str, max_bytes: u32) -> Option<screen::Tail> {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.tails.lock().ok()?.insert(req_id, tx);
        let req = ClientRequest::TailOutput {
            req_id,
            session: SessionRef::Agent(nebula_core::AgentId(id.to_string())),
            max_bytes,
            after_seq: None,
        };
        let sent = daemon::send_to(&self.state, serde_json::to_value(req).ok()?).await;
        if sent.is_err() {
            self.tails.lock().ok()?.remove(&req_id);
            return None;
        }
        let got = tokio::time::timeout(Duration::from_secs(5), rx).await;
        if got.is_err() {
            self.tails.lock().ok()?.remove(&req_id);
        }
        got.ok()?.ok()?
    }

    /// Type `text` and then Enter, a moment apart, as the apps' replies do:
    /// pasted into Codex, which takes an Enter right after fast keys for part
    /// of a paste and doesn't send.
    pub async fn type_line(&self, id: &str, kind: &str, text: &str) -> Result<(), String> {
        let session = SessionRef::Agent(nebula_core::AgentId(id.to_string()));
        daemon::input_to(&self.state, session.clone(), keys(kind, text)).await?;
        tokio::time::sleep(Duration::from_millis(150)).await;
        // It can come up a few seconds after the limit is reached, and Enter
        // would pick from it.
        if kind == "claude" && self.at_menu_for_sure(id).await != Some(false) {
            return Err("its usage-limit menu came up, or its screen can't be read".into());
        }
        daemon::input_to(&self.state, session, "\r".into()).await
    }

    /// Whether anything like its limit menu is up; None when its screen can't
    /// be read, and then nothing may be pressed.
    pub async fn at_menu(&self, id: &str) -> Option<bool> {
        let tail = self.tail(id, screen::TAIL_BYTES).await?;
        Some(limit_menu(&tail) != Menu::Gone)
    }

    /// The same, asked again when a read fails: what's typed is left in the
    /// input box when Enter doesn't follow it, and holds every later message.
    async fn at_menu_for_sure(&self, id: &str) -> Option<bool> {
        for _ in 0..2 {
            if let Some(up) = self.at_menu(id).await {
                return Some(up);
            }
        }
        self.at_menu(id).await
    }

    pub fn thread(&self, id: &str) -> Option<Thread> {
        self.threads.lock().ok()?.get(id).map(thread_of)
    }
}

/// One thread's, for its limit menu.
pub struct One<'a>(pub &'a Terminals, pub &'a str);

impl limit_open::Terminal for One<'_> {
    async fn tail(&self) -> Option<screen::Tail> {
        self.0.tail(self.1, screen::TAIL_BYTES).await
    }

    async fn press(&self, keys: &str) -> Result<(), String> {
        let session = SessionRef::Agent(nebula_core::AgentId(self.1.to_string()));
        daemon::input_to(&self.0.state, session, keys.into()).await
    }
}
