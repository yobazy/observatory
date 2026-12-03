//! Where the app keeps its own files (desktop.json, the usage log, moments).
//! A debug build (`npm run tauri dev`, the sandbox) keeps them in a `dev`
//! folder inside the installed app's, so trying a change never rewrites the
//! prefs, log or moments of the copy you actually use.
//!
//! The folders are the ones Tauri's path resolver gives (the platform's
//! config, data and cache folders, then the bundle identifier), worked out
//! here so `observatory serve` (serve/), which has no Tauri app, finds the
//! same ones.

use std::path::PathBuf;

/// tauri.conf.json's `identifier`; a test keeps the two the same.
const IDENTIFIER: &str = "dev.bazil.observatory";

/// `dir`, or its `dev` folder for a debug build.
fn scoped(dir: PathBuf, dev: bool) -> PathBuf {
    if dev {
        dir.join("dev")
    } else {
        dir
    }
}

fn under(base: Option<PathBuf>, what: &str) -> Result<PathBuf, String> {
    base.map(|d| scoped(d.join(IDENTIFIER), cfg!(debug_assertions)))
        .ok_or_else(|| format!("No {what} folder for this user"))
}

pub fn config_dir() -> Result<PathBuf, String> {
    under(dirs::config_dir(), "config")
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
}
