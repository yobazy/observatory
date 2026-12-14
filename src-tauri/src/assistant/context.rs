//! The assistant's `context.md` (S97): the projects on each machine and
//! their threads by where they stand, so it can answer "what's waiting on
//! me?" and start a task in the right project. This machine's from the
//! serve's own daemon connection; the others as a phone last told this
//! serve (`assistant_note_machines`, with the words taskStates.ts gives
//! them). Kept under MAX_BYTES: a long list says its first few and how many
//! more. Pure, so the tests hand it machines.

use super::plan::World;
use serde::Deserialize;
use std::path::Path;

/// The file stays under this, so reading it is cheap.
pub const MAX_BYTES: usize = 20 * 1024;
/// At most this many projects kept for a machine a phone sends.
pub const MAX_PROJECTS: usize = 200;
/// Done threads listed per project, newest first.
const DONE_SHOWN: usize = 5;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Waiting,
    Ready,
    Working,
    Stopped,
    Done,
}

impl State {
    pub(crate) const ALL: [State; 5] = [
        State::Waiting,
        State::Ready,
        State::Working,
        State::Stopped,
        State::Done,
    ];

    fn words(self) -> &'static str {
        match self {
            State::Waiting => "Waiting on me",
            State::Ready => "Ready for me",
            State::Working => "Working",
            State::Stopped => "Stopped",
            State::Done => "Done lately",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct ThreadLine {
    pub name: String,
    pub state: State,
    #[serde(default)]
    pub branch: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Project {
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub threads: Vec<ThreadLine>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub name: String,
    /// The machine the assistant runs on.
    #[serde(default)]
    pub here: bool,
    /// When a phone saw it (ms); none for this machine, which is live.
    #[serde(default)]
    pub seen_at: Option<i64>,
    #[serde(default)]
    pub projects: Vec<Project>,
    /// Its best-scored idea on the Matrix, as the phone ranks it (S98), for
    /// the morning brief.
    #[serde(default)]
    pub top: Option<crate::serve::schedule::Top>,
}

/// Where a thread stands, by nebula's status; none for an archived one.
pub fn state_of(status: &str, unseen: bool, archived: bool) -> Option<State> {
    if archived {
        return None;
    }
    Some(match status {
        "needs_feedback" => State::Waiting,
        "running" | "fresh" => State::Working,
        "finished" if unseen => State::Ready,
        "finished" => State::Done,
        _ => State::Stopped,
    })
}

/// This machine, from the daemon's world: every project but the
/// assistant's own, each thread under its state, newest first.
pub fn here(w: &World, name: &str, folder: &Path) -> Machine {
    let mine = super::plan::project_of(w, folder).map(|p| p.id.clone());
    let mut projects: Vec<Project> = w
        .projects
        .iter()
        .filter(|p| Some(&p.id) != mine.as_ref())
        .map(|p| {
            let mut threads: Vec<(i64, ThreadLine)> = w
                .threads
                .iter()
                .filter_map(|a| {
                    let t = w
                        .worktrees
                        .iter()
                        .find(|t| t.id == a.worktree_id && t.project_id == p.id)?;
                    let state = state_of(&a.status, a.unseen, a.archived)?;
                    let branch = (!t.is_main).then(|| t.branch.clone());
                    Some((
                        a.status_changed_at,
                        ThreadLine {
                            name: a.name.clone(),
                            state,
                            branch,
                        },
                    ))
                })
                .collect();
            threads.sort_by_key(|t| std::cmp::Reverse(t.0));
            Project {
                name: p.name.clone(),
                path: p.repo_path.clone(),
                threads: threads.into_iter().map(|(_, t)| t).collect(),
            }
        })
        .collect();
    projects.sort_by_key(|p| p.name.to_lowercase());
    Machine {
        name: name.to_string(),
        here: true,
        seen_at: None,
        projects,
        top: None,
    }
}

fn names(list: &[&ThreadLine], keep: usize) -> String {
    let shown: Vec<String> = list
        .iter()
        .take(keep)
        .map(|t| match &t.branch {
            Some(b) => format!("{} [{b}]", t.name),
            None => t.name.clone(),
        })
        .collect();
    let more = list.len().saturating_sub(keep);
    match (shown.is_empty(), more) {
        (true, n) => format!("{n}"),
        (false, 0) => shown.join("; "),
        (false, n) => format!("{}; and {n} more", shown.join("; ")),
    }
}

fn render_with(
    machines: &[Machine],
    now: &str,
    seen: &dyn Fn(i64) -> String,
    keep: usize,
    projects: usize,
) -> String {
    let home = machines.iter().find(|m| m.here).map(|m| m.name.as_str());
    let mut out = String::from("# What's on my machines\n\n");
    out.push_str(&format!("Observatory refreshed this {now}."));
    if let Some(h) = home {
        out.push_str(&format!(" You run on {h}: tasks you start go there."));
    }
    out.push('\n');
    for m in machines {
        out.push_str(&format!("\n## {}", m.name));
        match (m.here, m.seen_at) {
            (true, _) => out.push_str(" (you run here)"),
            (false, Some(at)) => out.push_str(&format!(" (as my phone saw it {})", seen(at))),
            (false, None) => {}
        }
        out.push('\n');
        if m.projects.is_empty() {
            out.push_str("\nNo projects.\n");
        }
        for p in m.projects.iter().take(projects) {
            out.push_str(&format!("\n### {}", p.name));
            if !p.path.is_empty() {
                out.push_str(&format!(" ({})", p.path));
            }
            out.push('\n');
            let mut any = false;
            for s in State::ALL {
                let list: Vec<&ThreadLine> = p.threads.iter().filter(|t| t.state == s).collect();
                if list.is_empty() {
                    continue;
                }
                any = true;
                let keep = if s == State::Done {
                    keep.min(DONE_SHOWN)
                } else {
                    keep
                };
                out.push_str(&format!("- {}: {}\n", s.words(), names(&list, keep)));
            }
            if !any {
                out.push_str("- Nothing open.\n");
            }
        }
        let cut = m.projects.len().saturating_sub(projects);
        if cut > 0 {
            out.push_str(&format!("\nAnd {cut} more projects.\n"));
        }
    }
    out
}

/// The file, under MAX_BYTES: each list shortened until it fits, then the
/// projects. `now` says when; `seen` writes a phone's time.
pub fn render(machines: &[Machine], now: &str, seen: &dyn Fn(i64) -> String) -> String {
    let most = machines.iter().map(|m| m.projects.len()).max().unwrap_or(0);
    for keep in [12, 8, 5, 3, 1, 0] {
        let text = render_with(machines, now, seen, keep, most);
        if text.len() <= MAX_BYTES {
            return text;
        }
    }
    let mut projects = most;
    loop {
        projects /= 2;
        let text = render_with(machines, now, seen, 0, projects);
        if text.len() <= MAX_BYTES || projects == 0 {
            let mut text = text;
            if text.len() > MAX_BYTES {
                let mut at = MAX_BYTES;
                while !text.is_char_boundary(at) {
                    at -= 1;
                }
                text.truncate(at);
            }
            return text;
        }
    }
}
