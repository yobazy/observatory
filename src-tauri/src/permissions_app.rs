//! Observatory's own folders in `~/Library` (scope_guard's `folders.rs`:
//! its prefs, permissions and their log, moments, caches, logs, and
//! Observatory Dev's folder), which the limits let a thread read so it can
//! debug the app. Some of what's there runs code or sets Claude's rules
//! (permissions.json, the launcher, hooks), so nothing in them is changed:
//! the file tools only read there, and a shell command may name them only
//! to a program that reads what it's given.

use super::Call;
use std::path::Path;

/// Programs that only read the files they're named. Each may also print
/// them, or `cp`/`rsync`/`ditto` copy them out (where they land is checked
/// as a write).
const READERS: &[&str] = &[
    "cat", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "ls", "sed", "wc", "jq",
    "file", "stat", "du", "diff", "cmp", "cut", "tree", "strings", "od", "hexdump", "shasum",
    "md5", "realpath", "readlink", "basename", "dirname", "test", "[", "nl", "column", "bat",
    "find", "echo", "printf", "cp", "rsync", "ditto",
];

/// Whether `name` with `args` only reads what it names: a reader, without
/// the flags that make it write, delete or run something.
pub(super) fn reads_only(name: &str, args: &[String]) -> bool {
    if !READERS.contains(&name) {
        return false;
    }
    let short = |a: &String, c: char| a.starts_with('-') && !a.starts_with("--") && a.contains(c);
    !args.iter().any(|a| match name {
        // In place.
        "sed" => short(a, 'i') || a.starts_with("--in-place"),
        // A preprocessor is a program it runs on each file.
        "rg" => a.starts_with("--pre"),
        "find" => {
            matches!(
                a.as_str(),
                "-delete" | "-exec" | "-execdir" | "-ok" | "-okdir"
            ) || a.starts_with("-fprint")
                || a.starts_with("-fls")
        }
        "rsync" => a == "--remove-source-files" || a.starts_with("--delete"),
        _ => false,
    })
}

pub(super) fn app_no(p: &Path) -> Call {
    Call::Deny(only_read(p))
}

pub(super) fn only_read(p: &Path) -> String {
    format!(
        "{} is in Observatory's own folders, which Run free only reads.",
        p.display()
    )
}

/// Why a command that names Observatory's folders is refused: it isn't
/// one that only reads.
pub(super) fn not_a_reader(name: &str, p: &Path) -> String {
    format!(
        "`{name}` names {}, in Observatory's own folders, which Run free only lets reading \
         commands (cat, grep, tail, ls, sed -n, jq, cp out of it) name.",
        p.display()
    )
}

#[cfg(test)]
mod tests {
    use super::super::{Call, Check};
    use serde_json::json;
    use std::path::PathBuf;

    const APP: &str = "/Users/me/Library/Application Support/dev.bazil.observatory";
    const LOG: &str = "~/Library/Logs/Observatory Dev live.log";

    fn check() -> Check {
        Check {
            roots: vec![PathBuf::from("/Users/me/code/shop")],
            home: PathBuf::from("/Users/me"),
            cwd: PathBuf::from("/Users/me/code/shop"),
            temp: vec![PathBuf::from("/tmp")],
            ..Check::default()
        }
    }

    fn bash(cmd: &str) -> Call {
        check().judge("Bash", &json!({ "command": cmd }))
    }

    fn is_deny(c: &Call) -> bool {
        matches!(c, Call::Deny(_))
    }

    #[test]
    fn observatorys_own_folders_are_read_by_file_tools_and_reading_commands() {
        let c = check();
        for f in [
            format!("{APP}/permissions.json"),
            format!("{APP}/dev/permission-log.jsonl"),
            format!("{APP}/moments/2026-12-03/moment.json"),
            LOG.to_string(),
            "~/Library/Caches/dev.bazil.observatory/dev/x".into(),
            "~/Library/Application Support/Observatory Dev/live.log".into(),
        ] {
            assert_eq!(
                c.judge("Read", &json!({ "file_path": f })),
                Call::Allow,
                "{f}"
            );
        }
        assert_eq!(
            c.judge("Grep", &json!({ "pattern": "deny", "path": APP })),
            Call::Allow
        );
        let escaped = "~/Library/Application\\ Support/dev.bazil.observatory";
        for cmd in [
            format!("cat \"{APP}/permissions.json\" | jq '.projects'"),
            format!("tail -n 100 \"{LOG}\""),
            format!("grep -n deny {escaped}/dev/permission-log.jsonl | tail -5"),
            format!("ls -la \"{APP}\" \"{APP}/dev\""),
            format!("sed -n '1,20p' \"{APP}/dev/prefs.json\""),
            "tail -f ~/Library/Logs/Observatory*.log".to_string(),
            format!("find \"{APP}/moments\" -name moment.json"),
            format!("cp -R \"{APP}/moments/2026-12-03\" /tmp/moment"),
            format!("wc -l < \"{APP}/permission-log.jsonl\""),
        ] {
            assert_eq!(bash(&cmd), Call::Allow, "{cmd}");
        }
    }

    #[test]
    fn nothing_in_observatorys_own_folders_is_changed_or_run() {
        let c = check();
        let perms = format!("{APP}/permissions.json");
        for tool in ["Write", "Edit", "MultiEdit"] {
            let v = c.judge(tool, &json!({ "file_path": perms }));
            assert!(is_deny(&v), "{tool}");
        }
        assert!(is_deny(&c.judge(
            "mcp__fs__write",
            &json!({ "path": format!("{APP}/hooks/x.sh") })
        )));
        for cmd in [
            format!("echo '{{}}' > \"{perms}\""),
            format!("echo x >> \"{LOG}\""),
            format!("sed -i '' 's/ask/free/' \"{perms}\""),
            format!("sed -ni 's/a/b/p' \"{perms}\""),
            format!("rm \"{APP}/permission-log.jsonl\""),
            format!("rm -rf \"{APP}/moments\""),
            format!("mv \"{perms}\" /tmp/p.json"),
            format!("cp /tmp/x.sh \"{APP}/hooks/run.sh\""),
            format!("cat x | tee \"{perms}\""),
            format!("touch \"{APP}/launcher\""),
            format!("chmod +x \"{APP}/launcher\""),
            format!("\"{APP}/launcher\" --help"),
            format!("bash \"{APP}/hooks/run.sh\""),
            format!("python3 edit.py \"{perms}\""),
            format!("python3 - <<'EOF'\nopen('{perms}', 'w').write('')\nEOF"),
            format!("find \"{APP}\" -name '*.json' -delete"),
            format!("ls \"{APP}\" | xargs rm"),
            format!("rsync -a --remove-source-files \"{APP}/moments/\" /tmp/m/"),
            format!("rg --pre ./x.sh deny \"{APP}\""),
            format!("cd \"{APP}\" && rm permissions.json"),
            "rm ~/Library/Logs/Observatory*".to_string(),
            format!("ln -s /tmp/evil \"{APP}/hooks\""),
        ] {
            assert!(is_deny(&bash(&cmd)), "{cmd}");
        }
    }

    #[test]
    fn the_rest_of_library_stays_refused() {
        let c = check();
        for f in [
            "~/Library/Keychains/login.keychain-db",
            "~/Library/Preferences/dev.bazil.observatory.plist",
            "~/Library/Application Support/Google/Chrome/Default/Cookies",
            "~/Library/Application Support/dev.bazil.observatory/../Google/x",
        ] {
            assert!(is_deny(&c.judge("Read", &json!({ "file_path": f }))), "{f}");
        }
        for cmd in [
            "cat ~/Library/Logs/DiagnosticReports/x.ips",
            "ls ~/Library/Logs/*",
            "security find-generic-password -s x",
        ] {
            assert!(is_deny(&bash(cmd)), "{cmd}");
        }
    }
}
