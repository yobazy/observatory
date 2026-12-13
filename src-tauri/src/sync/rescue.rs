//! "Move my commits to a branch and match origin" (S87), for a main branch
//! that has commits origin lacks: the old tip is kept on a branch of its own
//! (`observatory/backup-main-20261213-0930`), then main is set to origin's,
//! with the same care a fast-forward gets (check.rs): a clean checkout on the
//! branch, or none. Undo puts main back where it was.

use super::check::{oid, owner_fit, owner_of, quiet, refuse, Refusal, GIT};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const BACKUP_PREFIX: &str = "observatory/backup-";

/// What a match did, kept by the app for its Undo.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Matched {
    pub branch: String,
    pub backup: String,
    pub from: String,
    pub to: String,
}

fn is_oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A branch name git takes, and that can't be read as an option.
fn good_branch(repo: &Path, name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && !name.contains('=')
        && super::check::git(repo, &["check-ref-format", &format!("refs/heads/{name}")]).is_ok()
}

/// Set `branch` from `at` to `to`: in its one clean checkout (`reset --keep`,
/// which refuses to overwrite anything), or with a compare-and-swap when no
/// checkout has it.
fn set_branch(repo: &Path, branch: &str, at: &str, to: &str, why: &str) -> Result<(), Refusal> {
    let full = format!("refs/heads/{branch}");
    match owner_of(repo, &full, branch)? {
        Some(w) => {
            owner_fit(&w, &full, branch, at)?;
            quiet(&w, &["reset", "--keep", "-q", to], GIT)
                .map(|_| ())
                .map_err(|e| refuse("in-the-way", super::check::first_line(&e)))
        }
        None => quiet(repo, &["update-ref", "-m", why, &full, to, at], GIT)
            .map(|_| ())
            .map_err(|_| refuse("head-moved", format!("{branch} moved meanwhile."))),
    }
}

/// Keep `branch`'s commits on a backup branch named for `stamp`
/// (`20261213-0930`), then set it to origin's.
pub fn move_commits(repo: &Path, branch: &str, stamp: &str) -> Result<Matched, Refusal> {
    if !good_branch(repo, branch) {
        return Err(refuse(
            "error",
            format!("Can't move a branch named {branch}."),
        ));
    }
    let full = format!("refs/heads/{branch}");
    let (Some(from), Some(to)) = (
        oid(repo, &full),
        oid(repo, &format!("refs/remotes/origin/{branch}")),
    ) else {
        return Err(refuse(
            "error",
            format!("{branch} or origin/{branch} is missing."),
        ));
    };
    let ahead = super::check::counts(repo, &from, &to).map_or(0, |(a, _)| a);
    if ahead == 0 {
        return Err(refuse(
            "error",
            format!("{branch} has no commits origin lacks: Sync now moves it."),
        ));
    }
    let base = format!("{BACKUP_PREFIX}{branch}-{stamp}");
    let backup = (1..100)
        .map(|n| {
            if n == 1 {
                base.clone()
            } else {
                format!("{base}-{n}")
            }
        })
        .find(|b| oid(repo, &format!("refs/heads/{b}")).is_none())
        .ok_or_else(|| refuse("error", "Too many backups of this minute."))?;
    let backup_ref = format!("refs/heads/{backup}");
    // The zero id: made only if it doesn't exist.
    quiet(
        repo,
        &["update-ref", &backup_ref, &from, &"0".repeat(from.len())],
        GIT,
    )
    .map_err(|e| {
        refuse(
            "error",
            format!(
                "Couldn't keep the commits: {}",
                super::check::first_line(&e)
            ),
        )
    })?;
    let why = format!("observatory: match origin/{branch}, old tip kept on {backup}");
    if let Err(r) = set_branch(repo, branch, &from, &to, &why) {
        // Nothing moved, so the backup isn't needed.
        let _ = quiet(repo, &["update-ref", "-d", &backup_ref, &from], GIT);
        return Err(r);
    }
    Ok(Matched {
        branch: branch.to_string(),
        backup,
        from,
        to,
    })
}

/// Put `branch` back where a match found it, while it's still at origin's
/// commit the match set; the backup branch goes, since main holds it again.
pub fn undo(repo: &Path, m: &Matched) -> Result<(), Refusal> {
    if !good_branch(repo, &m.branch)
        || !m.backup.starts_with(BACKUP_PREFIX)
        || !good_branch(repo, &m.backup)
        || !is_oid(&m.from)
        || !is_oid(&m.to)
    {
        return Err(refuse("error", "That isn't something Observatory moved."));
    }
    let full = format!("refs/heads/{}", m.branch);
    if oid(repo, &full).as_deref() != Some(m.to.as_str()) {
        return Err(refuse(
            "head-moved",
            format!("{} moved since, so it's left where it is.", m.branch),
        ));
    }
    let why = format!("observatory: undo matching origin/{}", m.branch);
    set_branch(repo, &m.branch, &m.to, &m.from, &why)?;
    let _ = quiet(
        repo,
        &[
            "update-ref",
            "-d",
            &format!("refs/heads/{}", m.backup),
            &m.from,
        ],
        GIT,
    );
    Ok(())
}
