//! The task guard's tests for Observatory's own folders in `~/Library`
//! (`folders.rs`): a thread reads them, to debug the app, and never changes them.

use super::tests::{call, is_deny};
use super::*;

fn t1_bash(cmd: &str) -> Verdict {
    call("t1", "Bash", json!({ "command": cmd }))
}

#[test]
fn a_task_thread_reads_observatorys_own_folders_but_writes_none() {
    let app = "~/Library/Application Support/dev.bazil.observatory";
    let (perms, log) = (
        format!("{app}/dev/permissions.json"),
        "~/Library/Logs/Observatory Dev live.log",
    );
    let read = |f: &str| call("t1", "Read", json!({ "file_path": f }));
    for f in [
        &perms,
        log,
        "~/Library/Caches/dev.bazil.observatory/x",
        "~/Library/Application Support/Observatory Dev/live.pid",
    ] {
        assert_eq!(read(f), Verdict::Allow, "{f}");
    }
    for cmd in [
        format!("cp -R \"{app}/moments/2026-12-03\" /tmp/moment"),
        format!("cat \"{perms}\" | jq .; tail -n 50 \"{log}\""),
        format!("grep -n deny \"{app}/permission-log.jsonl\" && sed -n 1,5p \"{app}/prefs.json\""),
        format!("ls -la \"{app}/dev\""),
    ] {
        assert_eq!(t1_bash(&cmd), Verdict::Allow, "{cmd}");
    }
    for tool in ["Write", "Edit"] {
        assert!(
            is_deny(&call("t1", tool, json!({ "file_path": perms }))),
            "{tool}"
        );
    }
    for cmd in [
        format!("rm -rf \"{app}/moments\""),
        format!("sed -i '' s/x/y/ \"{perms}\""),
        format!("echo '{{}}' > \"{perms}\""),
        format!("cp hook.sh \"{app}/hooks/\""),
    ] {
        assert!(is_deny(&t1_bash(&cmd)), "{cmd}");
    }
    assert!(is_deny(&read(
        "~/Library/Preferences/dev.bazil.observatory.plist"
    )));
}
