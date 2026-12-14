//! One tick of keeping the assistant (S97): while it's on and this process
//! holds the lease, its files, then the next step plan.rs names, through a
//! `Nebula` (the daemon in the serve, a stand-in in the tests). A step is
//! taken at most once per GRACE_MS, so the daemon has time to say it's
//! done, and restarts back off when the thread keeps ending. A running
//! thread is held (attached, as a client watching it), so nebula's idle
//! reaper, which takes sessions no client watches, leaves it be: what ends
//! it then is a kill or a crash, and that's restarted.

use super::plan::{plan, Step, World};
use crate::health::lease::Lease;
use std::path::{Path, PathBuf};

/// After a step, wait this long for the daemon to show it before another.
pub const GRACE_MS: i64 = 20_000;
/// At most this many restarts in RESTART_WINDOW_MS; then wait it out.
pub const MAX_RESTARTS: usize = 3;
pub const RESTART_WINDOW_MS: i64 = 10 * 60_000;

/// What the assistant needs of the daemon.
#[allow(async_fn_in_trait)]
pub trait Nebula {
    fn world(&self) -> World;
    /// Its folder as a project (made a repository if it isn't one).
    async fn add_project(&self, folder: &Path) -> Result<(), String>;
    /// Its thread, in `worktree`: nebula's orchestrator row, on Claude. Its id.
    async fn create_agent(&self, worktree: &str, folder: &Path) -> Result<String, String>;
    /// Its thread's session again, resumed.
    async fn restart(&self, agent: &str) -> Result<(), String>;
    /// Watch its session, so the idle reaper spares it.
    async fn hold(&self, agent: &str) -> Result<(), String>;
}

/// What a tick did.
#[derive(Clone, Debug, PartialEq)]
pub enum Did {
    /// Turned off on this machine.
    Off,
    /// Another process keeps it.
    NotHeld,
    Waiting(String),
    AddedProject,
    Created(String),
    Restarted(String),
    Running(String),
    Failed(String),
}

pub struct Runner {
    pub folder: PathBuf,
    last: Option<i64>,
    restarts: Vec<i64>,
    /// The thread this connection holds.
    held: Option<String>,
}

impl Runner {
    /// A new daemon connection holds nothing yet.
    pub fn forget_hold(&mut self) {
        self.held = None;
    }

    pub fn new(folder: PathBuf) -> Runner {
        Runner {
            folder,
            last: None,
            restarts: Vec::new(),
            held: None,
        }
    }
}

pub async fn tick<N: Nebula>(r: &mut Runner, lease: &mut Lease, n: &N, on: bool, now: i64) -> Did {
    if !on {
        lease.release();
        return Did::Off;
    }
    if !lease.tick(now) {
        return Did::NotHeld;
    }
    if let Err(e) = super::ensure_files(&r.folder) {
        return Did::Failed(format!("Couldn't write its folder: {e}"));
    }
    let step = plan(&n.world(), &r.folder);
    match &step {
        Step::Running { agent } => {
            if r.held.as_deref() != Some(agent.as_str()) {
                if let Err(e) = n.hold(agent).await {
                    return Did::Failed(format!("Couldn't watch its session: {e}"));
                }
                r.held = Some(agent.clone());
            }
            return Did::Running(agent.clone());
        }
        Step::Wait => return Did::Waiting("Its project is arriving.".into()),
        _ => {}
    }
    if r.last.is_some_and(|at| now - at < GRACE_MS) {
        return Did::Waiting("Waiting for the daemon to show the last step.".into());
    }
    r.restarts.retain(|at| now - at < RESTART_WINDOW_MS);
    if matches!(step, Step::Restart { .. }) && r.restarts.len() >= MAX_RESTARTS {
        return Did::Waiting(format!(
            "It ended {MAX_RESTARTS} times in 10 minutes; trying again later."
        ));
    }
    r.last = Some(now);
    let out = match step {
        Step::AddProject => n.add_project(&r.folder).await.map(|_| Did::AddedProject),
        Step::Create { worktree } => n.create_agent(&worktree, &r.folder).await.map(Did::Created),
        Step::Restart { agent } => {
            r.restarts.push(now);
            r.held = None;
            n.restart(&agent).await.map(|_| Did::Restarted(agent))
        }
        Step::Running { .. } | Step::Wait => unreachable!("answered above"),
    };
    out.unwrap_or_else(Did::Failed)
}
