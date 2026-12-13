//! Exactly one process acts on a machine's threads (S85). Both `observatory
//! serve` and the desktop app watch the threads (the meter needs no lease),
//! but only the holder of this lease types `/compact` or "Continue…" into a
//! terminal, so two processes on one machine never both send.
//!
//! The lease is an exclusive `flock` on a file in the config folder, named
//! for the daemon's socket, so a sandbox daemon has its own. The OS lets go
//! of it when its process ends, so it never goes stale. A serve, which runs
//! with the laptop closed, comes first: it says it's there in a file beside
//! the lock each tick, and the app gives the lease up while one does.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const LOCK_SH: i32 = 1;
const LOCK_EX: i32 = 2;
const LOCK_NB: i32 = 4;
const LOCK_UN: i32 = 8;
/// A serve that hasn't said it's there for this long is gone.
pub const SERVE_FRESH_MS: i64 = 60_000;

extern "C" {
    fn flock(fd: i32, operation: i32) -> i32;
    fn kill(pid: i32, sig: i32) -> i32;
}

fn lock(file: &File, op: i32) -> bool {
    use std::os::unix::io::AsRawFd;
    unsafe { flock(file.as_raw_fd(), op) == 0 }
}

/// Take `file`'s exclusive lock if no one has it; it goes when the file closes.
pub fn try_lock(file: &File) -> bool {
    lock(file, LOCK_EX | LOCK_NB)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Serve,
    App,
}

impl Role {
    pub fn name(self) -> &'static str {
        match self {
            Role::Serve => "serve",
            Role::App => "app",
        }
    }
}

/// A short name for the daemon's socket, so each daemon has its own files.
pub fn daemon_key(socket: &Path) -> String {
    // FNV-1a: stable across builds, unlike the std hasher.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in socket.to_string_lossy().bytes() {
        h = (h ^ b as u64).wrapping_mul(0x100000001b3);
    }
    format!("{:08x}", h as u32)
}

/// May a process in `role` hold the lease, with a serve there or not?
pub fn may_hold(role: Role, serve_there: bool) -> bool {
    role == Role::Serve || !serve_there
}

/// Whether process `pid` exists (one of another user's still does).
fn runs(pid: i32) -> bool {
    let found = unsafe { kill(pid, 0) } == 0;
    found || std::io::Error::last_os_error().raw_os_error() == Some(1)
}

pub struct Lease {
    lock_path: PathBuf,
    serve_path: PathBuf,
    role: Role,
    held: Option<File>,
}

impl Lease {
    pub fn new(dir: &Path, key: &str, role: Role) -> Lease {
        Lease::named(dir, "session-health", key, role)
    }

    /// Another job's lease, by the same rules: `name` keeps its files apart
    /// (scheduled tasks hold `schedules-…`, S93), so one process can hold both.
    pub fn named(dir: &Path, name: &str, key: &str, role: Role) -> Lease {
        Lease {
            lock_path: dir.join(format!("{name}-{key}.lock")),
            serve_path: dir.join(format!("{name}-{key}.serve")),
            role,
            held: None,
        }
    }

    /// A serve other than this process said it's there lately, and runs.
    pub fn serve_there(&self, now: i64) -> bool {
        let Ok(text) = std::fs::read_to_string(&self.serve_path) else {
            return false;
        };
        let mut parts = text.split_whitespace();
        let pid: i32 = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
        let at: i64 = parts.next().and_then(|a| a.parse().ok()).unwrap_or(0);
        pid > 0 && pid as u32 != std::process::id() && now - at < SERVE_FRESH_MS && runs(pid)
    }

    /// A serve's "I'm here", each tick.
    fn say_here(&self, now: i64) {
        let _ = std::fs::write(&self.serve_path, format!("{} {now}", std::process::id()));
    }

    /// Hold the lease if this process may and no one else has it; give it
    /// up when it may no longer. True while held.
    pub fn tick(&mut self, now: i64) -> bool {
        if self.role == Role::Serve {
            self.say_here(now);
        }
        if !may_hold(self.role, self.serve_there(now)) {
            self.release();
            return false;
        }
        if self.held.is_some() {
            return true;
        }
        if let Some(dir) = self.lock_path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let Ok(file) = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&self.lock_path)
        else {
            return false;
        };
        if !lock(&file, LOCK_EX | LOCK_NB) {
            return false;
        }
        let _ = file.set_len(0);
        let _ =
            (&file).write_all(format!("{} {}", self.role.name(), std::process::id()).as_bytes());
        self.held = Some(file);
        true
    }

    pub fn release(&mut self) {
        if let Some(file) = self.held.take() {
            let _ = lock(&file, LOCK_UN);
        }
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.release();
        if self.role == Role::Serve {
            let _ = std::fs::remove_file(&self.serve_path);
        }
    }
}

/// Which kind of process holds the lease for `key` now, if any.
pub fn holder(dir: &Path, key: &str) -> Option<Role> {
    holder_named(dir, "session-health", key)
}

/// `holder`, for the lease called `name`.
pub fn holder_named(dir: &Path, name: &str, key: &str) -> Option<Role> {
    let path = dir.join(format!("{name}-{key}.lock"));
    let mut file = File::open(&path).ok()?;
    if lock(&file, LOCK_SH | LOCK_NB) {
        let _ = lock(&file, LOCK_UN);
        return None;
    }
    let mut text = String::new();
    file.read_to_string(&mut text).ok()?;
    match text.split_whitespace().next()? {
        "serve" => Some(Role::Serve),
        "app" => Some(Role::App),
        _ => None,
    }
}

/// Run `f` with the store's file locked against the other process's writes.
pub fn exclusive<T>(path: &Path, f: impl FnOnce() -> T) -> T {
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path);
    let locked = file.as_ref().is_ok_and(|f| lock(f, LOCK_EX));
    let out = f();
    if let (Ok(file), true) = (&file, locked) {
        let _ = lock(file, LOCK_UN);
    }
    out
}
