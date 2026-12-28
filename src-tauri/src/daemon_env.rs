//! What a daemon this app starts is given of the app's own environment. Every
//! thread inherits the daemon's, for as long as it runs, so what only
//! describes this app has to stop here: a build run by `tauri dev` carries
//! its control socket, npm's and cargo's variables and the checkout it was
//! built from, and a thread with those drives the real app from `scripts/drive`
//! and builds into that checkout.
//!
//! What a thread's own shell profile sets comes back: the daemon starts
//! through a login shell. nebula and the hooks give each thread `NEBULA_*`
//! and `OBSERVATORY_AGENT_TOKEN` themselves.

use std::ffi::{OsStr, OsString};
use std::path::Path;

const PREFIXES: [&str; 4] = ["TAURI_", "npm_", "CARGO_PKG_", "CARGO_TERM_PROGRESS_"];

const NAMES: [&str; 12] = [
    "OBSERVATORY_CONTROL",
    "OBSERVATORY_DEV_PORT",
    "CARGO",
    "CARGO_MANIFEST_DIR",
    "CARGO_MANIFEST_PATH",
    "CARGO_TARGET_DIR",
    "OUT_DIR",
    "RUST_RECURSION_COUNT",
    // Set by rustup's cargo, and it would win over a project's own toolchain.
    "RUSTUP_TOOLCHAIN",
    "RUSTUP_TOOLCHAIN_SOURCE",
    "INIT_CWD",
    "NODE",
];

/// The user's own folder for npm's downloads. On Linux it can come from
/// systemd's environment.d, which no shell profile sets again.
const KEPT: &str = "npm_config_cache";

/// Whether `var` is about how this app was built and run.
fn is_the_apps(var: &str) -> bool {
    var != KEPT && PREFIXES.iter().any(|p| var.starts_with(p)) || NAMES.contains(&var)
}

/// A folder `npm run` put on PATH: the checkout's commands, not the user's.
fn is_npms(dir: &Path) -> bool {
    dir.ends_with("node_modules/.bin") || dir.ends_with("@npmcli/run-script/lib/node-gyp-bin")
}

fn path_without_npms(path: &OsStr) -> OsString {
    let kept = std::env::split_paths(path).filter(|d| !is_npms(d));
    std::env::join_paths(kept).unwrap_or_else(|_| path.to_os_string())
}

/// `vars` without what's only this app's.
pub fn for_daemon(
    vars: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    vars.into_iter()
        .filter(|(name, _)| !is_the_apps(&name.to_string_lossy()))
        .map(|(name, value)| {
            let value = if name == "PATH" {
                path_without_npms(&value)
            } else {
                value
            };
            (name, value)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kept(vars: &[(&str, &str)]) -> Vec<(String, String)> {
        for_daemon(vars.iter().map(|(k, v)| (k.into(), v.into())))
            .into_iter()
            .map(|(k, v)| (k.into_string().unwrap(), v.into_string().unwrap()))
            .collect()
    }

    #[test]
    fn what_tauri_dev_sets_stays_with_the_app() {
        for name in [
            "OBSERVATORY_CONTROL",
            "OBSERVATORY_DEV_PORT",
            "TAURI_CONFIG",
            "TAURI_ENV_TARGET_TRIPLE",
            "CARGO_TARGET_DIR",
            "CARGO_MANIFEST_DIR",
            "CARGO_PKG_NAME",
            "RUSTUP_TOOLCHAIN",
            "npm_config_local_prefix",
        ] {
            assert_eq!(kept(&[(name, "x")]), [], "{name}");
        }
    }

    #[test]
    fn what_threads_need_goes_through() {
        for name in [
            "HOME",
            "SHELL",
            "SSH_AUTH_SOCK",
            "NEBULA_RUNTIME_DIR",
            "NEBULA_DATA_DIR",
            "NEBULA_AGENT_CMD",
            "NEBULA_PIN",
            "OBSERVATORY_AGENT_TOKEN",
            "OBSERVATORY_RUN_FREE_ROOT",
            "OBSERVATORY_TEAM_DIR",
            "OBSERVATORY_SERVE_PORT",
            "CLAUDE_CONFIG_DIR",
            "CODEX_HOME",
            "CARGO_HOME",
            "RUSTUP_HOME",
            "CARGO_BUILD_BUILD_DIR",
            "CARGO_REGISTRY_TOKEN",
            "npm_config_cache",
        ] {
            assert_eq!(kept(&[(name, "x")]), [(name.into(), "x".into())], "{name}");
        }
    }

    #[test]
    fn the_checkouts_commands_leave_the_path() {
        let npm = "/n/npm/node_modules/@npmcli/run-script/lib/node-gyp-bin";
        let path = format!("/live-src/node_modules/.bin:/node_modules/.bin:{npm}:/u/bin:/bin");
        assert_eq!(
            kept(&[("PATH", &path)]),
            [("PATH".into(), "/u/bin:/bin".into())]
        );
    }
}
