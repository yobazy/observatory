//! Run free and Reviewer approves for a machine's serve (S100), so pc's
//! threads follow them too. The desktop app hands its projects' levels over
//! from its cards (permissionsRunner.ts → `permissions_sync`); a serve has no
//! cards, so it reads the levels where the phone writes them: each project's
//! `permissions` in nebula's settings (`projects[<repo>]`, projectFields.ts),
//! else `permissionsDefault` in the desktop prefs. It runs the same sync
//! (permission_hooks.rs) at start and whenever either changes or a project
//! comes or goes, putting the hooks in the machine's Claude settings and
//! taking them out.
//!
//! One process per machine applies it: the serve holding the `permissions`
//! lease (health/lease.rs). A desktop app open on the machine syncs from its
//! cards, which know more (its leads, Home's folder), so while one holds its
//! mark the serve leaves the files to it.

use crate::daemon::{self, DaemonState, Sink};
use crate::health::lease::{self, Lease, Role};
use crate::permission_hooks::{apply, Files};
use crate::permissions::{Config, ProjectRule, LEVEL_FREE, LEVEL_REVIEW};
use nebula_core::{Entity, EntityId, ServerEvent};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::mpsc;

const LEASE: &str = "permissions";
/// Held by a desktop app for as long as it runs.
const APP_MARK: &str = "permissions-app";
const TICK: Duration = Duration::from_secs(5);
const RECONNECT: Duration = Duration::from_secs(5);

fn level(v: Option<&Value>) -> Option<&str> {
    match v.and_then(Value::as_str).map(str::trim) {
        Some(l @ ("ask" | "review" | "free")) => Some(l),
        _ => None,
    }
}

/// The projects on Run free or Reviewer approves: each repo's own level in
/// nebula's `settings`, else the desktop `prefs`' default, else Ask me. An
/// Ask me project inside one of their folders is named too, so its threads
/// aren't taken for the outer one's.
pub fn rules(settings: &Value, prefs: &Value, repos: &[PathBuf]) -> Vec<ProjectRule> {
    let fallback = level(prefs.get("permissionsDefault")).unwrap_or("ask");
    let all: Vec<ProjectRule> = repos
        .iter()
        .map(|repo| {
            let root = repo.to_string_lossy().into_owned();
            let entry = settings.get("projects").and_then(|p| p.get(&root));
            let level = entry
                .and_then(|e| level(e.get("permissions")))
                .unwrap_or(fallback);
            // The lead that decides its threads' deletes (S156), by agent id.
            let lead = entry
                .and_then(|e| e.get("lead_decides"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|l| !l.is_empty() && level == LEVEL_REVIEW);
            ProjectRule {
                lead: lead.map(str::to_string),
                level: level.to_string(),
                root,
            }
        })
        .collect();
    let looser = |r: &ProjectRule| r.level == LEVEL_FREE || r.level == LEVEL_REVIEW;
    let mut out: Vec<ProjectRule> = all
        .iter()
        .filter(|r| {
            looser(r)
                || all.iter().any(|o| {
                    looser(o) && o.root != r.root && Path::new(&r.root).starts_with(&o.root)
                })
        })
        .cloned()
        .collect();
    out.sort_by(|a, b| a.root.cmp(&b.root));
    out.dedup();
    out
}

/// Apply `projects`, keeping the leads a desktop app last named in the
/// config (their own guard decides for them).
pub fn sync(projects: Vec<ProjectRule>, at: &Files) -> Result<(), String> {
    let skip = std::fs::read_to_string(&at.config)
        .ok()
        .and_then(|t| serde_json::from_str::<Config>(&t).ok())
        .map(|c| c.skip)
        .unwrap_or_default();
    apply(&Config { projects, skip }, at)
}

fn mark_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{APP_MARK}-{key}.lock"))
}

/// The desktop app's mark, held until it quits: a serve for the same
/// daemon leaves permissions to it meanwhile.
pub fn mark_app() {
    static HELD: OnceLock<Option<std::fs::File>> = OnceLock::new();
    HELD.get_or_init(|| {
        let dir = crate::app_dirs::config_dir().ok()?;
        let key = lease::daemon_key(&nebula_core::paths::socket_path());
        hold_mark(&dir, &key)
    });
}

fn hold_mark(dir: &Path, key: &str) -> Option<std::fs::File> {
    use std::io::Write;
    std::fs::create_dir_all(dir).ok()?;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(mark_path(dir, key))
        .ok()?;
    if !lease::try_lock(&file) {
        return None;
    }
    let _ = file.set_len(0);
    let _ = (&file).write_all(format!("app {}", std::process::id()).as_bytes());
    Some(file)
}

/// Whether a desktop app holds its mark for this daemon.
fn app_there(dir: &Path, key: &str) -> bool {
    lease::holder_named(dir, APP_MARK, key) == Some(Role::App)
}

type Repos = Arc<Mutex<Option<HashMap<String, PathBuf>>>>;

/// The daemon's events, as its projects' repos (None until its Snapshot).
struct Events {
    repos: Repos,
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
        let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
            return;
        };
        let Ok(mut repos) = self.repos.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot { projects, .. } => {
                *repos = Some(
                    projects
                        .into_iter()
                        .map(|p| (p.id.0.clone(), p.repo_path))
                        .collect(),
                );
            }
            ServerEvent::EntityUpserted {
                entity: Entity::Project(p),
            } => drop(
                repos
                    .get_or_insert_with(HashMap::new)
                    .insert(p.id.0, p.repo_path),
            ),
            ServerEvent::EntityRemoved {
                id: EntityId::Project(p),
            } => drop(repos.as_mut().and_then(|m| m.remove(&p.0))),
            _ => {}
        }
    }
}

/// Apply them for as long as the serve runs, reconnecting when the daemon goes.
pub async fn run() {
    let (Ok(dir), Ok(at)) = (crate::app_dirs::config_dir(), Files::here()) else {
        eprintln!("permissions: no config folder or binary, so pc's threads keep Ask me");
        return;
    };
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    let mut lease = Lease::named(&dir, LEASE, &key, Role::Serve);
    // What was applied last, so a tick that changes nothing writes nothing.
    let mut last: Option<Vec<ProjectRule>> = None;
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let repos: Repos = Arc::new(Mutex::new(None));
        let sink = Arc::new(Events {
            repos: repos.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let mut tick = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = tick.tick() => {
                        let now = chrono::Utc::now().timestamp_millis();
                        if app_there(&dir, &key) || !lease.tick(now) {
                            lease.release();
                            last = None;
                            continue;
                        }
                        // Until the Snapshot, no projects would take the hooks out.
                        let Some(list) = repos.lock().ok().and_then(|r| r.clone()) else {
                            continue;
                        };
                        let list: Vec<PathBuf> = list.into_values().collect();
                        let next = rules(&daemon::read_settings(), &crate::settings::read_desktop_prefs(), &list);
                        if last.as_ref() == Some(&next) {
                            // Keep the launcher's copy of nebula's harnesses fresh.
                            if next.iter().any(|r| r.level == LEVEL_FREE) {
                                if let Err(e) = crate::run_free_launch::sync(&at, true) {
                                    eprintln!("permissions: {e}");
                                }
                            }
                            continue;
                        }
                        let free = next.iter().filter(|r| r.level == LEVEL_FREE).count();
                        match sync(next.clone(), &at) {
                            Ok(()) => {
                                println!("permissions: {free} Run free, {} Reviewer approves", next.len() - free);
                                last = Some(next);
                            }
                            Err(e) => eprintln!("permissions: {e}"),
                        }
                    }
                    _ = gone.recv() => break,
                }
            }
            state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}

#[cfg(test)]
#[path = "permission_serve_tests.rs"]
mod tests;
