//! A merge made only to try two things together, as a reviewer merges main
//! into a pull request: whether it adds anything of its own.

use crate::git::git;
use std::path::Path;

/// Merges of merges looked through, such as main merged in once a round.
pub const DEEP: usize = 8;

#[derive(Debug, PartialEq)]
pub enum Merge {
    /// An ordinary commit, or a merge of more than two.
    No,
    /// Someone settled a conflict in it, or changed something else.
    Own,
    /// It's what git makes of these two by itself.
    Plain([String; 2]),
}

/// git makes the merge again, and says what the commit has that this hasn't.
pub fn merge(path: &Path, commit: &str) -> Result<Merge, String> {
    let line = git(path, &["rev-list", "--no-walk", "--parents", commit, "--"])?;
    let mut parents = line.split_whitespace().skip(1).map(String::from);
    let (Some(a), Some(b), None) = (parents.next(), parents.next(), parents.next()) else {
        return Ok(Merge::No);
    };
    let own = git(
        path,
        &[
            "show",
            "--remerge-diff",
            "--format=",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=none",
            commit,
            "--",
        ],
    )?;
    Ok(match own.trim().is_empty() {
        true => Merge::Plain([a, b]),
        false => Merge::Own,
    })
}
