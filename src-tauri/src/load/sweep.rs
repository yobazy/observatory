//! What a finished thread left behind (S154): the servers it started, and
//! its worktree's build output. src/nebula/sweepRunner.ts asks for it when a
//! worktree is gone from the list, autoclean/ when its PR merged and it stays.
//! procs.rs says whose each process is; `jobs_to_stop` decides, from that
//! alone, so every refusal is tested without running anything.

use super::procs::{self, Proc};
use crate::cleanup;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Sweep {
    pub worktree: PathBuf,
    /// The project's main checkout.
    pub repo: PathBuf,
    /// The folders the project's worktrees live in (cleanup.rs's guard).
    pub roots: Vec<PathBuf>,
    /// The commit its PR merged.
    pub head: Option<String>,
    /// The threads that were in it, all stopped.
    pub agents: Vec<String>,
    /// Every other checkout on this machine, the main one included.
    pub others: Vec<PathBuf>,
    /// The worktree was removed; otherwise its PR merged and it's still there.
    pub gone: bool,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Stopped {
    pub pid: u32,
    pub name: String,
    pub ports: Vec<u16>,
}

#[derive(Serialize, Debug, Default)]
pub struct Swept {
    /// The processes that listened, or a job's first when none did.
    pub stopped: Vec<Stopped>,
    /// Bytes of build output deleted.
    pub freed: u64,
    /// Why the build output stayed, or nothing was done at all.
    pub kept: Option<String>,
}

/// Whose the threads' processes are and where they may not be working.
pub struct Scene<'a> {
    pub agents: &'a [String],
    pub worktree: &'a Path,
    pub others: &'a [PathBuf],
    pub gone: bool,
    /// nebula's daemon: the parent of every thread's CLI.
    pub daemon: u32,
    /// This process.
    pub me: u32,
}

/// The checkout `cwd` is in is another than the worktree: the deepest wins,
/// as worktrees may sit inside their project's main checkout.
fn elsewhere(cwd: &Path, s: &Scene) -> bool {
    let depth = |p: &Path| cwd.starts_with(p).then(|| p.components().count());
    let here = depth(s.worktree);
    let other = s.others.iter().filter_map(|o| depth(o)).max();
    other.is_some() && other > here
}

/// The jobs to stop, each as its processes, the topmost first. A job is
/// everything under the topmost process of one of the threads' that isn't in
/// the thread's own session (the agent CLI, and what it keeps by it).
pub fn jobs_to_stop<'a>(procs: &'a [Proc], s: &Scene) -> Vec<Vec<&'a Proc>> {
    let by_pid: HashMap<u32, &Proc> = procs.iter().map(|p| (p.pid, p)).collect();
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for p in procs {
        children.entry(p.ppid).or_default().push(p.pid);
    }
    let cli: HashSet<u32> = procs
        .iter()
        .filter(|p| p.ppid == s.daemon)
        .map(|p| p.sid)
        .collect();
    let mut spared = procs::line_of(procs, s.daemon);
    spared.extend(procs::line_of(procs, s.me));
    let theirs = |p: &Proc| {
        p.agent.as_ref().is_some_and(|a| s.agents.contains(a))
            && !cli.contains(&p.sid)
            && !spared.contains(&p.pid)
    };

    // Each of the threads' processes, under the topmost it descends from.
    let mut roots: BTreeMap<u32, ()> = BTreeMap::new();
    for p in procs.iter().filter(|p| theirs(p)) {
        let mut top = p;
        let mut seen = HashSet::from([p.pid]);
        while let Some(up) = by_pid.get(&top.ppid).filter(|up| theirs(up)) {
            if !seen.insert(up.pid) {
                break;
            }
            top = up;
        }
        roots.insert(top.pid, ());
    }

    roots
        .into_keys()
        .filter_map(|root| {
            let mut pids = vec![root];
            let mut seen = HashSet::from([root]);
            let mut i = 0;
            while i < pids.len() {
                for c in children.get(&pids[i]).into_iter().flatten() {
                    if seen.insert(*c) {
                        pids.push(*c);
                    }
                }
                i += 1;
            }
            let job: Vec<&Proc> = pids.iter().filter_map(|p| by_pid.get(p).copied()).collect();
            // All of it has to be the threads', or a child that dropped its
            // environment: another thread's, or nebula's own, spares it all.
            let mixed = job.iter().any(|p| {
                spared.contains(&p.pid) || p.agent.as_ref().is_some_and(|a| !s.agents.contains(a))
            });
            let away = job
                .iter()
                .any(|p| p.cwd.as_deref().is_none_or(|c| elsewhere(c, s)));
            let serves = job.iter().any(|p| !p.ports.is_empty());
            // Tied to the worktree by working in it, every process of it. Else
            // it may be others' too: the first thread to need adb starts the
            // one all projects use, and one that starts tmux there has your
            // sessions under it later.
            let tied = job
                .iter()
                .all(|p| p.cwd.as_deref().is_some_and(|c| c.starts_with(s.worktree)));
            (!mixed && !away && tied && (serves || s.gone)).then_some(job)
        })
        .collect()
}

extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
}
const SIGTERM: i32 = 15;
const SIGKILL: i32 = 9;

/// Signal the process that was judged, not one that has its PID since.
fn signal(p: &Proc, sig: i32) {
    if procs::started(p.pid).as_ref() != Some(&p.started) {
        return;
    }
    if let Some(pid) = i32::try_from(p.pid).ok().filter(|n| *n > 1) {
        // SAFETY: kill(2) takes two numbers.
        unsafe { kill(pid, sig) };
    }
}

/// Ask a job to end, and make what's left after `limit`.
pub(super) fn stop(job: &[&Proc], limit: Duration) {
    for p in job {
        signal(p, SIGTERM);
    }
    let alive = |p: &&&Proc| procs::started(p.pid).as_ref() == Some(&p.started);
    let until = Instant::now() + limit;
    while job.iter().any(|p| alive(&p)) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(100));
    }
    for p in job.iter().filter(alive) {
        signal(p, SIGKILL);
    }
}

/// Build output by the folder's name. `node_modules` isn't: it was installed,
/// not built. `build` isn't either: too many things are called that.
const OUTPUT: &[&str] = &[
    "target",
    "dist",
    ".next",
    ".nuxt",
    ".turbo",
    ".parcel-cache",
    "DerivedData",
];

/// The worktree's build output: folders git ignores as a whole, by name, and
/// for `target` with the tag cargo puts in its own. Never a link.
pub fn outputs(worktree: &Path) -> Result<Vec<PathBuf>, String> {
    let out = crate::git::git(
        worktree,
        &[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ],
    )?;
    Ok(out
        .split('\0')
        .filter_map(|l| l.strip_suffix('/'))
        .filter(|l| !l.split('/').any(|part| part == "node_modules"))
        .map(|l| worktree.join(l))
        .filter(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            let real = std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir());
            real && OUTPUT.contains(&name) && (name != "target" || p.join("CACHEDIR.TAG").is_file())
        })
        .collect())
}

/// What deleting a folder gives back, or None with a repository anywhere in
/// it: a `dist` that's a clone of its own may hold commits nothing else has.
/// Cargo links one file to several names: each is counted once.
fn size(dir: &Path) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    let mut seen = HashSet::new();
    let mut total = 0;
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        // A clone's `.git`, or a bare repository.
        let bare = ["HEAD", "objects", "refs"]
            .iter()
            .all(|f| d.join(f).exists());
        if bare || std::fs::symlink_metadata(d.join(".git")).is_ok() {
            return None;
        }
        // One that can't be looked into can't be vouched for.
        for e in std::fs::read_dir(d).ok()?.flatten() {
            let m = e.metadata().ok()?;
            if m.is_dir() {
                todo.push(e.path());
            } else if m.nlink() == 1 || seen.insert((m.dev(), m.ino())) {
                total += m.blocks() * 512;
            }
        }
    }
    Some(total)
}

/// Why a worktree that's still there has to be left as it is: the checks a
/// removal makes (unsaved or newer work, not a worktree of the project).
pub fn unsafe_to_touch(ask: &Sweep, home: &Path) -> Option<String> {
    let expect = cleanup::Expect {
        head: ask.head.as_deref(),
        merged: true,
    };
    cleanup::check(&ask.worktree, &ask.repo, home, &ask.roots, false, &expect).keep
}

/// Delete the worktree's build output if nothing there could be lost. Bytes
/// freed, or why it stays.
pub fn delete_outputs(ask: &Sweep, home: &Path) -> Result<u64, String> {
    if let Some(why) = unsafe_to_touch(ask, home) {
        return Err(why);
    }
    let mut freed = 0;
    let mut kept = None;
    for dir in outputs(&ask.worktree)? {
        // As the system names it, which is how open files are listed.
        let real = std::fs::canonicalize(&dir).map_err(|e| e.to_string())?;
        let Some(bytes) = size(&dir) else {
            kept = Some(format!("{} holds a repository", dir.display()));
            continue;
        };
        // Last, as a build may start at any moment.
        if procs::in_use(&real)? {
            kept = Some(format!("{} is in use", dir.display()));
            continue;
        }
        std::fs::remove_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        freed += bytes;
    }
    match kept {
        Some(why) if freed == 0 => Err(why),
        _ => Ok(freed),
    }
}

/// A path as the system names it, past any links (macOS's /tmp is one): a
/// folder that's gone is named by the one it was in.
pub(super) fn real(path: &Path) -> PathBuf {
    if let Ok(p) = std::fs::canonicalize(path) {
        return p;
    }
    match (path.parent().map(std::fs::canonicalize), path.file_name()) {
        (Some(Ok(dir)), Some(name)) => dir.join(name),
        _ => path.to_path_buf(),
    }
}

/// The daemon's PID, from its own file.
pub(crate) fn daemon_pid() -> Option<u32> {
    std::fs::read_to_string(nebula_core::paths::pidfile_path())
        .ok()?
        .trim()
        .parse()
        .ok()
}

pub fn sweep(ask: &Sweep, home: &Path, daemon: Option<u32>, limit: Duration) -> Swept {
    let nothing = |why: &str| Swept {
        kept: Some(why.into()),
        ..Swept::default()
    };
    if !ask.worktree.is_absolute() || ask.worktree == ask.repo {
        return nothing("it isn't a worktree");
    }
    // A disk that went away takes the worktree's folder with it, and its
    // project's: then nothing was removed.
    if !ask.repo.is_dir() {
        return nothing("its project's folder isn't there");
    }
    if ask.gone == ask.worktree.exists() {
        return nothing(if ask.gone {
            "its folder is still there"
        } else {
            "its folder is gone"
        });
    }
    // Work that isn't saved, or came after the merge: its servers are in use too.
    if let Some(why) = (!ask.gone).then(|| unsafe_to_touch(ask, home)).flatten() {
        return nothing(&why);
    }
    let mut out = Swept::default();
    // Without the daemon a thread's CLI can't be told from its servers.
    match daemon.map(|d| (d, procs::all())) {
        Some((daemon, Ok(all))) if all.iter().any(|p| p.pid == daemon) => {
            let others: Vec<PathBuf> = ask.others.iter().map(|p| real(p)).collect();
            let scene = Scene {
                agents: &ask.agents,
                worktree: &real(&ask.worktree),
                others: &others,
                gone: ask.gone,
                daemon,
                me: std::process::id(),
            };
            for job in jobs_to_stop(&all, &scene) {
                // A sandbox another checkout's app is using goes on while its
                // worktree does (leftover.rs keeps that one for it).
                let pids: Vec<u32> = job.iter().map(|p| p.pid).collect();
                if !ask.gone && procs::connected(&pids) == Some(true) {
                    continue;
                }
                stop(&job, limit);
                let serving: Vec<&&Proc> = job.iter().filter(|p| !p.ports.is_empty()).collect();
                let named = if serving.is_empty() {
                    job.iter().take(1).collect()
                } else {
                    serving
                };
                out.stopped.extend(named.into_iter().map(|p| Stopped {
                    pid: p.pid,
                    name: p.name.clone(),
                    ports: p.ports.clone(),
                }));
            }
        }
        Some((_, Err(e))) => out.kept = Some(e),
        _ => out.kept = Some("nebula isn't running".into()),
    }
    if !ask.gone {
        match delete_outputs(ask, home) {
            Ok(freed) => out.freed = freed,
            Err(why) => out.kept = Some(why),
        }
    }
    out
}

/// Stop what a finished worktree's threads left running, and delete what
/// they built there.
#[tauri::command]
pub async fn worktree_sweep(sweep: Sweep) -> Result<Swept, String> {
    tauri::async_runtime::spawn_blocking(move || {
        self::sweep(
            &sweep,
            &crate::scope_guard::home(),
            daemon_pid(),
            Duration::from_secs(3),
        )
    })
    .await
    .map_err(|e| e.to_string())
}
