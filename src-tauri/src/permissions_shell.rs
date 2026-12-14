//! Reading a shell command for Run free (permissions.rs): the programs it
//! never runs, where they run rather than where they're only named, and
//! `git config` changing your own config.

use super::Call;
use crate::scope_guard::{segments, subcommand};

/// Programs Run free refuses outright, and why: acting as another user,
/// your keychain, and stopping the machine every thread runs on.
const REFUSED: &[(&str, &str)] = &[
    ("sudo", "it runs commands as root"),
    ("su", "it runs commands as another user"),
    ("doas", "it runs commands as root"),
    ("security", "it reads and changes your keychain"),
    ("shutdown", "it stops the machine"),
    ("reboot", "it restarts the machine"),
    ("halt", "it stops the machine"),
    ("poweroff", "it stops the machine"),
];
/// `systemctl`'s and `launchctl`'s ways of stopping or restarting it.
const STOPS: &[&str] = &["reboot", "poweroff", "halt", "kexec", "soft-reboot"];
/// Programs that run the command after them: `env sudo x` is `sudo x`.
const WRAPPERS: &[&str] = &[
    "env",
    "nohup",
    "time",
    "exec",
    "command",
    "nice",
    "xargs",
    "timeout",
    "caffeinate",
    "stdbuf",
];
/// The refusal for a program in `command` that Run free never runs, found
/// where it runs: a simple command's first word (after `VAR=x` and wrappers
/// like `env` or `xargs`), and inside `sh -c '…'` and `eval`. A word that
/// only mentions one (`grep -r security src`) is fine.
pub(super) fn refused_program(command: &str, depth: u8) -> Option<Call> {
    for seg in segments(command) {
        let mut i = 0;
        while i < seg.len() {
            let w = &seg[i];
            let name = w.rsplit('/').next().unwrap_or(w);
            // Assignments, and a wrapper's own flags and values (`nice -n 5`,
            // `timeout 10s`), until the command they run.
            if w.contains('=') || (i > 0 && is_wrapper_arg(&seg[..i], w)) {
                i += 1;
                continue;
            }
            if WRAPPERS.contains(&name) {
                i += 1;
                continue;
            }
            if let Some((_, why)) = REFUSED.iter().find(|(p, _)| *p == name) {
                return Some(Call::Deny(format!("Run free never runs `{name}`: {why}.")));
            }
            let rest = &seg[i + 1..];
            if (name == "systemctl" || name == "launchctl")
                && subcommand(rest).is_some_and(|s| STOPS.contains(&s))
            {
                return Some(Call::Deny(format!(
                    "Run free never runs `{name} {}`: it stops or restarts the machine.",
                    subcommand(rest).unwrap_or_default()
                )));
            }
            if depth < 3 {
                let inner = match name {
                    "sh" | "bash" | "zsh" | "dash" | "fish" => rest
                        .iter()
                        .position(|a| a.starts_with('-') && !a.starts_with("--") && a.contains('c'))
                        .and_then(|at| rest.get(at + 1))
                        .cloned(),
                    "eval" => Some(rest.join(" ")),
                    _ => None,
                };
                if let Some(no) = inner.and_then(|c| refused_program(&c, depth + 1)) {
                    return Some(no);
                }
            }
            break;
        }
    }
    None
}

/// Whether `w` is still a wrapper's own argument: the word before it a
/// wrapper or a flag, and `w` a flag or a number (`-n 5`, `10s`).
fn is_wrapper_arg(before: &[String], w: &str) -> bool {
    let wrapped = before.iter().any(|b| {
        let n = b.rsplit('/').next().unwrap_or(b);
        WRAPPERS.contains(&n)
    });
    let numberish = w.chars().next().is_some_and(|c| c.is_ascii_digit());
    wrapped && (w.starts_with('-') || numberish)
}

/// Whether one simple command is `git config …` setting something in your
/// own or the system's config, not a read like `--get` or `--list`.
pub(super) fn git_config_writes(seg: &[String]) -> bool {
    let Some(at) = seg.iter().position(|w| !w.contains('=')) else {
        return false;
    };
    let rest = &seg[at + 1..];
    let has = |fs: &[&str]| rest.iter().any(|w| fs.contains(&w.as_str()));
    seg[at].rsplit('/').next() == Some("git")
        && subcommand(rest) == Some("config")
        && has(&["--global", "--system"])
        && !has(&[
            "--get",
            "--get-all",
            "--get-regexp",
            "--get-urlmatch",
            "--list",
            "-l",
            "--show-origin",
            "--show-scope",
        ])
}
