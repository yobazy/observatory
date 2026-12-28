//! What the assistant did for you (S176), newest last: `assistant-acts.jsonl`
//! beside the serve's other files, which only this user reads.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MOST: usize = 500;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum End {
    Done,
    Undone,
    Refused,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Act {
    pub at: i64,
    /// Your message, that it was answering.
    pub said: String,
    /// "tell", "answer".
    pub did: String,
    /// The thread, by id and name.
    pub to: String,
    pub name: String,
    /// What was to be typed.
    pub text: String,
    pub end: End,
    /// Why, when it didn't.
    pub why: Option<String>,
}

fn path() -> Result<PathBuf, String> {
    Ok(crate::app_dirs::config_dir()?.join("assistant-acts.jsonl"))
}

pub fn write_in(path: &Path, act: &Act) -> std::io::Result<()> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let was = std::fs::read_to_string(path).unwrap_or_default();
    let mut lines: Vec<&str> = was.lines().filter(|l| !l.is_empty()).collect();
    let new = serde_json::to_string(act)?;
    lines.push(&new);
    let from = lines.len().saturating_sub(MOST);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)?;
    writeln!(f, "{}", lines[from..].join("\n"))?;
    std::fs::rename(tmp, path)
}

pub fn write(act: &Act) {
    let wrote = path().and_then(|p| write_in(&p, act).map_err(|e| e.to_string()));
    if let Err(e) = wrote {
        eprintln!("assistant: what it did couldn't be noted: {e}");
    }
}
