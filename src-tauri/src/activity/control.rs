use super::*;
use serde::Deserialize;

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
                .arg(sig)
                .args(ids)
                .output()
                .map_err(|e| e.to_string())?;
            if out.status.success() {
                Ok(())
            } else {
                Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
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

#[test]
fn rejects_reused_pid_and_non_root_tree_actions() {
    let rows = build(
        &super::tests::snap("p200\nn/tmp\n", ""),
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
