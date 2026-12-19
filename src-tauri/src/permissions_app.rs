//! What a thread may read of Observatory's own in `~/Library`, to debug the
//! app: the logs, settings, moments and pastes scope_guard's `folders.rs`
//! names. Keys lie beside them, so nothing else there is read, and since
//! some of it runs code or sets Claude's rules, none of it is changed. The
//! file tools read what's named. A shell command may name it only to a
//! program that just reads, in a line where nothing is left to guess: text
//! worked out as it runs, or handed to another program, could lead to a key.
//! Both the limits and the scope guard read commands this way.

use super::sed;
use super::{Call, Check};
use std::path::{Path, PathBuf};

/// Programs that only read the files they're named, whatever their flags
/// but for the ones `reads_only` knows. None prints or makes up a path.
const READERS: &[&str] = &[
    "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "sed", "wc", "jq", "stat", "du",
    "diff", "cmp", "cut", "shasum", "md5", "test", "[", "find", "cp",
];
/// Programs that take text from a pipe and neither open nor run what's in it.
const FILTERS: &[&str] = &["sort", "uniq", "tr", "column", "nl", "fold", "paste", "rev"];
/// Wrappers that only run the program after them.
const WRAPPERS: &[&str] = &["timeout", "nice"];

/// Whether `name` with `args` only reads what it names.
pub(super) fn reads_only(name: &str, args: &[String]) -> bool {
    READERS.contains(&name)
        && match name {
            "sed" => {
                let args: Vec<&str> = args.iter().map(String::as_str).collect();
                sed::does(&args).only_prints()
            }
            // A preprocessor is a program it runs on each file.
            "rg" => !args
                .iter()
                .any(|a| a.starts_with("--pre") || a.starts_with("--hostname-bin")),
            "find" => !args.iter().any(|a| {
                ["-delete", "-exec", "-ok", "-fprint", "-fls", "-files0"]
                    .iter()
                    .any(|f| a.starts_with(f))
            }),
            // Not `-l` or `-s`: a link would open the file to a later write.
            "cp" => args.iter().filter(|a| a.starts_with('-')).all(|a| {
                a[1..].chars().all(|c| "RrapPvnf".contains(c))
                    || matches!(a.as_str(), "--recursive" | "--archive" | "--verbose")
            }),
            _ => true,
        }
}

/// Whether `name` may take the output of a command that names these files.
pub(super) fn filters(name: &str, args: &[String]) -> bool {
    FILTERS.contains(&name) || (name != "cp" && name != "find" && reads_only(name, args))
}

pub(super) fn plain_wrapper(name: &str) -> bool {
    WRAPPERS.contains(&name)
}

pub(super) fn app_no(p: &Path) -> Call {
    Call::Deny(only_read(p))
}

pub(super) fn only_read(p: &Path) -> String {
    format!(
        "{} is Observatory's own, which threads read but never change.",
        p.display()
    )
}

/// Why a command that names Observatory's files is refused: it isn't one
/// that only reads.
pub(super) fn not_a_reader(name: &str, p: &Path) -> String {
    format!(
        "`{name}` names {}, which is Observatory's own: only plain reading commands (cat, grep, \
         tail, ls, sed -n, jq, cp out of it) may name it.",
        p.display()
    )
}

/// Why a line that reads them is refused for something else in it.
pub(super) fn left_to_guess(what: &str) -> String {
    format!(
        "This line reads Observatory's own files in ~/Library, and {what}, which could lead to \
         its keys there. Run the read on its own, with its path written out."
    )
}

/// Why `command`, a task thread's, is refused for what it does in
/// `~/Library`; None when it stays out or only reads what it may.
pub(crate) fn library_refusal(
    roots: &[PathBuf],
    home: &Path,
    cwd: &Path,
    command: &str,
) -> Option<String> {
    let check = Check {
        only_library: true,
        ..Check::new(roots.to_vec(), home, cwd)
    };
    match check.shell(command) {
        Call::Deny(why) => Some(why),
        _ => None,
    }
}

#[cfg(test)]
#[path = "permissions_app_tests.rs"]
mod tests;
