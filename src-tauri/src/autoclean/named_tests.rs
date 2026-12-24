//! named.rs: what in a log means a folder, and what ties a thread to it.

use super::super::tests::{thread, tree, MIN, NOW};
use super::{tie, Folder, Tie};
use std::path::Path;

fn folder(path: &str) -> Folder {
    Folder::new(
        Path::new(path),
        Path::new("/home/me/shop"),
        Path::new("/home/me"),
    )
}

#[test]
fn a_folder_named_like_a_word_counts_by_its_path_only() {
    let usage = folder("/data2/build/usage");
    for no in [
        r#"{"text":"its usage, the usage limit and usage.ts"}"#,
        // Another folder there, or one with a longer name.
        "cd /data2/build/ideas && npm run usage",
        "ls /data2/build/usage-old /data2/build/usage2",
        "GET $API/usage",
        "/data2/build is where they go; mind the disk usage",
        "cd /data2/build && ls src/usage",
        // In a folder whose name ends the same.
        r#"{"cwd":"/other/build","text":"the usage"}"#,
    ] {
        assert!(!usage.in_line(no), "{no}");
    }
    for yes in [
        r#"{"cwd":"/data2/build/usage"}"#,
        "git -C /data2/build/usage/ status",
        "cat /data2/build/usage/src/a.rs",
        "It's in /data2/build/usage.",
        // Put together in a shell.
        r#"B=/data2/build; git -C \"$B/usage\" log"#,
        r#"B=/data2/build/; cd "${B}"/usage"#,
        "cd /data2/build && git worktree add usage origin/x",
        "git -C /data2/build clone ../shop ./usage",
        r#"{"cwd":"/data2/build","command":"git -C usage log"}"#,
        r#"{\"workdir\":\"/data2/build\",\"cmd\":\"rm usage/a\"}"#,
    ] {
        assert!(usage.in_line(yes), "{yes}");
    }
}

#[test]
fn a_path_counts_however_its_written() {
    let at = folder("/home/me/shop/.claude/worktrees/fix");
    for yes in [
        "/home/me/shop/.claude/worktrees/fix",
        "cd ~/shop/.claude/worktrees/fix",
        "cd $HOME/shop/.claude/worktrees/fix",
        "git -C .claude/worktrees/fix log",
        "cd .claude/worktrees; git -C fix log",
    ] {
        assert!(at.in_line(yes), "{yes}");
    }
    assert!(!at.in_line("the fix is in ~/shop"));
    // A name a program made up is no word, so it's enough by itself.
    let agent = folder("/home/me/shop/.claude/worktrees/agent-a5dab5da4fc370713");
    assert!(agent.in_line("agent-a5dab5da4fc370713 is done"));
    assert!(!agent.in_line("agent-a5dab5da4fc370713b is done"));
    assert!(!folder("/tmp/agent-1").in_line("agent-1 is done"));
}

#[test]
fn a_folder_reached_through_a_link_counts_by_its_real_path_too() {
    let dir = std::env::temp_dir().join(format!("obs-named-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("real/wt")).unwrap();
    std::os::unix::fs::symlink(dir.join("real"), dir.join("link")).unwrap();
    let real = std::fs::canonicalize(dir.join("real/wt")).unwrap();
    let at = folder(dir.join("link/wt").to_str().unwrap());
    assert!(at.in_line(&format!("cd {}", real.display())));
    assert!(at.in_line(&format!("cd {}/link/wt", dir.display())));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_log_that_cant_be_read_ties_only_a_thread_thats_not_at_rest() {
    let (home, at) = (tree(), "/data2/build/usage");
    let mut t = thread("a1", "Lost");
    let ask = |t: &_, names, lead| tie(&home, t, at, names, lead, NOW);
    for lead in [false, true] {
        assert_eq!(ask(&t, None, lead), None);
    }
    // One nebula lost days ago is at rest too.
    for status in ["disconnected", "terminated"] {
        t.status = status.into();
        assert_eq!(ask(&t, None, false), None);
    }
    for status in ["running", "needs_feedback"] {
        t.status = status.into();
        assert_eq!(ask(&t, None, false), Some(Tie::Unread));
    }
    (t.status, t.changed_at) = ("finished".into(), NOW - 29 * MIN);
    assert_eq!(ask(&t, None, false), Some(Tie::Unread));
    // What is known counts, at rest or not.
    t.changed_at = NOW - 31 * MIN;
    assert_eq!(ask(&t, Some(false), false), None);
    assert_eq!(ask(&t, Some(true), false), Some(Tie::Named));
    assert_eq!(ask(&t, Some(true), true), Some(Tie::Agent));
    // Its own worktree is in there.
    let within = tie(&home, &t, "/code/shop-worktrees", None, false, NOW);
    assert_eq!(within, Some(Tie::Inside));
}
