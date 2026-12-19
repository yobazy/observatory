//! The task guard's tests for Observatory's own files in `~/Library`
//! (`folders.rs`): a thread reads what's named there, to debug the app,
//! never its keys, and changes nothing. Commands are read as the limits read
//! them (permissions_app.rs), whose tests hold the long list for both.

use super::tests::{call, is_deny};
use super::*;

const APP: &str = "~/Library/Application Support/dev.bazil.observatory";
const LOG: &str = "~/Library/Logs/Observatory Dev live.log";

fn t1_bash(cmd: &str) -> Verdict {
    call("t1", "Bash", json!({ "command": cmd }))
}

fn read(f: &str) -> Verdict {
    call("t1", "Read", json!({ "file_path": f }))
}

#[test]
fn a_task_thread_reads_observatorys_logs_settings_and_moments() {
    for f in [
        &format!("{APP}/dev/permissions.json"),
        &format!("{APP}/desktop.json"),
        &format!("{APP}/moments/2026-12-03/moment.json"),
        LOG,
    ] {
        assert_eq!(read(f), Verdict::Allow, "{f}");
    }
    let app = "$HOME/Library/Application Support/dev.bazil.observatory";
    let log = "$HOME/Library/Logs/Observatory Dev live.log";
    for cmd in [
        format!("cp -R \"{app}/moments/2026-12-03\" /tmp/moment"),
        format!("cat \"{app}/dev/permissions.json\" | jq .; tail -n 50 \"{log}\""),
        format!("grep -n deny \"{app}/permission-log.jsonl\" && sed -n 1,5p \"{app}/desktop.json\""),
        format!("ls -la \"{app}/moments\""),
        format!("cat \"{app}\"/moments/*/moment.json"),
        // Not a read: a script is told where the app's socket is.
        "OBSERVATORY_CONTROL=\"$HOME/Library/Application Support/Observatory Dev/live-control.sock\" \
         scripts/drive text"
            .into(),
        // Text that only mentions them.
        "grep -rn \"~/Library/Application Support/dev.bazil.observatory\" docs src".into(),
        "rg -n '~/Library/Logs/Observatory' src-tauri".into(),
        "echo \"~/Library/Logs/Observatory is where logs go\" >> docs/x.md".into(),
        "gh pr create --body \"$(cat <<'EOT'\nSee ~/Library/Application Support/dev.bazil.observatory/x\nEOT\n)\"".into(),
        "cd /Users/me/code/shop/observatory && ANDROID_HOME=$HOME/Library/Android/sdk npx expo run:android".into(),
        "export ANDROID_HOME=\"$HOME/Library/Android/sdk\" && cd observatory && ./gradlew build".into(),
        "ls ~/*".into(),
        "test \"$a\" = \"/**\"".into(),
        "export ANDROID_HOME=$HOME/Library/Android/sdk && ./gradlew build".into(),
        format!("scripts/drive replay \"{app}/moments/a\""),
        "git commit -m \"Say what's in ~/Library for Observatory\"".into(),
    ] {
        assert_eq!(t1_bash(&cmd), Verdict::Allow, "{cmd}");
    }
}

#[test]
fn a_task_thread_never_reads_observatorys_keys() {
    for k in [
        "push-vapid.json",
        "push-vapid.tmp",
        "push-subscriptions.json",
        "paired-devices.json",
        "pair-offers.json",
        "machine-tokens.json",
        "a-secret-added-later.json",
    ] {
        for dir in [APP.to_string(), format!("{APP}/dev")] {
            assert!(is_deny(&read(&format!("{dir}/{k}"))), "{dir}/{k}");
            let cmd = format!("cat \"{dir}/{k}\"");
            assert!(is_deny(&t1_bash(&cmd)), "{cmd}");
        }
    }
    let grep = json!({ "pattern": "private", "path": APP });
    assert!(is_deny(&call("t1", "Grep", grep)));
    for cmd in [
        format!("grep -r private \"{APP}\""),
        format!("cp -R \"{APP}\" /tmp/x"),
        format!("tar czf /tmp/x.tgz \"{APP}\""),
        format!("cat \"{APP}\"/push*"),
        format!("cat \"{APP}/$F\""),
        format!("D=\"{APP}\"; cat \"$D/push-vapid.json\""),
        format!("cat \"$(echo \"{APP}/push-vapid.json\")\""),
        format!("cat \"{APP}/moments/../push-vapid.json\""),
        format!("sed -n 'r {APP}/push-vapid.json' README.md"),
        format!("ls \"{APP}/desktop.json\" | sed s/desktop/push-vapid/ | xargs cat"),
        "cat ~/Library/App*/dev.b*/push-vapid.json".into(),
        "cd; cat Library/App*/dev.b*/push-vapid.json".into(),
        "cat $'/Users/me/\\u004cibrary/Application Support/dev.bazil.observatory/push-vapid.json'"
            .into(),
        "cat ~/L*/App*/dev.b*/push-vapid.json".into(),
        format!("for f in \"{APP}/desktop.json\"; do cat \"${{f%/*}}/push-vapid.json\"; done"),
        "cat ~/library/application\\ support/dev.bazil.observatory/push-vapid.json".into(),
    ] {
        assert!(is_deny(&t1_bash(&cmd)), "{cmd}");
    }
    for f in [
        "~/Library/Application Support/ObservatoryPro/desktop.json",
        "~/Library/Application Support/Observatory Dev/import-backup/1/push-vapid.json",
        "~/Library/Preferences/dev.bazil.observatory.plist",
    ] {
        assert!(is_deny(&read(f)), "{f}");
    }
}

#[test]
fn a_task_thread_changes_nothing_of_observatorys() {
    let perms = format!("{APP}/dev/permissions.json");
    for tool in ["Write", "Edit"] {
        let v = call("t1", tool, json!({ "file_path": perms }));
        assert!(is_deny(&v), "{tool}");
    }
    for cmd in [
        format!("rm -rf \"{APP}/moments\""),
        format!("sed -i '' s/x/y/ \"{perms}\""),
        format!("sed -n 'w {perms}' notes.txt"),
        format!("echo '{{}}' > \"{perms}\""),
        format!("cp hook.sh \"{APP}/moments/\""),
        format!("tree -o \"{perms}\" /tmp"),
    ] {
        assert!(is_deny(&t1_bash(&cmd)), "{cmd}");
    }
    // A sed script's files count wherever they are.
    assert!(is_deny(&t1_bash("sed -n 'w ~/Library/x' notes.txt")));
    assert!(is_deny(&t1_bash("sed '1e cat ~/Library/x' notes.txt")));
}
