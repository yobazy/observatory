//! Clone from URL (S88), shared by the app's Add a project dialog and the
//! phone's Clone (serve/clone.rs, S68): `git clone --progress` into a folder
//! you named, its progress read as it goes, stoppable, and a failed or
//! stopped clone's half-made folder taken away. Never prompts (no terminal
//! to answer it): a refusal, such as a private repo without credentials,
//! comes back as git's own message.

use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

/// What to hand `git clone`: a GitHub `owner/repo` becomes its https URL;
/// anything else (a URL, `git@host:path`, a local path) goes as it is.
pub fn clone_source(input: &str) -> String {
    let s = input.trim();
    let shorthand = s.split('/').count() == 2
        && !s.contains(':')
        && !s.starts_with(['.', '/', '~'])
        && s.split('/').all(|p| {
            !p.is_empty()
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        });
    if shorthand {
        format!("https://github.com/{}.git", s.trim_end_matches(".git"))
    } else {
        s.to_string()
    }
}

/// The folder a clone of `source` goes into: the repo's name, as `git clone`
/// would pick it (the last part of the path, without `.git`).
pub fn repo_folder(source: &str) -> Option<String> {
    let s = source.trim().trim_end_matches('/');
    let last = s.rsplit(['/', ':']).next()?;
    let name = last.strip_suffix(".git").unwrap_or(last);
    (!name.is_empty() && name != "." && name != "..").then(|| name.to_string())
}

/// Why `name` can't be a new folder in a parent, or None when it can: a
/// name, not a path.
pub fn name_problem(name: &str) -> Option<String> {
    let n = name.trim();
    if n.is_empty() {
        Some("Give it a name.".into())
    } else if n.contains(['/', '\\']) {
        Some("A name, not a path: no slashes.".into())
    } else if n == "." || n == ".." {
        Some(format!("{n} isn't a folder name."))
    } else {
        None
    }
}

/// A folder that's there and holds something (or is a file): a clone or a
/// new project can't go in it.
pub fn taken(path: &Path) -> bool {
    match std::fs::read_dir(path) {
        Ok(mut entries) => entries.next().is_some(),
        Err(_) => path.exists(),
    }
}

/// Where a clone stands, as the dialog polls it.
#[derive(Serialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CloneState {
    /// git's phase: "Receiving objects", "Resolving deltas"…
    pub phase: Option<String>,
    pub percent: Option<u8>,
    pub done: bool,
    /// The checkout, once it's there.
    pub path: Option<PathBuf>,
    pub error: Option<String>,
}

/// One clone under way: its state, and its git to stop.
#[derive(Default)]
pub struct CloneJob {
    state: Mutex<CloneState>,
    child: Mutex<Option<Child>>,
    cancelled: AtomicBool,
}

impl CloneJob {
    pub fn state(&self) -> CloneState {
        self.state.lock().unwrap().clone()
    }

    /// Stop it: git and what it started (ssh) are killed, and the clone
    /// cleans up after them.
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            #[cfg(unix)]
            {
                let group = format!("-{}", child.id());
                let _ = Command::new("kill")
                    .args(["-KILL", "--", &group])
                    .stderr(Stdio::null())
                    .status();
            }
            let _ = child.kill();
        }
    }

    fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn progress(&self, phase: String, percent: u8) {
        let mut s = self.state.lock().unwrap();
        s.phase = Some(phase);
        s.percent = Some(percent);
    }

    fn finish(&self, result: &Result<PathBuf, String>) {
        let mut s = self.state.lock().unwrap();
        s.done = true;
        match result {
            Ok(path) => s.path = Some(path.clone()),
            Err(e) => s.error = Some(e.clone()),
        }
    }
}

/// A progress line from `git clone --progress`: "Receiving objects:  45%
/// (450/1000), 1.2 MiB | 2 MiB/s" is ("Receiving objects", 45). A server's
/// own ("remote: Counting objects: 10%") counts too.
pub fn parse_progress(line: &str) -> Option<(String, u8)> {
    let line = line.trim();
    let line = line.strip_prefix("remote:").unwrap_or(line).trim();
    let (phase, rest) = line.split_once(':')?;
    if phase.is_empty() || !phase.chars().all(|c| c.is_ascii_alphabetic() || c == ' ') {
        return None;
    }
    let rest = rest.trim_start();
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() || !rest[digits.len()..].starts_with('%') {
        return None;
    }
    let percent = digits.parse::<u8>().ok()?.min(100);
    Some((phase.trim().to_string(), percent))
}

/// What to say when git failed: its `fatal:`/`error:` lines without the
/// prefix, else its last words.
fn failure(lines: &[String]) -> String {
    let said: Vec<&str> = lines
        .iter()
        .map(|l| l.trim())
        .filter_map(|l| {
            l.strip_prefix("fatal:")
                .or_else(|| l.strip_prefix("error:"))
        })
        .map(str::trim)
        .collect();
    if !said.is_empty() {
        return said.join(" ");
    }
    lines
        .iter()
        .rev()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .unwrap_or("git clone failed.")
        .to_string()
}

/// Clone `url` into `parent/name`, the parent made if it's missing. The
/// target must be missing or an empty folder; a failed or stopped clone
/// leaves it as it was (gone, or empty). Progress goes to `job`.
pub fn clone_into(url: &str, parent: &Path, name: &str, job: &CloneJob) -> Result<PathBuf, String> {
    let result = run(url.trim(), parent, name, job);
    job.finish(&result);
    result
}

fn run(url: &str, parent: &Path, name: &str, job: &CloneJob) -> Result<PathBuf, String> {
    if url.is_empty() {
        return Err("Give a git URL or a GitHub owner/repo.".into());
    }
    if url.starts_with('-') {
        return Err(format!("{url} isn't a repository URL."));
    }
    if let Some(problem) = name_problem(name) {
        return Err(problem);
    }
    let target = parent.join(name.trim());
    if taken(&target) {
        return Err(format!(
            "{} already exists and isn't empty.",
            target.display()
        ));
    }
    let existed = target.exists();
    std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;

    // No password or passphrase prompt: there's no one at a terminal to answer.
    let ssh = std::env::var("GIT_SSH_COMMAND").unwrap_or_else(|_| "ssh -o BatchMode=yes".into());
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(parent)
        .args(["clone", "--progress", "--", url])
        .arg(&target)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", ssh)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    // Its own process group, so Cancel stops the ssh it starts too.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("couldn't run git: {e}"))?;
    let stderr = child.stderr.take().expect("piped");
    *job.child.lock().unwrap() = Some(child);
    if job.cancelled() {
        job.cancel();
    }

    // git's stderr is read on its own thread: something git started (an ssh
    // control master) can hold the pipe open after git has gone, so git's
    // exit, not the pipe's end, says when it's over.
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || read_lines(stderr, tx));
    let mut lines: Vec<String> = Vec::new();
    let mut take = |line: String| {
        if let Some((phase, percent)) = parse_progress(&line) {
            job.progress(phase, percent);
        } else if !line.trim().is_empty() {
            lines.push(line);
            if lines.len() > 40 {
                lines.remove(0);
            }
        }
    };
    let status = loop {
        while let Ok(line) = rx.try_recv() {
            take(line);
        }
        let exited = match job.child.lock().unwrap().as_mut() {
            Some(c) => c.try_wait().map_err(|e| e.to_string())?,
            None => None,
        };
        if let Some(status) = exited {
            break status;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    job.child.lock().unwrap().take();
    // What git said last, given a moment to arrive.
    while let Ok(line) = rx.recv_timeout(Duration::from_millis(300)) {
        take(line);
    }

    if !status.success() || job.cancelled() {
        clean_up(&target, existed);
        return Err(if job.cancelled() {
            "Clone cancelled.".into()
        } else {
            failure(&lines)
        });
    }
    std::fs::canonicalize(&target).map_err(|e| format!("{}: {e}", target.display()))
}

/// git's stderr as lines: a progress line rewritten in place with \r is a
/// line each time.
fn read_lines(mut pipe: impl Read, tx: mpsc::Sender<String>) {
    let mut pending = Vec::new();
    let mut buf = [0u8; 4096];
    while let Ok(n) = pipe.read(&mut buf) {
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if b == b'\r' || b == b'\n' {
                if tx
                    .send(String::from_utf8_lossy(&pending).into_owned())
                    .is_err()
                {
                    return;
                }
                pending.clear();
            } else {
                pending.push(b);
            }
        }
    }
    let _ = tx.send(String::from_utf8_lossy(&pending).into_owned());
}

/// Put the target back as it was: gone, or (it was an empty folder) empty.
fn clean_up(target: &Path, existed: bool) {
    if !existed {
        let _ = std::fs::remove_dir_all(target);
        return;
    }
    if let Ok(entries) = std::fs::read_dir(target) {
        for e in entries.flatten() {
            let p = e.path();
            let _ = if p.is_dir() && !p.is_symlink() {
                std::fs::remove_dir_all(&p)
            } else {
                std::fs::remove_file(&p)
            };
        }
    }
}

/// A clone run to its end without polling (the phone's), stopped after
/// `timeout`.
pub fn clone_waiting(
    url: &str,
    parent: &Path,
    name: &str,
    timeout: Duration,
) -> Result<PathBuf, String> {
    let job = Arc::new(CloneJob::default());
    let (tx, rx) = mpsc::channel::<()>();
    let timed_out = Arc::new(AtomicBool::new(false));
    let watch = {
        let (job, timed_out) = (job.clone(), timed_out.clone());
        std::thread::spawn(move || {
            if matches!(
                rx.recv_timeout(timeout),
                Err(mpsc::RecvTimeoutError::Timeout)
            ) {
                timed_out.store(true, Ordering::SeqCst);
                job.cancel();
            }
        })
    };
    let result = clone_into(url, parent, name, &job);
    drop(tx);
    let _ = watch.join();
    if timed_out.load(Ordering::SeqCst) {
        return Err("git clone timed out".into());
    }
    result
}

#[cfg(test)]
#[path = "clone_tests.rs"]
mod tests;
