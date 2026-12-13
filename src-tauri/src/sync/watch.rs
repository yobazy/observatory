//! The sync's clock (S87): a daemon connection of its own, as session
//! health's watcher has, for the list of projects; 30 s after the process
//! starts every project is synced, then each is looked at every minute and
//! synced when its 15 minutes are up (schedule.rs). `observatory serve` runs
//! it, and so does the desktop app; the store's last-tried times and each
//! repo's lock keep the two from doubling up.

use super::schedule::{Trigger, START_DELAY_S};
use super::{global, Sync};
use crate::daemon::{self, DaemonState, Sink};
use nebula_core::{Entity, EntityId, Project, ServerEvent};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;

const RECONNECT: Duration = Duration::from_secs(5);

type Projects = Arc<Mutex<HashMap<String, PathBuf>>>;

/// The daemon's events, as the projects they describe.
struct Events {
    projects: Projects,
    gone: mpsc::UnboundedSender<()>,
}

fn keep(map: &mut HashMap<String, PathBuf>, p: Project) {
    map.insert(p.id.0.clone(), p.repo_path);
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
        let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
            return;
        };
        let Ok(mut map) = self.projects.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot { projects, .. } => {
                map.clear();
                projects.into_iter().for_each(|p| keep(&mut map, p));
            }
            ServerEvent::EntityUpserted {
                entity: Entity::Project(p),
            } => keep(&mut map, p),
            ServerEvent::EntityRemoved {
                id: EntityId::Project(p),
            } => drop(map.remove(&p.0)),
            _ => {}
        }
    }
}

/// Every project's repo that `trigger` finds due, one at a time. Answers
/// how many projects there were.
async fn pass(g: &'static Sync, projects: &Projects, trigger: Trigger) -> usize {
    let mut repos: Vec<PathBuf> = projects
        .lock()
        .map(|m| m.values().cloned().collect())
        .unwrap_or_default();
    repos.sort();
    repos.dedup();
    let n = repos.len();
    for repo in repos {
        let _ = tauri::async_runtime::spawn_blocking(move || g.run(&repo, trigger)).await;
    }
    n
}

/// Sync for as long as the process runs, reconnecting when the daemon goes.
pub async fn run() {
    let g = global();
    tokio::time::sleep(Duration::from_secs(START_DELAY_S)).await;
    let mut started = false;
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let projects: Projects = Arc::new(Mutex::new(HashMap::new()));
        let sink = Arc::new(Events {
            projects: projects.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            // A moment for the Snapshot.
            tokio::time::sleep(Duration::from_secs(2)).await;
            // Every minute, or oftener under the sandbox's short tick.
            let every = (super::schedule::tick() / 2).clamp(5_000, 60_000) as u64;
            let mut look = tokio::time::interval(Duration::from_millis(every));
            loop {
                tokio::select! {
                    _ = look.tick() => {
                        let trigger = if started { Trigger::Tick } else { Trigger::Start };
                        // Started once there were projects to start with.
                        started |= pass(g, &projects, trigger).await > 0;
                    }
                    _ = gone.recv() => break,
                }
            }
            state.close().await;
        }
        tokio::time::sleep(RECONNECT).await;
    }
}
