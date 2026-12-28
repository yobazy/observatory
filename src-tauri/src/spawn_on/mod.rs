//! A thread starting a thread on another machine (S138): an agent runs
//! `observatory spawn --on pc --project shop "<task>"`, and a new thread
//! starts on pc, in shop, with that task as its first prompt.
//!
//! - The command (cli.rs) is this binary. Each thread finds it on its PATH as
//!   `observatory`, a two-line script in the app's folder (`guard_dir()/bin`).
//! - It talks to this machine's Observatory (the app, or `observatory serve`
//!   where no app runs) over a Unix socket in the app's folder that only this
//!   user can open (endpoint.rs), and only with the token in
//!   `OBSERVATORY_AGENT_TOKEN`. Claude Code threads get the token, and the
//!   folder on their PATH, from a SessionStart hook put in each worktree
//!   beside the guard's (env_hook.rs), through `$CLAUDE_ENV_FILE`: never in a
//!   prompt, the task's text or a log.
//! - This machine's Observatory forwards it to the other machine's
//!   `observatory serve` with the token this machine was paired with
//!   (machine_pair.rs, forward.rs), and that serve asks its daemon for the
//!   thread the way the app's + does (serve/spawn.rs). The Mac app's list
//!   shows it under that machine at once: its connection to the machine hears
//!   the new thread.
//! - The scope guard reads `observatory spawn` as `nebula spawn`: allowed in
//!   the thread's own project (by name), refused elsewhere and for a lead,
//!   and logged in `spawns.log`. The endpoint asks the guard again for the
//!   agent in `NEBULA_AGENT_ID`, for a thread whose CLI runs no hook.

mod cli;
mod endpoint;
mod env_hook;
pub(crate) mod forward;
#[cfg(test)]
mod launch_tests;
#[cfg(test)]
mod tests;

pub(crate) use endpoint::bind as bind_socket;
pub use endpoint::run as run_endpoint;
pub use env_hook::sync as sync_env_hook;

use crate::scope_guard::guard_dir;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The variable a thread's token is in.
pub const TOKEN_VAR: &str = "OBSERVATORY_AGENT_TOKEN";

/// `observatory spawn|machines|projects …` and the SessionStart hook's
/// `--agent-env` run this instead of the app; anything else is None.
pub fn cli_entry(args: &[String]) -> Option<i32> {
    match args.first().map(String::as_str) {
        Some(env_hook::FLAG) => Some(env_hook::run_cli()),
        Some(cli::SPAWN | cli::MACHINES | cli::PROJECTS) => Some(cli::run(args)),
        _ => None,
    }
}

/// The socket the app (or the serve) listens on.
fn socket_path() -> PathBuf {
    guard_dir().join("agent.sock")
}

/// Where the `observatory` script is, for a thread's PATH.
fn bin_dir() -> PathBuf {
    guard_dir().join("bin")
}

/// The token in `dir`, made the first time: 32 hex digits from the system's
/// random source, in a file only this user reads. Kept across restarts, so a
/// thread started earlier still gets in.
fn token_in(dir: &Path) -> Result<String, String> {
    let path = dir.join("agent-token");
    if let Ok(t) = std::fs::read_to_string(&path) {
        if t.trim().len() >= 32 {
            return Ok(t.trim().to_string());
        }
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut bytes = [0u8; 16];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .map_err(|e| format!("couldn't make the agents' token: {e}"))?;
    let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let tmp = path.with_extension("tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|e| e.to_string())?;
    f.write_all(token.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    // The app and a serve starting together: the first one's token stays.
    match std::fs::hard_link(&tmp, &path) {
        Ok(()) => {
            let _ = std::fs::remove_file(&tmp);
            Ok(token)
        }
        Err(_) => match std::fs::read_to_string(&path) {
            Ok(t) if t.trim().len() >= 32 => {
                let _ = std::fs::remove_file(&tmp);
                Ok(t.trim().to_string())
            }
            // One cut short: this one takes its place.
            _ => std::fs::rename(&tmp, &path)
                .map(|()| token)
                .map_err(|e| e.to_string()),
        },
    }
}

fn token() -> Result<String, String> {
    token_in(&guard_dir())
}

/// The `observatory` script in `dir`, for `exe`; load/shim.rs puts `cargo`,
/// `npm` and the like beside it. scripts/sandbox.sh looks for `observatory heavy` in the
/// text: an older one would open the app when asked for it.
fn install_script(dir: &Path, exe: &Path) -> Result<(), String> {
    let text = format!(
        "#!/bin/sh\n# Observatory's command for its threads: observatory team, spawn, machines, projects, and observatory heavy.\nexec {} \"$@\"\n",
        crate::scope_guard::quote(&exe.to_string_lossy())
    );
    put_script(&dir.join("observatory"), &text)
}

/// Write an executable script, only when it changed (the app moved, or a new
/// build).
pub(crate) fn put_script(path: &Path, text: &str) -> Result<(), String> {
    if std::fs::read_to_string(path).ok().as_deref() == Some(text) {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Equal, in time that doesn't depend on where they differ.
fn same_token(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}
