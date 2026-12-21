//! The skill that tells Claude Code's and Codex's threads how to work with
//! each other (skill.md), in each one's skill folder, for this build's
//! command. A file there that Observatory didn't write is left alone.

use std::path::{Path, PathBuf};

const NAME: &str = "observatory-team";
const MARK: &str = "<!-- Written by Observatory";

/// The config folders of the CLIs that are set up here.
fn homes() -> Vec<PathBuf> {
    let home = crate::scope_guard::home();
    [("CLAUDE_CONFIG_DIR", ".claude"), ("CODEX_HOME", ".codex")]
        .iter()
        .map(|(var, dir)| {
            std::env::var_os(var)
                .filter(|d| !d.is_empty())
                .map_or_else(|| home.join(dir), PathBuf::from)
        })
        .filter(|d| d.is_dir())
        .collect()
}

/// Put `text` (or nothing, to take it away) in `home`'s skill folder. A dev
/// build leaves the installed app's where it is, and keeps its own current.
pub fn put(home: &Path, text: Option<&str>, dev: bool) -> std::io::Result<()> {
    let dir = home.join("skills").join(NAME);
    let path = dir.join("SKILL.md");
    let now = std::fs::read_to_string(&path).ok();
    let ours = |t: &str| t.contains(MARK) && (!dev || t.contains("/dev/bin/observatory"));
    if now.as_deref().is_some_and(|t| !ours(t)) || now.as_deref() == text {
        return Ok(());
    }
    match text {
        Some(text) => {
            std::fs::create_dir_all(&dir)?;
            let tmp = dir.join("SKILL.md.tmp");
            std::fs::write(&tmp, text)?;
            std::fs::rename(&tmp, &path)
        }
        None => {
            std::fs::remove_file(&path)?;
            // Only when nothing else was put beside it.
            let _ = std::fs::remove_dir(&dir);
            Ok(())
        }
    }
}

pub fn text(cmd: &str) -> String {
    include_str!("skill.md").replace("{cmd}", cmd)
}

/// The skill in place, or gone when threads working together is off.
pub fn sync(on: bool) {
    let text = on.then(|| text(&super::command()));
    for home in homes() {
        if let Err(e) = put(&home, text.as_deref(), crate::app_dirs::DEV) {
            eprintln!("team: couldn't write the skill in {}: {e}", home.display());
        }
    }
}
