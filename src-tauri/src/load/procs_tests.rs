use super::procs::*;
use std::path::PathBuf;

#[test]
fn a_threads_id_is_read_from_the_environment_by_its_whole_name() {
    let env = b"PATH=/bin\0MY_NEBULA_AGENT_ID=no\0NEBULA_AGENT_ID=01ABC\0X=NEBULA_AGENT_ID=no\0";
    assert_eq!(env_value(env, AGENT_VAR).as_deref(), Some("01ABC"));
    assert_eq!(env_value(b"NEBULA_AGENT_ID=\0", AGENT_VAR), None);
    assert_eq!(env_value(b"", AGENT_VAR), None);
}

/// KERN_PROCARGS2's layout: the count, the path, padding, arguments, then
/// the environment. Someone else's `grep NEBULA_AGENT_ID=…` isn't a thread's.
#[test]
fn an_argument_that_looks_like_the_id_isnt_one() {
    let mut buf = 3i32.to_ne_bytes().to_vec();
    buf.extend(b"/usr/bin/grep\0\0\0\0grep\0NEBULA_AGENT_ID=01FAKE\0log\0HOME=/Users/me\0NEBULA_AGENT_ID=01REAL\0");
    let env = env_of(&buf);
    assert!(env.starts_with(b"HOME="));
    assert_eq!(env_value(env, AGENT_VAR).as_deref(), Some("01REAL"));
    // Cut short, or empty (another user's process): no environment.
    assert_eq!(env_of(&buf[..24]), b"");
    assert_eq!(env_of(b""), b"");
}

#[test]
fn a_deleted_working_folder_keeps_its_name() {
    assert_eq!(
        undeleted("/w/fix (deleted)".into()),
        PathBuf::from("/w/fix")
    );
    assert_eq!(undeleted("/w/fix".into()), PathBuf::from("/w/fix"));
}

#[cfg(target_os = "linux")]
#[test]
fn proc_stat_is_read_past_a_name_with_brackets_and_spaces() {
    let stat = "42 (a) b (c) S 7 42 40 0 -1 4194304 1 2 3 4 5 6 7 8 20 0 1 0 987654 1 1";
    assert_eq!(
        parse_stat(stat),
        Some(("a) b (c".into(), 7, 40, "987654".into()))
    );
    assert_eq!(parse_stat("42 (cut"), None);
}

#[cfg(target_os = "linux")]
#[test]
fn only_listening_sockets_count() {
    let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:117D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 101 1 0\n\
   1: 0100007F:117D 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 102 1 0\n";
    let got = parse_listeners(table);
    assert_eq!(got.into_iter().collect::<Vec<_>>(), [(101, 4477)]);
}

#[test]
fn this_process_is_found_as_the_system_has_it() {
    let me = std::process::id();
    let all = all().unwrap();
    let mine = all.iter().find(|p| p.pid == me).unwrap();
    assert_eq!(started(me).as_ref(), Some(&mine.started));
    assert_eq!(
        mine.cwd.as_ref().map(|c| c.canonicalize().unwrap()),
        std::env::current_dir()
            .ok()
            .map(|c| c.canonicalize().unwrap())
    );
    assert!(line_of(&all, me).contains(&mine.ppid));
    assert_eq!(started(u32::MAX / 2), None);
}

#[test]
fn a_threads_cli_is_the_daemons_own_child_with_its_id() {
    let mut child = std::process::Command::new("sleep")
        .arg("30")
        .env("NEBULA_AGENT_ID", "01CHILD")
        .spawn()
        .unwrap();
    // Until it's `sleep`, its environment is still this process's.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    let me = std::process::id();
    let mut found = None;
    while found.is_none() && std::time::Instant::now() < deadline {
        found = child_started(me, "01CHILD");
    }
    let elsewhere = child_started(child.id(), "01CHILD");
    let other = child_started(me, "01OTHER");
    child.kill().unwrap();
    child.wait().unwrap();
    let off = chrono::Utc::now().timestamp_millis() - found.unwrap();
    assert!((-3_000..8_000).contains(&off), "{off} ms ago");
    assert_eq!((elsewhere, other), (None, None));
}
