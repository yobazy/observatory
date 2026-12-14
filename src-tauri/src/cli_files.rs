//! Changing files a CLI also writes (Claude's settings and `.claude.json`,
//! nebula's settings, Codex's config) without losing its writes or a
//! concurrent one of Observatory's own: an advisory lock among
//! Observatory's writers, a uniquely named temporary file, and a re-read
//! just before the rename, starting again when the CLI wrote meanwhile.

use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub(crate) fn stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let m = std::fs::metadata(path).ok()?;
    Some((m.modified().ok()?, m.len()))
}

/// Where Observatory's writers of `path` take turns: a lock file of their
/// own, so the app, a serve and the launchers of threads starting at once
/// never interleave. Claude and nebula don't take it; the re-read before
/// the rename covers them.
fn lock_for(path: &Path) -> Option<PathBuf> {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut h);
    let dir = crate::app_dirs::config_dir().ok()?.join("locks");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join(format!("{:016x}.lock", h.finish())))
}

/// A temporary file beside `path`, named for this process and moment, so
/// two writers never share one.
pub(crate) fn unique_tmp(path: &Path) -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    path.with_file_name(format!(
        ".{name}.observatory-{}-{nanos}-{}.tmp",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ))
}

/// Write `text` to a private new file beside `path`, with `path`'s mode.
fn write_tmp(path: &Path, text: &str) -> Result<PathBuf, String> {
    let tmp = unique_tmp(path);
    // Private from the start: the copy holds everything the CLI's config
    // does, and mustn't be readable by others even for a moment.
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.mode(0o600);
    }
    let written = open
        .open(&tmp)
        .and_then(|mut f| std::io::Write::write_all(&mut f, text.as_bytes()));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    #[cfg(unix)]
    if let Ok(m) = std::fs::metadata(path) {
        let _ = std::fs::set_permissions(&tmp, m.permissions());
    }
    Ok(tmp)
}

/// Change a file a CLI also writes (Claude's settings and `.claude.json`,
/// nebula's settings, Codex's config). Taking Observatory's lock for it,
/// read it (None when it isn't there), let `change` say what it should be
/// (None: leave it), and rename the new text over it only if the file is
/// still as read; when the CLI wrote meanwhile, start again from its
/// version, a few times. True when the file was changed.
pub(crate) fn update_file(
    path: &Path,
    mut change: impl FnMut(Option<&str>) -> Result<Option<String>, String>,
) -> Result<bool, String> {
    let mut attempt = || -> Result<bool, String> {
        for _ in 0..5 {
            let seen = stamp(path);
            let now = match std::fs::read_to_string(path) {
                Ok(t) => Some(t),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => return Err(format!("{}: {e}", path.display())),
            };
            let Some(next) = change(now.as_deref())? else {
                return Ok(false);
            };
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            }
            let tmp = write_tmp(path, &next)?;
            // Right before the rename: a write of the CLI's since the read
            // would be lost, so read it again instead.
            if stamp(path) != seen || std::fs::read_to_string(path).ok() != now {
                let _ = std::fs::remove_file(&tmp);
                continue;
            }
            return std::fs::rename(&tmp, path).map(|_| true).map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                e.to_string()
            });
        }
        Err(format!(
            "{} kept changing while it was written",
            path.display()
        ))
    };
    match lock_for(path) {
        Some(lock) => crate::health::lease::exclusive(&lock, attempt),
        None => attempt(),
    }
}

/// A JSON object's text, as the CLIs read it: None for no file; an error
/// when it isn't an object, so it's never written over from a blank view.
pub(crate) fn json_object(
    path: &Path,
    text: Option<&str>,
) -> Result<Option<Map<String, Value>>, String> {
    match text.map(serde_json::from_str::<Value>) {
        None => Ok(None),
        Some(Ok(Value::Object(m))) => Ok(Some(m)),
        Some(_) => Err(format!(
            "{} isn't a JSON object, so it was left alone",
            path.display()
        )),
    }
}

/// A map as the file's text.
pub(crate) fn json_text(m: Map<String, Value>) -> Result<String, String> {
    serde_json::to_string_pretty(&Value::Object(m))
        .map(|t| t + "\n")
        .map_err(|e| e.to_string())
}
