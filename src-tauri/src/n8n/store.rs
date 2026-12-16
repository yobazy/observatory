//! The n8n instances, and their keys apart from them. The list
//! (`n8n.json` in the app's config folder: id, address, when added, its
//! health and when it was checked) holds no key, so pages render without
//! reading a secret. Each key is kept as machine_pair.rs keeps a machine's
//! token: in the macOS Keychain under its own service, elsewhere in a file
//! only this user reads. Only the instance id ever reaches the webview.

use super::health::Health;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const LIST: &str = "n8n.json";

/// One instance, as the list keeps it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub base_url: String,
    pub added_at: i64,
    #[serde(default)]
    pub health: Health,
    #[serde(default)]
    pub checked_at: Option<i64>,
}

/// An instance's id: its address made plain, so connecting the same
/// address again replaces it.
pub fn id_for(base: &str) -> String {
    base.split_once("://")
        .map(|(_, h)| h)
        .unwrap_or(base)
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

pub fn dir() -> PathBuf {
    crate::app_dirs::config_dir().unwrap_or_else(|_| std::env::temp_dir())
}

pub fn entries(dir: &Path) -> Vec<Entry> {
    std::fs::read_to_string(dir.join(LIST))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn write_entries(dir: &Path, list: &[Entry]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = dir.join(LIST);
    let tmp = file.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

/// Change the list on disk.
pub fn change(dir: &Path, f: impl FnOnce(&mut Vec<Entry>)) -> Result<Vec<Entry>, String> {
    let mut list = entries(dir);
    f(&mut list);
    write_entries(dir, &list)?;
    Ok(list)
}

/// Keep an instance and its key, replacing one at the same address.
pub fn keep(dir: &Path, entry: Entry, key: &str) -> Result<(), String> {
    keys::save(dir, &entry.id, key)?;
    change(dir, |list| {
        list.retain(|e| e.id != entry.id);
        list.push(entry);
    })
    .map(|_| ())
}

pub fn key(dir: &Path, id: &str) -> Option<String> {
    keys::load(dir, id)
}

/// Forget an instance and its key.
pub fn forget(dir: &Path, id: &str) -> Result<(), String> {
    keys::forget(dir, id);
    change(dir, |list| list.retain(|e| e.id != id)).map(|_| ())
}

#[cfg(target_os = "macos")]
mod keys {
    use std::io::Write;
    use std::path::Path;
    use std::process::{Command, Stdio};
    const SERVICE: &str = "observatory-n8n";

    pub fn save(_dir: &Path, account: &str, key: &str) -> Result<(), String> {
        // `security -i` reads the command from stdin, so the key isn't in
        // the process list. The key and account are plain (client.rs
        // plain_key, store.rs id_for), so they can't break out of the line.
        let mut child = Command::new("/usr/bin/security")
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Couldn't run security: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let line = format!("add-generic-password -U -s {SERVICE} -a {account} -w {key}\n");
            stdin
                .write_all(line.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if out.status.success() && out.stderr.is_empty() {
            Ok(())
        } else {
            Err(format!(
                "Couldn't keep the key in the Keychain: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ))
        }
    }

    pub fn load(_dir: &Path, account: &str) -> Option<String> {
        let out = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", SERVICE, "-a", account, "-w"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        let k = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && !k.is_empty()).then_some(k)
    }

    pub fn forget(_dir: &Path, account: &str) {
        let _ = Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", SERVICE, "-a", account])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

/// Elsewhere (Linux, the always-on PC): one file only this user reads,
/// beside the list.
#[cfg(not(target_os = "macos"))]
mod keys {
    use crate::machine_pair::{forget_in, load_in, save_in};
    use std::path::{Path, PathBuf};

    pub fn file(dir: &Path) -> PathBuf {
        dir.join("n8n-keys.json")
    }

    pub fn save(dir: &Path, account: &str, key: &str) -> Result<(), String> {
        save_in(&file(dir), account, key)
    }

    pub fn load(dir: &Path, account: &str) -> Option<String> {
        load_in(&file(dir), account)
    }

    pub fn forget(dir: &Path, account: &str) {
        let _ = forget_in(&file(dir), account);
    }
}

#[cfg(all(test, not(target_os = "macos")))]
pub fn key_file(dir: &Path) -> PathBuf {
    keys::file(dir)
}
