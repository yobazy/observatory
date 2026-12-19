//! The `cargo` each thread finds first on its PATH (S153), beside its
//! `observatory` (spawn_on/): a full build or test run goes through
//! `observatory heavy`, everything else straight to the real one, and so
//! does everything when the app isn't where it was, or is an older one that
//! has no `heavy` (the `observatory` beside it, which each build writes, then
//! doesn't name it). It takes its own folder off PATH, so cargo, and whatever
//! it runs, finds the real one.

use crate::scope_guard::quote;
use std::path::Path;

/// Cargo's commands that compile a lot. `run` isn't one: what it starts may
/// go on for hours, and would keep its turn.
const HEAVY: &str = "build|b|test|t|clippy|check|c|bench|doc|d|install|nextest";

pub fn script(exe: &str) -> String {
    format!(
        r#"#!/bin/sh
# Observatory's cargo for its threads: full builds and test runs take turns on
# this machine (observatory heavy). OBSERVATORY_HEAVY=off skips that.
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
rest=
IFS=:
for d in $PATH; do [ "$d" -ef "$here" ] || rest="${{rest:+$rest:}}$d"; done
unset IFS
PATH=$rest
export PATH
sub=
for a in "$@"; do case $a in +*|-*) ;; *) sub=$a; break ;; esac; done
app={exe}
case $sub in
  {HEAVY}) [ -x "$app" ] && grep -q "observatory heavy" "$here/observatory" 2>/dev/null && exec "$app" heavy -- cargo "$@" ;;
esac
exec cargo "$@"
"#,
        exe = quote(exe)
    )
}

/// Whether a `cargo` other than the one in `dir` is on `path`, or where it's
/// usually put: an app opened from the Dock has a short PATH, and the
/// thread's shell adds to it later.
fn has_cargo(path: &std::ffi::OsStr, home: &Path, dir: &Path) -> bool {
    std::env::split_paths(path)
        .chain([
            home.join(".cargo/bin"),
            "/opt/homebrew/bin".into(),
            "/usr/local/bin".into(),
        ])
        .any(|d| d != dir && d.join("cargo").is_file())
}

/// Put it in `dir`, for `exe`, on a machine that has cargo; take it out of
/// one that doesn't, where it would only look like it did.
pub fn install(dir: &Path, exe: &Path) -> Result<(), String> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    install_for(dir, exe, has_cargo(&path, &crate::scope_guard::home(), dir))
}

pub fn install_for(dir: &Path, exe: &Path, has: bool) -> Result<(), String> {
    let file = dir.join("cargo");
    if !has {
        return match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    }
    crate::spawn_on::put_script(&file, &script(&exe.to_string_lossy()))
}
