//! Create new project (S88): a folder in your projects folder, `git init`,
//! and one empty commit, so worktrees can be cut from it at once. What it
//! made is taken away again when a step fails.

use super::clone::{name_problem, taken};
use std::path::{Path, PathBuf};
use std::time::Duration;

const GIT_TIMEOUT: Duration = Duration::from_secs(30);

/// What to say when git has no name and email to commit with.
pub const NO_IDENTITY: &str =
    "git doesn't know who you are yet, so it can't make the first commit. \
Set your name and email once in a terminal: git config --global user.name \"Your Name\" \
and git config --global user.email you@example.com";

/// git's words for a commit refused for want of an identity.
fn is_identity_error(err: &str) -> bool {
    [
        "Author identity unknown",
        "Committer identity unknown",
        "Please tell me who you are",
        "unable to auto-detect email address",
        "empty ident name",
        "no email was given",
        "auto-detection is disabled",
    ]
    .iter()
    .any(|s| err.contains(s))
}

/// Make `parent/name` a new repository with an empty first commit, and
/// return its path. `env` goes to git on top of the app's own (tests point
/// it at their own config).
pub fn create_in(parent: &Path, name: &str, env: &[(&str, &str)]) -> Result<PathBuf, String> {
    if let Some(problem) = name_problem(name) {
        return Err(problem);
    }
    let target = parent.join(name.trim());
    if taken(&target) {
        return Err(format!(
            "{} already exists and isn't empty.",
            target.display()
        ));
    }
    // The highest folder this makes, to take away again on a failure.
    let made = target
        .ancestors()
        .take_while(|p| !p.exists())
        .last()
        .map(Path::to_path_buf);
    std::fs::create_dir_all(&target).map_err(|e| format!("{}: {e}", target.display()))?;
    let roll_back = |err: String| {
        match &made {
            Some(top) => {
                let _ = std::fs::remove_dir_all(top);
            }
            None => {
                let _ = std::fs::remove_dir_all(target.join(".git"));
            }
        }
        Err(err)
    };
    let git = |args: &[&str]| crate::git::run_git(&target, args, GIT_TIMEOUT, env);
    if let Err(e) = git(&["init", "-q"]) {
        return roll_back(e);
    }
    if let Err(e) = git(&[
        "commit",
        "-q",
        "--allow-empty",
        "--no-verify",
        "-m",
        "Initial commit",
    ]) {
        return roll_back(if is_identity_error(&e) {
            NO_IDENTITY.to_string()
        } else {
            e
        });
    }
    std::fs::canonicalize(&target).map_err(|e| format!("{}: {e}", target.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("obs-add-create-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// git's config for a test: only the file given, with `body` in it.
    fn config(root: &Path, body: &str) -> String {
        let file = root.join("gitconfig");
        std::fs::write(&file, body).unwrap();
        file.display().to_string()
    }

    fn with_config(file: &str) -> Vec<(&str, &str)> {
        vec![("GIT_CONFIG_GLOBAL", file), ("GIT_CONFIG_NOSYSTEM", "1")]
    }

    #[test]
    fn a_new_project_is_a_folder_with_one_empty_commit() {
        let root = temp("made");
        let cfg = config(&root, "[user]\n\tname = Ada\n\temail = ada@example.com\n");
        // The projects folder is made when it's missing.
        let parent = root.join("Programming");
        let got = create_in(&parent, "garden", &with_config(&cfg)).unwrap();
        assert_eq!(got, std::fs::canonicalize(parent.join("garden")).unwrap());
        let log = Command::new("git")
            .arg("-C")
            .arg(&got)
            .args(["log", "--format=%s|%an", "--name-only"])
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&log.stdout).trim(),
            "Initial commit|Ada"
        );
        // An empty folder that's there already is used.
        std::fs::create_dir_all(parent.join("empty")).unwrap();
        assert!(create_in(&parent, "empty", &with_config(&cfg))
            .unwrap()
            .join(".git")
            .is_dir());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_slash_dots_or_a_folder_with_something_in_it_are_refused() {
        let root = temp("refused");
        let cfg = config(&root, "[user]\n\tname = Ada\n\temail = ada@example.com\n");
        let env = with_config(&cfg);
        assert_eq!(
            create_in(&root, "a/b", &env).unwrap_err(),
            "A name, not a path: no slashes."
        );
        assert_eq!(
            create_in(&root, "..", &env).unwrap_err(),
            ".. isn't a folder name."
        );
        assert_eq!(
            create_in(&root, ".", &env).unwrap_err(),
            ". isn't a folder name."
        );
        std::fs::create_dir_all(root.join("shop")).unwrap();
        std::fs::write(root.join("shop/notes.txt"), "mine").unwrap();
        assert_eq!(
            create_in(&root, "shop", &env).unwrap_err(),
            format!(
                "{} already exists and isn't empty.",
                root.join("shop").display()
            )
        );
        assert!(!root.join("shop/.git").exists());
        assert!(!root.join("a").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn without_a_git_identity_it_says_how_to_set_one_and_leaves_nothing() {
        let root = temp("noid");
        let cfg = config(&root, "[user]\n\tuseConfigOnly = true\n");
        let parent = root.join("Programming");
        let err = create_in(&parent, "garden", &with_config(&cfg)).unwrap_err();
        assert_eq!(err, NO_IDENTITY);
        // Neither the project nor the projects folder made for it is left.
        assert!(!parent.exists());
        // An empty folder that was there stays, without the .git it got.
        std::fs::create_dir_all(root.join("kept")).unwrap();
        assert_eq!(
            create_in(&root, "kept", &with_config(&cfg)).unwrap_err(),
            NO_IDENTITY
        );
        assert_eq!(std::fs::read_dir(root.join("kept")).unwrap().count(), 0);
        std::fs::remove_dir_all(root).unwrap();
    }
}
