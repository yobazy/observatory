use super::*;

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("observatory-cxl-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    std::fs::canonicalize(&d).unwrap()
}

#[cfg(unix)]
#[test]
fn a_thread_starts_with_its_own_server_and_wakes_in_the_session_found_for_it() {
    use crate::run_free_launch::write_executable;
    let d = scratch("script");
    let bin = d.join("bin");
    let day = d.join("codex/sessions/2026/12/19");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::create_dir_all(&day).unwrap();
    std::fs::write(day.join("rollout-2026-12-19T02-21-59-0199-old.jsonl"), "{}").unwrap();
    // A `codex` that prints what it was started with; `help` is its --help.
    let codex = |help: &str| {
        let text = format!(
            "#!/bin/sh\n[ \"$1\" = --help ] && echo '{help}' && exit\nfor a in \"$@\"; do printf '[%s]' \"$a\"; done\n"
        );
        write_executable(&bin.join("codex"), &text).unwrap();
    };
    let launcher = d.join(LAUNCHER);
    let found = found_dir(&launcher);
    write_executable(&launcher, &script(&found, "codex")).unwrap();
    note(&found, "A1", "0199-old").unwrap();
    note(&found, "A2", "0199-gone").unwrap();
    let run = |agent: &str, args: &[&str]| {
        let out = std::process::Command::new(&launcher)
            .args(args)
            .current_dir(&d)
            .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
            .env("CODEX_HOME", d.join("codex"))
            .env("NEBULA_AGENT_ID", agent)
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned()
    };

    codex("      --no-daemon  Run without the shared server");
    // New, with a prompt; and one nebula has the id of.
    assert_eq!(
        run("A9", &["--yolo", "it's a\ntask"]),
        "[--no-daemon][--yolo][it's a\ntask]"
    );
    assert_eq!(
        run("A1", &["resume", "0199-new", "--cd", "/x", "--yolo"]),
        "[--no-daemon][resume][0199-new][--cd][/x][--yolo]"
    );
    // One it never learned the id of wakes in the session its log gave.
    assert_eq!(
        run("A1", &["--yolo"]),
        format!(
            "[--no-daemon][resume][0199-old][--cd][{}][--yolo]",
            d.display()
        )
    );
    // Its log is gone: a new one, rather than none.
    assert_eq!(run("A2", &["--yolo"]), "[--no-daemon][--yolo]");
    // Not a thread: as it was.
    assert_eq!(run("", &["--version"]), "[--version]");
    // A Codex from before the flag.
    codex("      --yolo");
    assert_eq!(run("A9", &["--yolo"]), "[--yolo]");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn only_plain_ids_are_noted() {
    let d = scratch("note");
    let dir = d.join("found");
    note(&dir, "01MA6JVG", "01a2-9142").unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.join("01MA6JVG")).unwrap(),
        "01a2-9142"
    );
    assert_eq!(noted(&dir, "01MA6JVG").as_deref(), Some("01a2-9142"));
    assert_eq!(noted(&dir, "01OTHER"), None);
    assert_eq!(noted(&dir, "../found/01MA6JVG"), None);
    assert!(note(&dir, "../up", "x").is_err());
    assert!(note(&dir, "a", "x y").is_err());
    assert!(note(&dir, "", "x").is_err());
    let _ = std::fs::remove_dir_all(&d);
}
