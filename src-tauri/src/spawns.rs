//! The spawn log's last lines (S33): `spawns.log` in the guard's folder,
//! one line per `nebula spawn` the scope guard (S32) let through. The app
//! pairs each new thread with the line that started it (lineage.ts).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Enough of the file's end for the lines asked for: a line is at most a
/// few hundred bytes (the task text is cut at 200 characters).
const TAIL_BYTES: u64 = 64 * 1024;

/// Where the guard writes it: `~/.config/observatory/`, its `dev` folder
/// for a debug build.
fn log_path() -> PathBuf {
    crate::scope_guard::guard_dir().join(crate::scope_guard::SPAWNS)
}

/// The last `n` lines of `path`, oldest first; none when it's missing.
fn tail(path: &Path, n: usize) -> std::io::Result<Vec<String>> {
    let mut f = match File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let len = f.metadata()?.len();
    let start = len.saturating_sub(TAIL_BYTES);
    f.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    let mut lines: Vec<&str> = text.lines().collect();
    // Started mid-file: the first line is likely cut.
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    let lines: Vec<String> = lines
        .into_iter()
        .filter(|l| !l.trim().is_empty())
        .map(str::to_string)
        .collect();
    let skip = lines.len().saturating_sub(n);
    Ok(lines.into_iter().skip(skip).collect())
}

#[tauri::command]
pub async fn spawn_log_tail(lines: usize) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        tail(&log_path(), lines).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-spawns-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("spawns.log")
    }

    #[test]
    fn a_missing_log_has_no_lines() {
        assert!(tail(&temp("missing").with_file_name("nope.log"), 10)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn gives_the_last_lines_oldest_first() {
        let path = temp("last");
        let mut f = File::create(&path).unwrap();
        for i in 0..5 {
            writeln!(f, "2026-11-28T12:00:0{i}Z a{i} p1 w1 task {i}").unwrap();
        }
        writeln!(f).unwrap();
        let got = tail(&path, 2).unwrap();
        assert_eq!(
            got,
            vec![
                "2026-11-28T12:00:03Z a3 p1 w1 task 3",
                "2026-11-28T12:00:04Z a4 p1 w1 task 4"
            ]
        );
    }

    #[test]
    fn a_long_log_drops_the_cut_first_line() {
        let path = temp("long");
        let mut f = File::create(&path).unwrap();
        let line = format!("2026-11-28T12:00:00Z a1 p1 w1 {}", "x".repeat(200));
        let count = (TAIL_BYTES as usize / line.len()) + 10;
        for _ in 0..count {
            writeln!(f, "{line}").unwrap();
        }
        let got = tail(&path, usize::MAX).unwrap();
        assert!(!got.is_empty());
        assert!(got.iter().all(|l| *l == line));
    }
}
