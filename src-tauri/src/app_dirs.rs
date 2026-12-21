//! Where the app keeps its own files (desktop.json, the usage log, moments).
//! A dev build keeps them in a `dev` folder inside the installed app's, so
//! trying a change never rewrites the prefs, log or moments of the copy you
//! actually use. Dev builds are debug ones (`npm run tauri dev`, the sandbox)
//! and Observatory Dev, built from main by scripts/dev-app.sh.
//!
//! The folders are the ones Tauri's path resolver gives (the platform's
//! config, data and cache folders, then the bundle identifier), worked out
//! here so `observatory serve` (serve/), which has no Tauri app, finds the
//! same ones.

use std::path::PathBuf;

/// tauri.conf.json's `identifier`; a test keeps the two the same.
const IDENTIFIER: &str = "dev.bazil.observatory";

/// A dev build: its files, hooks and guard folder stay apart from the
/// installed app's. Of them only Observatory Dev runs the phone's server
/// (phone_serve's module comment says which app takes it).
pub const DEV: bool = cfg!(any(debug_assertions, feature = "dev-channel"));

/// `dir`, or its `dev` folder for a debug build.
fn scoped(dir: PathBuf, dev: bool) -> PathBuf {
    if dev {
        dir.join("dev")
    } else {
        dir
    }
}

fn under(base: Option<PathBuf>, what: &str) -> Result<PathBuf, String> {
    base.map(|d| scoped(d.join(IDENTIFIER), DEV))
        .ok_or_else(|| format!("No {what} folder for this user"))
}

pub fn config_dir() -> Result<PathBuf, String> {
    under(dirs::config_dir(), "config")
}

/// The installed app's config folder, for a dev build too: for what every
/// copy of the app on this machine must agree on (lead_record.rs).
pub fn installed_config_dir() -> Result<PathBuf, String> {
    dirs::config_dir()
        .map(|d| d.join(IDENTIFIER))
        .ok_or_else(|| "No config folder for this user".into())
}

pub fn data_dir() -> Result<PathBuf, String> {
    under(dirs::data_dir(), "data")
}

pub fn cache_dir() -> Result<PathBuf, String> {
    under(dirs::cache_dir(), "cache")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_debug_build_keeps_its_files_apart() {
        let dir = PathBuf::from("/Library/Application Support/dev.bazil.observatory");
        assert_eq!(scoped(dir.clone(), false), dir);
        assert_eq!(scoped(dir.clone(), true), dir.join("dev"));
    }

    #[test]
    fn the_folders_are_named_after_the_apps_identifier() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }

    #[test]
    fn observatory_dev_is_an_app_of_its_own() {
        let dev: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.dev.conf.json")).unwrap();
        let id = dev["identifier"].as_str().unwrap();
        assert!(id.starts_with(IDENTIFIER) && id != IDENTIFIER);
        assert_eq!(dev["productName"], "Observatory Dev");
        assert_eq!(dev["bundle"]["createUpdaterArtifacts"], false);
    }
}
