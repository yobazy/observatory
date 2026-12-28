//! nebula puts its hooks in `.claude/settings.local.json` of every checkout
//! Claude Code runs in, a spare session's too, so a project just added showed
//! a change nobody made. Claude Code means that file to stay out of git, but
//! only sees to it for settings it writes itself; this does it for nebula's,
//! through the repo's own `info/exclude`, so no tracked file changes. git
//! goes on showing changes to one the repo tracks.

use std::path::Path;
use std::sync::Mutex;

const FILE: &str = ".claude/settings.local.json";

/// Whether `status` (`git status --porcelain=v2 -z`) has the file, or the
/// folder it's in, as untracked.
fn untracked(status: &str) -> bool {
    status
        .split('\0')
        .filter_map(|entry| entry.strip_prefix("? "))
        .any(|p| {
            let under = |tail: &str| p == tail || p.ends_with(&format!("/{tail}"));
            under(FILE) || under(".claude/")
        })
}

/// Exclude the file when `status` counts it and nebula's hooks are in it.
/// True when it's newly excluded, so the status is out of date.
pub(crate) fn keep_out(checkout: &Path, status: &str) -> bool {
    if !untracked(status) {
        return false;
    }
    let ours = std::fs::read_to_string(checkout.join(FILE))
        .is_ok_and(|text| text.contains("NEBULA_AGENT_ID"));
    // A folder's many checkouts are read side by side, and share the one file.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    ours && crate::workspace_hooks::exclude(
        checkout,
        &format!("**/{FILE}"),
        "Claude Code's local settings, where nebula keeps its hooks",
    )
}

#[cfg(test)]
mod tests {
    use crate::git::{git, run_status};
    use std::path::{Path, PathBuf};

    const HOOKS: &str =
        r#"{"hooks":{"Stop":[{"hooks":[{"command":"[ -z \"$NEBULA_AGENT_ID\" ]"}]}]}}"#;

    fn repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-local-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        // Not the global ignore of whoever runs this, which may have the file.
        for args in [
            &["init", "-q"][..],
            &["config", "core.excludesFile", "/dev/null"],
            &["config", "user.name", "a"],
            &["config", "user.email", "a@example.com"],
        ] {
            git(&dir, args).unwrap();
        }
        std::fs::write(dir.join("README.md"), "hi\n").unwrap();
        commit(&dir);
        dir
    }

    fn commit(dir: &Path) {
        git(dir, &["add", "."]).unwrap();
        git(dir, &["commit", "-qm", "first"]).unwrap();
    }

    fn exclude(dir: &Path) -> String {
        std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap_or_default()
    }

    #[test]
    fn nebulas_hooks_are_no_change_of_yours() {
        let dir = repo("hooks");
        std::fs::write(dir.join(super::FILE), HOOKS).unwrap();
        assert_eq!(run_status(&dir), (0, 0));
        assert_eq!(run_status(&dir), (0, 0));
        assert_eq!(exclude(&dir).matches(super::FILE).count(), 1);
        // Another file beside it still counts.
        std::fs::write(dir.join(".claude/settings.json"), "{}").unwrap();
        assert_eq!(run_status(&dir), (1, 0));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn one_the_repo_tracks_still_shows_its_changes() {
        let dir = repo("tracked");
        std::fs::write(dir.join(super::FILE), "{}").unwrap();
        commit(&dir);
        std::fs::write(dir.join(super::FILE), HOOKS).unwrap();
        assert_eq!(run_status(&dir), (0, 1));
        // Even once another checkout of it has had the file excluded.
        crate::workspace_hooks::exclude(&dir, &format!("**/{}", super::FILE), "x");
        assert_eq!(run_status(&dir), (0, 1));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn one_without_nebulas_hooks_is_left_alone() {
        let dir = repo("yours");
        std::fs::write(dir.join(super::FILE), "{}").unwrap();
        assert_eq!(run_status(&dir), (1, 0));
        assert!(!exclude(&dir).contains(super::FILE));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
