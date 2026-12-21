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
    // `; :` keeps the shell: macOS's sh would become `sleep 30` and lose
    // the arguments that make it a resume.
    let mut child_proc = std::process::Command::new("sh")
        .args(["-c", "sleep 30; :", "resume"])
        .env("NEBULA_AGENT_ID", "01CHILD")
        .spawn()
        .unwrap();
    // Until it has exec'd, its environment is still this process's. What it
    // starts carries the id too, and isn't the CLI (the pid says which).
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    let me = std::process::id();
    let mut found = None;
    while std::time::Instant::now() < deadline {
        found = child(me, "01CHILD").filter(|c| c.args.len() == 4);
        if found.is_some() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let elsewhere = child(u32::MAX / 2, "01CHILD");
    let other = child(me, "01OTHER");
    let mine = all()
        .unwrap()
        .into_iter()
        .find(|p| p.pid == child_proc.id());
    child_proc.kill().unwrap();
    child_proc.wait().unwrap();
    let found = found.unwrap();
    assert_eq!(
        (found.pid, &found.args[1..]),
        (
            child_proc.id(),
            &[
                "-c".to_string(),
                "sleep 30; :".to_string(),
                "resume".to_string()
            ][..]
        )
    );
    assert_eq!(started_ms(&mine.unwrap().started), Some(found.at));
    let off = chrono::Utc::now().timestamp_millis() - found.at;
    assert!((-3_000..8_000).contains(&off), "{off} ms ago");
    assert_eq!((elsewhere, other), (None, None));
}

#[test]
fn arguments_come_before_the_environment_in_procargs() {
    let mut buf = 2i32.to_ne_bytes().to_vec();
    buf.extend(b"/bin/codex\0\0\0codex\0resume\0NEBULA_AGENT_ID=01A\0");
    assert_eq!(split_args(args_in(&buf)), ["codex", "resume"]);
    assert_eq!(env_value(env_of(&buf), AGENT_VAR).as_deref(), Some("01A"));
    assert_eq!(args_in(b""), b"");
}

#[test]
fn what_works_in_a_folder_leaves_out_a_cli_and_what_it_started() {
    let dir = std::env::temp_dir().join(format!("obs-beside-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let dir = dir.canonicalize().unwrap();
    let spawn = |cwd: &std::path::Path| {
        std::process::Command::new("sleep")
            .arg("30")
            .current_dir(cwd)
            .spawn()
            .unwrap()
    };
    let mut beside = spawn(&dir);
    let mut elsewhere = spawn(&std::env::temp_dir());
    let at = started_ms(&started(beside.id()).unwrap()).unwrap();
    let seen = started_in(&dir, u32::MAX);
    // This test process is the CLI: what it started doesn't count.
    let mine = started_in(&dir, std::process::id());
    for c in [&mut beside, &mut elsewhere] {
        c.kill().unwrap();
        c.wait().unwrap();
    }
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!((seen, mine), (vec![at], vec![]));
}
