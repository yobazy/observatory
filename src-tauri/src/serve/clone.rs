//! The phone's Clone from URL (S68): a repository by its GitHub `owner/repo`
//! or a git URL, cloned into a folder on this machine, named for the repo.
//! Never prompts (no terminal to answer it): a refusal, such as a private
//! repo without credentials, comes back as git's own message. Only the owner
//! gets this far (auth.rs). And the other way (S69): where a checkout was
//! cloned from, so the phone can tell the same project on two machines.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// A big repository over a slow link takes a while, but not forever.
const CLONE_TIMEOUT: Duration = Duration::from_secs(600);

/// What to hand `git clone`: a GitHub `owner/repo` becomes its https URL;
/// anything else (a URL, `git@host:path`, a local path) goes as it is.
pub fn clone_source(input: &str) -> String {
    let s = input.trim();
    let shorthand = s.split('/').count() == 2
        && !s.contains(':')
        && !s.starts_with(['.', '/', '~'])
        && s.split('/').all(|p| {
            !p.is_empty()
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        });
    if shorthand {
        format!("https://github.com/{}.git", s.trim_end_matches(".git"))
    } else {
        s.to_string()
    }
}

/// The folder a clone of `source` goes into: the repo's name, as `git clone`
/// would pick it (the last part of the path, without `.git`).
pub fn repo_folder(source: &str) -> Option<String> {
    let s = source.trim().trim_end_matches('/');
    let last = s.rsplit(['/', ':']).next()?;
    let name = last.strip_suffix(".git").unwrap_or(last);
    (!name.is_empty() && name != "." && name != "..").then(|| name.to_string())
}

/// Clone `input` into `parent/<repo>` and return the checkout's path.
/// An existing folder of that name is refused, untouched.
pub async fn git_clone(input: String, parent: PathBuf) -> Result<PathBuf, String> {
    tauri::async_runtime::spawn_blocking(move || clone_into(&input, &parent))
        .await
        .map_err(|e| e.to_string())?
}

fn clone_into(input: &str, parent: &Path) -> Result<PathBuf, String> {
    let source = clone_source(input);
    if source.is_empty() {
        return Err("Give a GitHub owner/repo or a git URL.".into());
    }
    if source.starts_with('-') {
        return Err(format!("{source} isn't a repository URL."));
    }
    let name = repo_folder(&source).ok_or_else(|| format!("No repository name in {source}."))?;
    if !parent.is_dir() {
        return Err(format!("{} isn't a folder.", parent.display()));
    }
    let target = parent.join(&name);
    if target.exists() {
        return Err(format!("{} already exists.", target.display()));
    }
    // No password or passphrase prompt: there's no one at a terminal to answer.
    let ssh = std::env::var("GIT_SSH_COMMAND").unwrap_or_else(|_| "ssh -o BatchMode=yes".into());
    crate::git::run_git(
        parent,
        &["clone", "--", &source, &name],
        CLONE_TIMEOUT,
        &[("GIT_TERMINAL_PROMPT", "0"), ("GIT_SSH_COMMAND", &ssh)],
    )?;
    std::fs::canonicalize(&target).map_err(|e| format!("{}: {e}", target.display()))
}

/// The URL a checkout's `origin` is set to, as written in its config (not
/// rewritten by an `insteadOf`), so the phone can group one project across
/// machines. None when there's no origin, or `path` isn't a checkout.
pub async fn git_origin(path: PathBuf) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || origin_of(&path))
        .await
        .ok()
        .flatten()
}

fn origin_of(path: &Path) -> Option<String> {
    if !path.is_dir() {
        return None;
    }
    let out = crate::git::run_git(
        path,
        &["config", "--get", "remote.origin.url"],
        Duration::from_secs(10),
        &[],
    )
    .ok()?;
    let url = out.trim();
    (!url.is_empty()).then(|| url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-clone-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_target_folder_is_the_repos_name_however_its_given() {
        let cases = [
            ("yobazy/observatory", "observatory"),
            ("https://github.com/yobazy/observatory", "observatory"),
            ("https://github.com/yobazy/observatory.git", "observatory"),
            ("https://github.com/yobazy/observatory/", "observatory"),
            ("git@github.com:yobazy/observatory.git", "observatory"),
            ("ssh://git@pc/srv/git/tools.git", "tools"),
            ("/data/repos/shop.git", "shop"),
        ];
        for (input, want) in cases {
            assert_eq!(
                repo_folder(&clone_source(input)).as_deref(),
                Some(want),
                "{input}"
            );
        }
        assert_eq!(repo_folder(""), None);
    }

    #[test]
    fn a_github_shorthand_clones_over_https_and_a_url_goes_as_it_is() {
        assert_eq!(
            clone_source(" yobazy/observatory "),
            "https://github.com/yobazy/observatory.git"
        );
        assert_eq!(
            clone_source("yobazy/observatory.git"),
            "https://github.com/yobazy/observatory.git"
        );
        assert_eq!(
            clone_source("git@github.com:yobazy/observatory.git"),
            "git@github.com:yobazy/observatory.git"
        );
        assert_eq!(clone_source("./repos/shop"), "./repos/shop");
        assert_eq!(clone_source("/srv/shop.git"), "/srv/shop.git");
    }

    #[test]
    fn an_existing_target_folder_is_refused_and_left_as_it_was() {
        let parent = temp("exists");
        let target = parent.join("shop");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("notes.txt"), "mine").unwrap();
        let err = clone_into("/nowhere/shop.git", &parent).unwrap_err();
        assert_eq!(err, format!("{} already exists.", target.display()));
        assert_eq!(
            std::fs::read_to_string(target.join("notes.txt")).unwrap(),
            "mine"
        );
        assert_eq!(std::fs::read_dir(&target).unwrap().count(), 1);
        std::fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn a_local_bare_repo_clones_into_a_folder_named_for_it() {
        let root = temp("bare");
        let bare = root.join("shop.git");
        let git = |dir: &Path, args: &[&str]| {
            let ok = Command::new("git")
                .arg("-C")
                .arg(dir)
                .args(args)
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&root, &["init", "-q", "--bare", "shop.git"]);
        let parent = root.join("Programming");
        std::fs::create_dir_all(&parent).unwrap();
        let got = clone_into(bare.to_str().unwrap(), &parent).unwrap();
        assert_eq!(got, std::fs::canonicalize(parent.join("shop")).unwrap());
        assert!(got.join(".git").is_dir());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_refused_clone_comes_back_as_gits_message_and_leaves_nothing() {
        let parent = temp("refused");
        let err = clone_into(parent.join("missing.git").to_str().unwrap(), &parent).unwrap_err();
        assert!(err.contains("does not exist"), "{err}");
        assert!(!parent.join("missing").exists());
        assert!(clone_into("--upload-pack=x", &parent).is_err());
        std::fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn a_checkouts_origin_is_the_url_it_was_given_and_none_without_one() {
        let root = temp("origin");
        let git = |args: &[&str]| {
            let ok = Command::new("git")
                .arg("-C")
                .arg(&root)
                .args(args)
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q"]);
        assert_eq!(origin_of(&root), None);
        git(&["remote", "add", "origin", "git@github.com:acme/garden.git"]);
        // A rewrite for fetching doesn't change which project it is.
        git(&["config", "url./srv/mirror/.insteadOf", "git@github.com:"]);
        assert_eq!(
            origin_of(&root).as_deref(),
            Some("git@github.com:acme/garden.git")
        );
        assert_eq!(origin_of(&root.join("missing")), None);
        std::fs::remove_dir_all(root).unwrap();
    }
}
