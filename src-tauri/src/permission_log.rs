//! Reviewer approves' decisions (permission_judge.rs), one JSON line each in
//! `permission-log.jsonl` beside the app's `permissions.json`, for the
//! project card to list.

use crate::permission_judge::Entry;
use crate::permissions::real;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const LOG_FILE: &str = "permission-log.jsonl";
/// Past this the log starts over, keeping the previous one as `.1`.
const LOG_MAX: u64 = 2 * 1024 * 1024;

pub fn log_path(config_dir: &Path) -> PathBuf {
    config_dir.join(LOG_FILE)
}

/// Add one line to the log, starting it over past [`LOG_MAX`].
pub fn append(path: &Path, e: &Entry) -> Result<(), String> {
    if std::fs::metadata(path).is_ok_and(|m| m.len() > LOG_MAX) {
        let _ = std::fs::rename(path, path.with_extension("jsonl.1"));
    }
    let line = serde_json::to_string(e).map_err(|e| e.to_string())?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

/// The newest `limit` decisions for the project whose main checkout is
/// `root`, newest first. Unreadable lines are skipped.
pub fn read_log(path: &Path, root: &str, limit: usize) -> Vec<Entry> {
    let root = real(Path::new(root)).display().to_string();
    let text = std::fs::read_to_string(path).unwrap_or_default();
    text.lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<Entry>(l).ok())
        .filter(|e| e.project == root)
        .take(limit)
        .collect()
}

#[tauri::command]
pub fn permission_log(
    app: AppHandle,
    root: String,
    limit: Option<usize>,
) -> Result<Vec<Entry>, String> {
    let path = log_path(&crate::app_dirs::config_dir(&app)?);
    Ok(read_log(&path, &root, limit.unwrap_or(50)))
}
