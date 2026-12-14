//! What the assistant needs next (S97), from the daemon's world: its
//! folder as a project, its thread in the main checkout, that thread alive.
//! Pure, so the tests hand it worlds.

use std::path::Path;

/// A project as the plan needs it.
#[derive(Clone, Debug, PartialEq)]
pub struct Proj {
    pub id: String,
    pub name: String,
    pub repo_path: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Tree {
    pub id: String,
    pub project_id: String,
    pub path: String,
    pub branch: String,
    pub is_main: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Thread {
    pub id: String,
    pub worktree_id: String,
    pub name: String,
    /// nebula's status word: "running", "finished", "terminated", ….
    pub status: String,
    pub archived: bool,
    pub unseen: bool,
    /// Its session has a live terminal.
    pub alive: bool,
    /// "claude", "codex", ….
    pub kind: String,
    /// nebula's orchestrator row, which may spawn in any project.
    pub orchestrator: bool,
    pub status_changed_at: i64,
}

/// The daemon's projects, worktrees and threads.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct World {
    pub projects: Vec<Proj>,
    pub worktrees: Vec<Tree>,
    pub threads: Vec<Thread>,
}

/// The next thing to do for the assistant.
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    /// Its folder isn't a project yet.
    AddProject,
    /// Its project has no main checkout yet (it's arriving).
    Wait,
    /// No thread of its own: start one in this worktree.
    Create { worktree: String },
    /// Its thread's session ended: start it again, resumed.
    Restart { agent: String },
    /// Running.
    Running { agent: String },
}

/// Paths as the same folder: no trailing slash, and macOS's `/private` off.
fn same(a: &str, b: &Path) -> bool {
    let norm = |p: &str| {
        let p = p.trim_end_matches('/');
        p.strip_prefix("/private").unwrap_or(p).to_string()
    };
    norm(a) == norm(&b.to_string_lossy())
}

/// The assistant's project in `w`, by its folder.
pub fn project_of<'a>(w: &'a World, folder: &Path) -> Option<&'a Proj> {
    w.projects.iter().find(|p| same(&p.repo_path, folder))
}

/// The assistant's thread: a live Claude thread in its project, nebula's
/// orchestrator row and the one called Assistant first, then the newest.
pub fn thread_of<'a>(w: &'a World, folder: &Path) -> Option<&'a Thread> {
    let p = project_of(w, folder)?;
    let trees: Vec<&str> = w
        .worktrees
        .iter()
        .filter(|t| t.project_id == p.id)
        .map(|t| t.id.as_str())
        .collect();
    w.threads
        .iter()
        .filter(|a| !a.archived && a.kind == "claude" && trees.contains(&a.worktree_id.as_str()))
        .max_by_key(|a| (a.orchestrator, a.name == super::NAME, a.status_changed_at))
}

pub fn plan(w: &World, folder: &Path) -> Step {
    let Some(p) = project_of(w, folder) else {
        return Step::AddProject;
    };
    if let Some(a) = thread_of(w, folder) {
        return if a.alive {
            Step::Running {
                agent: a.id.clone(),
            }
        } else {
            Step::Restart {
                agent: a.id.clone(),
            }
        };
    }
    match w
        .worktrees
        .iter()
        .find(|t| t.project_id == p.id && t.is_main)
    {
        Some(t) => Step::Create {
            worktree: t.id.clone(),
        },
        None => Step::Wait,
    }
}
