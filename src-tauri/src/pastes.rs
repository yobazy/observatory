//! Long pastes (pastes.ts): text pasted into the Read view's reply box past a
//! couple of thousand characters is saved as a file here, and the reply
//! carries `@<path>` instead, which Claude Code reads in. Each thread's go in
//! a folder of their own under `pastes/` in the app's data directory; ones
//! older than a month are let go as new ones are saved. Reading back is only
//! from that folder, for the box's preview and to check one is still there.
//! The phone's reply box saves through `observatory serve`, the same way.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// The most one paste may be: past this it's not text for a prompt.
const MAX_BYTES: usize = 16 << 20;
/// How long a paste is kept: past a queued reply's life.
const KEEP: Duration = Duration::from_secs(30 * 24 * 3600);

fn root() -> Result<PathBuf, String> {
    crate::app_dirs::data_dir().map(|d| d.join("pastes"))
}

/// A folder name from the thread's id: only characters safe in a path, so
/// the webview can't point the write anywhere else.
fn folder_name(thread: &str) -> Option<String> {
    let name: String = thread
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(80)
        .collect();
    (!name.is_empty()).then_some(name)
}

fn save_in(root: &Path, thread: &str, text: &str, now: SystemTime) -> Result<PathBuf, String> {
    if text.len() > MAX_BYTES {
        return Err("It's over 16 MB, too big to paste".into());
    }
    let folder = folder_name(thread).ok_or("No thread to save it for")?;
    // Before making its folder: the sweep lets go of folders left empty,
    // though never this one.
    sweep(root, now, &folder);
    let dir = root.join(folder);
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
    let stamp = now
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    // Two pastes in the same millisecond get a number after the stamp.
    for n in 0..100u32 {
        let name = if n == 0 {
            format!("paste-{stamp}.txt")
        } else {
            format!("paste-{stamp}-{n}.txt")
        };
        let path = dir.join(name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut f) => {
                f.write_all(text.as_bytes())
                    .map_err(|e| format!("Couldn't save the paste: {e}"))?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            // Another save's sweep (the phone's, through serve) let go of the
            // folder while it was still empty: make it again and go on.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir_all(&dir).map_err(|e| format!("Couldn't save the paste: {e}"))?;
            }
            Err(e) => return Err(format!("Couldn't save the paste: {e}")),
        }
    }
    Err("Couldn't save the paste: too many at once".into())
}

/// Pastes past their time, and the thread folders they leave empty.
fn sweep(root: &Path, now: SystemTime, saving: &str) {
    let Ok(threads) = fs::read_dir(root) else {
        return;
    };
    for thread in threads.flatten() {
        let dir = thread.path();
        let Ok(files) = fs::read_dir(&dir) else {
            continue;
        };
        for f in files.flatten() {
            let old = f
                .metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > KEEP));
            if old {
                let _ = fs::remove_file(f.path());
            }
        }
        // Only if it's left empty; never the folder being saved to.
        if thread.file_name() != saving {
            let _ = fs::remove_dir(&dir);
        }
    }
}

/// Up to `max` bytes of the paste at `path` (cut back to whole characters),
/// or None when it isn't there. Only a file inside `root`.
fn read_in(root: &Path, path: &str, max: usize) -> Result<Option<String>, String> {
    let path = Path::new(path);
    let Ok(real) = path.canonicalize() else {
        return Ok(None);
    };
    let inside = root.canonicalize().is_ok_and(|r| real.starts_with(r));
    if !inside || !real.is_file() {
        return Err("That isn't a saved paste".into());
    }
    let mut buf = Vec::new();
    fs::File::open(&real)
        .and_then(|f| f.take(max as u64).read_to_end(&mut buf))
        .map_err(|e| format!("Couldn't read the paste: {e}"))?;
    Ok(Some(match String::from_utf8(buf) {
        Ok(s) => s,
        Err(e) => {
            let ok = e.utf8_error().valid_up_to();
            let mut bytes = e.into_bytes();
            bytes.truncate(ok);
            String::from_utf8(bytes).unwrap_or_default()
        }
    }))
}

/// Save `text`, pasted into `thread`'s reply box, and give its path.
#[tauri::command]
pub fn paste_save(thread: String, text: String) -> Result<String, String> {
    save_in(&root()?, &thread, &text, SystemTime::now()).map(|p| p.to_string_lossy().into_owned())
}

/// The start of a saved paste (up to `max` bytes), or null once it's gone.
#[tauri::command]
pub fn paste_read(path: String, max: usize) -> Result<Option<String>, String> {
    read_in(&root()?, &path, max)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("observatory-pastes-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_paste_is_saved_in_its_threads_folder_and_read_back() {
        let root = temp("save");
        let now = SystemTime::now();
        let a = save_in(&root, "agent-1", "one\ntwo", now).unwrap();
        let b = save_in(&root, "agent-1", "three", now).unwrap();
        assert_ne!(
            a, b,
            "two in the same millisecond don't overwrite each other"
        );
        assert_eq!(a.parent().unwrap(), root.join("agent-1"));
        assert_eq!(
            read_in(&root, a.to_str().unwrap(), 1 << 20)
                .unwrap()
                .as_deref(),
            Some("one\ntwo")
        );
        assert_eq!(
            read_in(&root, a.to_str().unwrap(), 3).unwrap().as_deref(),
            Some("one")
        );
        fs::remove_file(&b).unwrap();
        assert_eq!(read_in(&root, b.to_str().unwrap(), 10).unwrap(), None);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_thread_id_cant_point_the_write_elsewhere() {
        let root = temp("escape");
        let p = save_in(&root, "../../etc", "x", SystemTime::now()).unwrap();
        assert_eq!(p.parent().unwrap(), root.join("etc"));
        assert!(save_in(&root, "../..", "x", SystemTime::now()).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn only_a_saved_paste_reads_back() {
        let root = temp("outside");
        save_in(&root, "t", "x", SystemTime::now()).unwrap();
        let outside =
            std::env::temp_dir().join(format!("observatory-not-a-paste-{}", std::process::id()));
        fs::write(&outside, "secret").unwrap();
        assert!(read_in(&root, outside.to_str().unwrap(), 100).is_err());
        let sneaky = root
            .join("t")
            .join("..")
            .join("..")
            .join(outside.file_name().unwrap());
        assert!(read_in(&root, sneaky.to_str().unwrap(), 100).is_err());
        let _ = fs::remove_file(&outside);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_cut_lands_on_a_whole_character() {
        let root = temp("utf8");
        let p = save_in(&root, "t", "héllo", SystemTime::now()).unwrap();
        assert_eq!(
            read_in(&root, p.to_str().unwrap(), 2).unwrap().as_deref(),
            Some("h")
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_month_old_paste_goes_when_another_is_saved() {
        let root = temp("sweep");
        let old = save_in(
            &root,
            "t",
            "old",
            SystemTime::now() - KEEP - Duration::from_secs(60),
        )
        .unwrap();
        let f = fs::File::options().write(true).open(&old).unwrap();
        f.set_modified(SystemTime::now() - KEEP - Duration::from_secs(60))
            .unwrap();
        let new = save_in(&root, "u", "new", SystemTime::now()).unwrap();
        assert!(!old.exists());
        assert!(!root.join("t").exists(), "its emptied folder goes too");
        assert!(new.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_sweep_leaves_the_folder_being_saved_to_even_while_its_empty() {
        let root = temp("keep");
        fs::create_dir_all(root.join("t")).unwrap();
        fs::create_dir_all(root.join("u")).unwrap();
        sweep(&root, SystemTime::now(), "t");
        assert!(root.join("t").is_dir());
        assert!(!root.join("u").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_huge_paste_is_refused() {
        let root = temp("huge");
        assert!(save_in(&root, "t", &"x".repeat(MAX_BYTES + 1), SystemTime::now()).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
