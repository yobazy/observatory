//! Acting on what the scan found: pause, continue, stop, force quit.
use super::*;
use serde::Deserialize;

/// What to act on, as the page showed it: `started` tells a reused pid, and
/// `tree` takes the session's root with all it started.
#[derive(Deserialize)]
pub struct Target {
    pid: u32,
    started: String,
    tree: bool,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Pause,
    Resume,
    Stop,
    Force,
}

fn matches_target(p: &Proc, t: &Target) -> bool {
    p.pid > 1
        && p.pid == t.pid
        && p.started == t.started
        && (!t.tree || p.session_root == Some(t.pid))
}

/// Whether all `kill` complained of is processes that had already ended: a
/// thread's children come and go between the scan and the signal, and the
/// rest got theirs.
fn only_gone(stderr: &str) -> bool {
    let mut lines = stderr.lines().filter(|l| !l.trim().is_empty()).peekable();
    lines.peek().is_some() && lines.all(|l| l.contains("No such process"))
}

/// Pause, continue or end a process, or a whole session with what it
/// started. Only one the last scan found in a project, and that a fresh scan
/// still finds there, started at the same time and running the same command:
/// a pid can be reused by another program in the meantime.
pub async fn stop_process(
    target: Target,
    action: Action,
    state: &ActivityState,
) -> Result<(), String> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (roots, sessions, old) = {
            let last = shared.lock().map_err(|_| "activity scan poisoned")?;
            let old = last
                .processes
                .iter()
                .find(|p| matches_target(p, &target))
                .ok_or("Process changed. Refresh Activity.")?;
            (last.roots.clone(), last.sessions.clone(), old.clone())
        };
        let now = scan(&roots, &sessions)?;
        if !now.iter().any(|p| {
            matches_target(p, &target)
                && p.command == old.command
                && p.session_root == old.session_root
                && p.worktree == old.worktree
        }) {
            return Err("Process ended or changed. Refresh Activity.".into());
        }
        let mut group: Vec<_> = now
            .iter()
            .filter(|p| p.pid == target.pid || (target.tree && p.session_root == Some(target.pid)))
            .collect();
        group.sort_by_key(|p| (p.pid == target.pid) != (action != Action::Pause));
        let signal = match action {
            Action::Pause => "-STOP",
            Action::Resume => "-CONT",
            Action::Stop => "-TERM",
            Action::Force => "-KILL",
        };
        let send = |sig: &str, paused_only: bool| -> Result<(), String> {
            let ids: Vec<_> = group
                .iter()
                .filter(|p| !paused_only || p.paused)
                .map(|p| p.pid.to_string())
                .collect();
            if ids.is_empty() {
                return Ok(());
            }
            let out = Command::new("/bin/kill")
                .env("LC_ALL", "C")
                .arg(sig)
                .args(ids)
                .output()
                .map_err(|e| e.to_string())?;
            let said = String::from_utf8_lossy(&out.stderr);
            if out.status.success() || only_gone(&said) {
                Ok(())
            } else {
                Err(said.trim().to_string())
            }
        };
        let result = send(signal, action == Action::Resume);
        // A stopped process cannot handle TERM until continued.
        if action == Action::Stop {
            send("-CONT", true)?;
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_reused_pid_and_non_root_tree_actions() {
        let rows = build(
            &crate::activity::tests::snap("p200\nn/tmp\n", ""),
            &["/tmp".into()],
            500,
            &Sessions::new(),
        );
        let p = rows.iter().find(|p| p.pid == 201).unwrap();
        let mut t = Target {
            pid: p.pid,
            started: p.started.clone(),
            tree: true,
        };
        assert!(!matches_target(p, &t));
        t.tree = false;
        assert!(matches_target(p, &t));
        t.started.clear();
        assert!(!matches_target(p, &t));
    }

    #[test]
    fn a_child_that_ended_meanwhile_is_no_failure_but_a_refusal_is() {
        let mac = "kill: 4312: No such process\n";
        let linux = "kill: sending signal to 4312 failed: No such process\n";
        assert!(only_gone(mac));
        assert!(only_gone(linux));
        assert!(!only_gone(&format!(
            "{mac}kill: 77: Operation not permitted\n"
        )));
        assert!(!only_gone(""));
    }
}
