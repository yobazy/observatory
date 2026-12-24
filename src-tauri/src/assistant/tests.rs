//! The assistant (S97) against a stand-in daemon: its folder and CLAUDE.md
//! made once, its thread started, started again when killed, an edited
//! CLAUDE.md left alone and one of ours brought up to date, one process
//! keeping it.

use super::plan::{Proj, Thread, Tree, World};
use super::run::{tick, Did, Nebula, Runner, GRACE_MS, MAX_RESTARTS};
use super::{
    ensure_files, keep, on_in, Wrote, CLAUDE_MD, CLAUDE_MD_BEFORE, LEASE, SETTINGS, SETTINGS_BEFORE,
};
use crate::health::lease::{Lease, Role};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// A fresh folder of its own, removed when the test is done.
struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Dir {
        let dir = std::env::temp_dir().join(format!("obs-assistant-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Dir(dir)
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A daemon that does what it's asked to its own world, and remembers it.
#[derive(Default)]
struct FakeDaemon {
    world: Mutex<World>,
    calls: Mutex<Vec<String>>,
}

impl FakeDaemon {
    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
    fn kill(&self, id: &str) {
        let mut w = self.world.lock().unwrap();
        let a = w.threads.iter_mut().find(|a| a.id == id).unwrap();
        a.alive = false;
        a.status = "terminated".into();
    }
}

impl Nebula for FakeDaemon {
    fn world(&self) -> World {
        self.world.lock().unwrap().clone()
    }
    async fn add_project(&self, folder: &Path) -> Result<(), String> {
        self.calls
            .lock()
            .unwrap()
            .push(format!("AddProject {}", folder.display()));
        let mut w = self.world.lock().unwrap();
        w.projects.push(Proj {
            id: "p9".into(),
            name: "Assistant".into(),
            repo_path: folder.display().to_string(),
        });
        w.worktrees.push(Tree {
            id: "w9".into(),
            project_id: "p9".into(),
            path: folder.display().to_string(),
            branch: "main".into(),
            is_main: true,
        });
        Ok(())
    }
    async fn create_agent(&self, worktree: &str, _folder: &Path) -> Result<String, String> {
        self.calls
            .lock()
            .unwrap()
            .push(format!("CreateAgent {worktree}"));
        let mut w = self.world.lock().unwrap();
        w.threads.push(Thread {
            id: "agent-7".into(),
            worktree_id: worktree.into(),
            name: "Assistant".into(),
            status: "fresh".into(),
            archived: false,
            unseen: false,
            alive: true,
            kind: "claude".into(),
            orchestrator: true,
            status_changed_at: 1,
        });
        Ok("agent-7".into())
    }
    async fn hold(&self, agent: &str) -> Result<(), String> {
        self.calls.lock().unwrap().push(format!("Attach {agent}"));
        Ok(())
    }
    async fn restart(&self, agent: &str) -> Result<(), String> {
        self.calls
            .lock()
            .unwrap()
            .push(format!("RestartAgent {agent}"));
        let mut w = self.world.lock().unwrap();
        let a = w.threads.iter_mut().find(|a| a.id == agent).unwrap();
        a.alive = true;
        a.status = "fresh".into();
        Ok(())
    }
}

fn run<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

#[test]
fn a_serve_with_it_on_makes_its_folder_once_starts_it_and_starts_it_again_when_killed() {
    let dir = Dir::new("keep");
    let folder = dir.0.join("observatory/assistant");
    let daemon = FakeDaemon::default();
    let mut lease = Lease::named(&dir.0, LEASE, "k1", Role::Serve);
    let mut r = Runner::new(folder.clone());
    let t0 = 1_000_000;

    // Its folder becomes a project, with CLAUDE.md and its permissions.
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, t0)),
        Did::AddedProject
    );
    assert_eq!(
        std::fs::read_to_string(folder.join("CLAUDE.md")).unwrap(),
        CLAUDE_MD
    );
    assert!(
        std::fs::read_to_string(folder.join(".claude/settings.json"))
            .unwrap()
            .contains("Bash(nebula orchestrator spawn:*)")
    );

    // Then its thread, in the main checkout, once the last step had time.
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, t0 + 1_000)),
        Did::Waiting("Waiting for the daemon to show the last step.".into())
    );
    let t1 = t0 + GRACE_MS;
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, t1)),
        Did::Created("agent-7".into())
    );
    for t in [t1 + GRACE_MS, t1 + GRACE_MS + 10_000] {
        assert_eq!(
            run(tick(&mut r, &mut lease, &daemon, true, t)),
            Did::Running("agent-7".into())
        );
    }

    // Killed: started again, the same thread resumed.
    daemon.kill("agent-7");
    let t2 = t1 + 2 * GRACE_MS;
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, t2)),
        Did::Restarted("agent-7".into())
    );
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, t2 + GRACE_MS)),
        Did::Running("agent-7".into())
    );

    assert_eq!(
        daemon.calls(),
        vec![
            format!("AddProject {}", folder.display()),
            "CreateAgent w9".to_string(),
            // Watched, so nebula's idle reaper leaves it: once while it runs.
            "Attach agent-7".to_string(),
            "RestartAgent agent-7".to_string(),
            "Attach agent-7".to_string(),
        ]
    );
}

#[test]
fn an_edited_claude_md_is_left_alone() {
    let dir = Dir::new("edited");
    let folder = dir.0.join("assistant");
    let daemon = FakeDaemon::default();
    let mut lease = Lease::named(&dir.0, LEASE, "k2", Role::Serve);
    let mut r = Runner::new(folder.clone());
    run(tick(&mut r, &mut lease, &daemon, true, 0));
    std::fs::write(folder.join("CLAUDE.md"), "Reply in French.\n").unwrap();
    std::fs::write(folder.join(".claude/settings.json"), "{}").unwrap();
    for i in 1..4 {
        run(tick(&mut r, &mut lease, &daemon, true, i * GRACE_MS));
    }
    assert_eq!(
        std::fs::read_to_string(folder.join("CLAUDE.md")).unwrap(),
        "Reply in French.\n"
    );
    assert_eq!(
        std::fs::read_to_string(folder.join(".claude/settings.json")).unwrap(),
        "{}"
    );
    assert_eq!(ensure_files(&folder).unwrap(), Wrote::default());
}

#[test]
fn a_claude_md_as_we_once_wrote_it_is_brought_up_to_date_and_any_edit_keeps_it() {
    let dir = Dir::new("shipped");
    let folder = dir.0.join("assistant");
    let md = folder.join("CLAUDE.md");
    let read = || std::fs::read_to_string(&md).unwrap();
    let both = Wrote {
        claude_md: true,
        settings: true,
    };
    assert_eq!(ensure_files(&folder).unwrap(), both);
    let only_md = Wrote {
        settings: false,
        ..both
    };
    for old in CLAUDE_MD_BEFORE {
        std::fs::write(&md, old).unwrap();
        assert_eq!(ensure_files(&folder).unwrap(), only_md);
        assert_eq!(read(), CLAUDE_MD);
        // Now it's this one: nothing to do.
        assert_eq!(ensure_files(&folder).unwrap(), Wrote::default());

        // One line more, or one end of line less, is an edit.
        for edited in [format!("{old}\nReply in French.\n"), old.trim_end().into()] {
            std::fs::write(&md, &edited).unwrap();
            assert_eq!(ensure_files(&folder).unwrap(), Wrote::default());
            assert_eq!(read(), edited);
        }
    }

    // Its permissions the same, so it can keep its notes without a prompt.
    let settings = folder.join(".claude/settings.json");
    for old in SETTINGS_BEFORE {
        std::fs::write(&settings, old).unwrap();
        assert!(ensure_files(&folder).unwrap().settings);
        assert_eq!(std::fs::read_to_string(&settings).unwrap(), SETTINGS);
    }

    // A link to a file kept elsewhere is the user's, whatever is in it.
    let elsewhere = dir.0.join("mine.md");
    std::fs::write(&elsewhere, CLAUDE_MD_BEFORE[0]).unwrap();
    std::fs::remove_file(&md).unwrap();
    std::os::unix::fs::symlink(&elsewhere, &md).unwrap();
    assert_eq!(ensure_files(&folder).unwrap(), Wrote::default());
    assert_eq!(read(), CLAUDE_MD_BEFORE[0]);
}

#[test]
fn a_settings_json_goes_by_the_same_rule() {
    let dir = Dir::new("settings");
    let path = dir.0.join("settings.json");
    let old = "{ \"permissions\": {} }\n";
    std::fs::write(&path, old).unwrap();
    assert_eq!(keep(&path, SETTINGS, &["{}", old]), Ok(true));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), SETTINGS);
    std::fs::write(&path, "{ \"model\": \"opus\" }").unwrap();
    assert_eq!(keep(&path, SETTINGS, &["{}", old]), Ok(false));
}

#[test]
fn a_thread_that_keeps_ending_is_restarted_three_times_then_left_a_while() {
    let dir = Dir::new("backoff");
    let folder = dir.0.join("assistant");
    let daemon = FakeDaemon::default();
    let mut lease = Lease::named(&dir.0, LEASE, "k3", Role::Serve);
    let mut r = Runner::new(folder.clone());
    run(tick(&mut r, &mut lease, &daemon, true, 0));
    run(tick(&mut r, &mut lease, &daemon, true, GRACE_MS));
    let mut t = 2 * GRACE_MS;
    for _ in 0..MAX_RESTARTS {
        daemon.kill("agent-7");
        assert_eq!(
            run(tick(&mut r, &mut lease, &daemon, true, t)),
            Did::Restarted("agent-7".into())
        );
        t += GRACE_MS;
    }
    daemon.kill("agent-7");
    assert!(matches!(
        run(tick(&mut r, &mut lease, &daemon, true, t)),
        Did::Waiting(_)
    ));
    // Ten minutes after the first, it tries again.
    assert_eq!(
        run(tick(
            &mut r,
            &mut lease,
            &daemon,
            true,
            2 * GRACE_MS + 10 * 60_000
        )),
        Did::Restarted("agent-7".into())
    );
}

#[test]
fn turned_off_or_kept_by_another_process_it_does_nothing() {
    let dir = Dir::new("off");
    let folder = dir.0.join("assistant");
    let daemon = FakeDaemon::default();
    let mut lease = Lease::named(&dir.0, LEASE, "k4", Role::Serve);
    let mut r = Runner::new(folder.clone());
    assert_eq!(run(tick(&mut r, &mut lease, &daemon, false, 0)), Did::Off);
    assert!(!folder.exists());

    // Another serve for the same daemon holds the lease.
    let mut theirs = Lease::named(&dir.0, LEASE, "k4", Role::Serve);
    assert!(theirs.tick(0));
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, 1)),
        Did::NotHeld
    );
    assert!(daemon.calls().is_empty());
    theirs.release();
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, 2)),
        Did::AddedProject
    );
}

#[test]
fn an_archived_assistant_is_made_again_and_another_projects_thread_isnt_taken_for_it() {
    let dir = Dir::new("again");
    let folder = dir.0.join("assistant");
    let daemon = FakeDaemon::default();
    {
        let mut w = daemon.world.lock().unwrap();
        w.projects.push(Proj {
            id: "p1".into(),
            name: "garden".into(),
            repo_path: "/r/garden".into(),
        });
        w.worktrees.push(Tree {
            id: "w1".into(),
            project_id: "p1".into(),
            path: "/r/garden".into(),
            branch: "main".into(),
            is_main: true,
        });
        w.threads.push(Thread {
            id: "agent-1".into(),
            worktree_id: "w1".into(),
            name: "Assistant".into(),
            status: "running".into(),
            archived: false,
            unseen: false,
            alive: true,
            kind: "claude".into(),
            orchestrator: true,
            status_changed_at: 5,
        });
    }
    let mut lease = Lease::named(&dir.0, LEASE, "k5", Role::Serve);
    let mut r = Runner::new(folder.clone());
    run(tick(&mut r, &mut lease, &daemon, true, 0));
    assert_eq!(
        run(tick(&mut r, &mut lease, &daemon, true, GRACE_MS)),
        Did::Created("agent-7".into())
    );
    daemon
        .world
        .lock()
        .unwrap()
        .threads
        .iter_mut()
        .find(|a| a.id == "agent-7")
        .unwrap()
        .archived = true;
    run(tick(&mut r, &mut lease, &daemon, true, 2 * GRACE_MS));
    assert_eq!(
        daemon
            .calls()
            .iter()
            .filter(|c| c.starts_with("CreateAgent"))
            .count(),
        2
    );
}

#[test]
fn it_runs_on_linux_unless_the_prefs_say() {
    assert!(on_in(&serde_json::json!({ "assistantOn": true })));
    assert!(!on_in(&serde_json::json!({ "assistantOn": false })));
    assert_eq!(on_in(&serde_json::json!({})), cfg!(target_os = "linux"));
}
