//! Turns at heavy steps (S153): a few lock files in one folder per user and
//! machine, shared by every build of the app. A step holds a turn's file
//! with `flock`, and a waiter holds a ticket the same way, so when either
//! process ends, killed or not, the kernel lets go and whoever looks next
//! sees it. A Linux build holds its turn along with the step (`Turn::lend`),
//! so it's kept until the build ends too. Looking and taking happen under one more lock (`mutex`), held
//! for a moment at a time.
//!
//! The files: `<kind>.<n>.turn` (who has it, as JSON; it's theirs only while
//! locked), `<kind>.<when>-<pid>-<n>.wait`, and `started` (when each server
//! or browser of the last minute was let go).

use crate::health::lease::try_lock;
use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::os::fd::AsRawFd;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// A full cargo build, test run or the like.
    Build,
    /// The sandbox app, whose socket and folder are one per machine.
    App,
    /// A JavaScript test run.
    Test,
    /// A dev server or a browser. It waits in line for memory, but can run
    /// for hours, so it has no turn once it's started.
    Start,
}

impl Kind {
    pub const ALL: [Kind; 4] = [Kind::Build, Kind::App, Kind::Test, Kind::Start];

    pub fn name(self) -> &'static str {
        match self {
            Kind::Build => "build",
            Kind::App => "app",
            Kind::Test => "test",
            Kind::Start => "start",
        }
    }

    pub fn parse(s: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.name() == s)
    }
}

/// The most turns of a kind any machine gives: how many files to look at.
const MAX_TURNS: usize = 2;

/// Who has a turn, or waits for one.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Step {
    pub pid: u32,
    /// The command, short: "cargo test".
    pub what: String,
    /// The worktree or folder it runs in, by name.
    pub place: String,
    /// When it took its turn, or started waiting (ms).
    pub since: u64,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct State {
    pub running: Vec<Step>,
    pub waiting: Vec<Step>,
}

/// The folder the turns are kept in. Not app_dirs' or guard_dir's, which a
/// dev build has its own of: the machine is the same one.
pub fn dir() -> PathBuf {
    std::env::var_os("OBSERVATORY_TURNS_DIR").map_or_else(
        || crate::scope_guard::home().join(".config/observatory/turns"),
        PathBuf::from,
    )
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn open(path: &Path) -> std::io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
}

/// The short lock around every look and change. It's only ever held for a
/// moment, so one that can't be had in two seconds is an error.
fn mutex(dir: &Path) -> std::io::Result<File> {
    std::fs::create_dir_all(dir)?;
    let f = open(&dir.join("mutex"))?;
    for _ in 0..200 {
        if try_lock(&f) {
            return Ok(f);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    Err(std::io::Error::other("the turns' lock is stuck"))
}

fn write(mut f: &File, step: &Step) -> std::io::Result<()> {
    f.set_len(0)?;
    f.rewind()?;
    f.write_all(serde_json::to_string(step)?.as_bytes())
}

fn step_in(mut f: &File) -> Option<Step> {
    let mut text = String::new();
    f.read_to_string(&mut text).ok()?;
    serde_json::from_str(&text).ok()
}

fn turn_path(dir: &Path, kind: Kind, n: usize) -> PathBuf {
    dir.join(format!("{}.{n}.turn", kind.name()))
}

/// Whether no one holds this file's lock. Unlocked again at once rather than
/// by closing it: a child another thread is starting keeps a copy open until
/// it execs, and with it the lock, so the free turn would look taken.
fn is_free(file: &File) -> bool {
    let free = try_lock(file);
    if free {
        let _ = file.unlock();
    }
    free
}

/// The steps that have a turn of this kind. Under the mutex.
fn running(dir: &Path, kind: Kind) -> Vec<Step> {
    (0..MAX_TURNS)
        .filter_map(|n| {
            let f = File::open(turn_path(dir, kind, n)).ok()?;
            // Free: its last owner is done, or dead.
            if is_free(&f) {
                return None;
            }
            step_in(&f)
        })
        .collect()
}

/// How long a server or a browser takes to use the memory it will.
const SETTLES_MS: u64 = 60_000;

fn started(mut f: &File, now: u64) -> Vec<u64> {
    let mut text = String::new();
    let _ = f.read_to_string(&mut text);
    text.split_whitespace()
        .filter_map(|n| n.parse().ok())
        .filter(|at| now.saturating_sub(*at) < SETTLES_MS)
        .collect()
}

/// What may still be growing: the builds and test runs under way, and the
/// servers and browsers started in the last minute. Under the mutex, so only
/// from the `short` given to `Ticket::look`.
pub fn growing(dir: &Path, now: u64) -> (usize, usize) {
    let steps = running(dir, Kind::Build).len() + running(dir, Kind::Test).len();
    let starts = File::open(dir.join("started")).map_or(0, |f| started(&f, now).len());
    (steps, starts)
}

/// The live tickets of this kind, in the order they came, clearing away
/// those whose process ended. Under the mutex.
fn tickets(dir: &Path, kind: Kind, mine: Option<&Path>) -> Vec<(PathBuf, Step)> {
    let prefix = format!("{}.", kind.name());
    let mut paths: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(&prefix) && n.ends_with(".wait"))
        })
        .collect();
    paths.sort();
    paths
        .into_iter()
        .filter_map(|p| {
            let f = File::open(&p).ok()?;
            if Some(p.as_path()) != mine && is_free(&f) {
                let _ = std::fs::remove_file(&p);
                return None;
            }
            let step = step_in(&f)?;
            Some((p, step))
        })
        .collect()
}

/// Every step under way and waiting on this machine.
pub fn state(dir: &Path) -> State {
    // Nothing has taken a turn here yet: nothing to make either.
    if !dir.is_dir() {
        return State::default();
    }
    let Ok(_lock) = mutex(dir) else {
        return State::default();
    };
    let mut out = State::default();
    for kind in Kind::ALL {
        out.running.extend(running(dir, kind));
        out.waiting
            .extend(tickets(dir, kind, None).into_iter().map(|(_, s)| s));
    }
    out
}

extern "C" {
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
}
const F_SETFD: i32 = 2;

/// A turn, until it's dropped or the process ends, and those it was lent to.
#[derive(Debug)]
pub struct Turn {
    file: File,
    /// Whether dropping it ends it for everyone who has the file.
    ends: bool,
}

impl Turn {
    /// Have `command` hold the turn too once it's started, along with what it
    /// starts: the kernel keeps the lock until the last of them ends. Start it
    /// while this turn is still there.
    pub fn lend(&self, command: &mut Command) {
        let fd = self.file.as_raw_fd();
        command.env("OBSERVATORY_BUILD_FD", fd.to_string());
        // Rust opens files to close on exec. That's undone in the new process
        // alone, so nothing else started meanwhile gets the lock.
        // SAFETY: fcntl(2) may be called between fork and exec.
        unsafe {
            command.pre_exec(move || match fcntl(fd, F_SETFD, 0) {
                -1 => Err(std::io::Error::last_os_error()),
                _ => Ok(()),
            });
        }
    }

    /// Let go of it, but leave it to whoever it was lent to and still runs.
    pub fn leave(mut self) {
        self.ends = false;
    }

    #[cfg(test)]
    pub(super) fn duplicate_file(&self) -> File {
        self.file.try_clone().unwrap()
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        // A concurrent fork can keep a copy open until exec, and a daemon the
        // command left behind for good. Release the slot now instead of
        // waiting for the last descriptor to close.
        if self.ends {
            let _ = self.file.unlock();
        }
    }
}

/// A place in the line, until it's dropped or the process ends.
pub struct Ticket {
    dir: PathBuf,
    kind: Kind,
    path: PathBuf,
    step: Step,
    /// Holds its lock.
    _file: File,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// What a look at the line found.
#[derive(Debug)]
pub enum Look {
    Yours(Turn),
    /// Who has the turns, and how many wait ahead.
    Taken {
        by: Vec<Step>,
        ahead: usize,
    },
    /// A turn is free, but the machine is short of something.
    Short(String),
}

impl Ticket {
    pub fn take(dir: &Path, kind: Kind, step: Step) -> std::io::Result<Ticket> {
        static N: AtomicU64 = AtomicU64::new(0);
        let _lock = mutex(dir)?;
        // Sorted by name is sorted by time: ms since 1970 is 13 digits until 2286.
        let name = format!(
            "{}.{:013}-{}-{:04}.wait",
            kind.name(),
            step.since,
            step.pid,
            N.fetch_add(1, Ordering::Relaxed)
        );
        let path = dir.join(name);
        let file = open(&path)?;
        if !try_lock(&file) {
            return Err(std::io::Error::other("a new ticket is already locked"));
        }
        write(&file, &step)?;
        Ok(Ticket {
            dir: dir.to_path_buf(),
            kind,
            path,
            step,
            _file: file,
        })
    }

    /// Take one of `turns` turns if this ticket is next and `short` finds
    /// nothing missing; it's told how many steps of its kind are under way.
    pub fn look(
        &self,
        turns: usize,
        short: impl FnOnce(usize) -> Option<String>,
    ) -> std::io::Result<Look> {
        let _lock = mutex(&self.dir)?;
        let by = running(&self.dir, self.kind);
        let ahead = tickets(&self.dir, self.kind, Some(&self.path))
            .iter()
            .take_while(|(p, _)| *p != self.path)
            .count();
        let turns = turns.clamp(1, MAX_TURNS);
        // Those in line to start wait for memory too, not for the one ahead.
        let start = self.kind == Kind::Start;
        if by.len() >= turns || (ahead > 0 && !start) {
            return Ok(Look::Taken { by, ahead });
        }
        if let Some(why) = short(by.len()) {
            return Ok(Look::Short(why));
        }
        if ahead > 0 {
            return Ok(Look::Taken { by, ahead });
        }
        if start {
            let mut file = open(&self.dir.join("started"))?;
            let now = now_ms();
            let mut all = started(&file, now);
            all.push(now);
            file.set_len(0)?;
            file.rewind()?;
            for at in all {
                writeln!(file, "{at}")?;
            }
            // Never locked: there's nothing to give back.
            return Ok(Look::Yours(Turn { file, ends: false }));
        }
        for n in 0..turns {
            let file = open(&turn_path(&self.dir, self.kind, n))?;
            if try_lock(&file) {
                let step = Step {
                    since: now_ms(),
                    ..self.step.clone()
                };
                write(&file, &step)?;
                return Ok(Look::Yours(Turn { file, ends: true }));
            }
        }
        Ok(Look::Taken { by, ahead })
    }
}
