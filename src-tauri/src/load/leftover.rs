//! What a finished worktree's own threads left running on a folder that would
//! go with it: the sandbox `scripts/sandbox.sh` started there. It may be
//! stopped only when every process on the folder is of a job sweep.rs would
//! stop once the worktree is gone (started by one of its threads, and all of
//! it working inside the worktree), the job is a sandbox (nebula's data, by
//! its environment, is in that folder) and nobody is connected to it:
//! checkouts share a sandbox's socket, so it may be serving another's app.
//! Anything else keeps the worktree. Nothing goes by a process's name.

use super::procs::{self, Proc};
use super::sweep::{jobs_to_stop, real, stop, Scene, Sweep};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Whether the process is of a sandbox with its nebula's data inside `dir`,
/// by the environment it was started with.
fn data_in(pid: u32, dir: &Path) -> bool {
    let data = procs::started_with(pid, nebula_core::env::DATA_DIR);
    data.is_some_and(|d| real(Path::new(&d)).starts_with(real(dir)))
}

/// The jobs that hold `folders`, each whole, or why one isn't to be stopped.
fn holding<'a>(
    all: &'a [Proc],
    ask: &Sweep,
    folders: &[PathBuf],
    daemon: Option<u32>,
) -> Result<Vec<Vec<&'a Proc>>, String> {
    let mut users = Vec::new();
    for f in folders {
        users.extend(procs::users_of(f)?.into_iter().map(|pid| (pid, f)));
    }
    let uses = |(pid, f): &(u32, &PathBuf)| {
        let name = f.file_name().unwrap_or_default().to_string_lossy();
        format!("a process that's still running (PID {pid}) uses its {name}/")
    };
    let Some(first) = users.first() else {
        return Ok(Vec::new());
    };
    let Some(daemon) = daemon.filter(|d| all.iter().any(|p| p.pid == *d)) else {
        return Err(uses(first));
    };
    let others: Vec<PathBuf> = ask.others.iter().map(|p| real(p)).collect();
    let jobs = jobs_to_stop(
        all,
        &Scene {
            agents: &ask.agents,
            worktree: &real(&ask.worktree),
            others: &others,
            gone: true,
            daemon,
            me: std::process::id(),
        },
    );
    let has = |j: &Vec<&Proc>, pid: u32| j.iter().any(|p| p.pid == pid);
    if let Some(u) = users.iter().find(|u| !jobs.iter().any(|j| has(j, u.0))) {
        return Err(uses(u));
    }
    let mut out = jobs;
    out.retain(|j| users.iter().any(|u| has(j, u.0)));
    let sandbox = |p: &&Proc| folders.iter().any(|f| data_in(p.pid, f));
    if !out.iter().all(|j| j.iter().any(sandbox)) {
        return Err(uses(first));
    }
    let pids: Vec<u32> = out.iter().flatten().map(|p| p.pid).collect();
    let busy = procs::connected(&pids).zip(procs::talking(&pids));
    match busy.map(|(unix, tcp)| unix || tcp) {
        Some(false) => Ok(out),
        Some(true) => Err(format!("{}, and something is connected to it", uses(first))),
        None => Err(uses(first)),
    }
}

/// Why something on `folders` keeps the worktree, or how many jobs of its own
/// are on them. With `limit` they're stopped, given that long to end.
pub fn leftover(
    ask: &Sweep,
    folders: &[PathBuf],
    daemon: Option<u32>,
    limit: Option<Duration>,
) -> Result<usize, String> {
    if folders.is_empty() {
        return Ok(0);
    }
    let all = procs::all()?;
    let jobs = holding(&all, ask, folders, daemon)?;
    if let Some(limit) = limit {
        jobs.iter().for_each(|job| stop(job, limit));
        // One it didn't stop, or that came since.
        if !jobs.is_empty() {
            let now = procs::all()?;
            let left = holding(&now, ask, folders, daemon)?;
            if let Some(p) = left.first().and_then(|j| j.first()) {
                return Err(format!("what it left running (PID {}) didn't stop", p.pid));
            }
        }
    }
    Ok(jobs.len())
}

#[cfg(all(test, target_os = "linux"))]
#[path = "leftover_tests.rs"]
mod tests;
