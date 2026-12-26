//! The command `observatory heavy` runs: it has the turn's lock too when it's
//! lent it, and the signals sent to `heavy` go on to all it started. It stays
//! in `heavy`'s process group: a terminal's keys and its job control, and a
//! caller that stops the whole group, reach it as if it ran by itself.

use crate::load::turns::Turn;
#[cfg(target_os = "linux")]
use std::fs::File;
use std::io::Read;
use std::os::fd::IntoRawFd;
use std::os::unix::net::UnixStream;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Mutex, MutexGuard};

extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
    fn signal(sig: i32, handler: usize) -> usize;
    fn write(fd: i32, bytes: *const u8, count: usize) -> isize;
}
const SIGHUP: i32 = 1;
const SIGINT: i32 = 2;
const SIGTERM: i32 = 15;
const SIG_IGN: usize = 1;

/// The command under way; 0 when there's none. Kept locked while a signal
/// goes out, so `heavy` doesn't end halfway through.
static CHILD: Mutex<u32> = Mutex::new(0);
/// Where the handler leaves a signal's number for the thread that sends it on.
static NOTED: AtomicI32 = AtomicI32::new(-1);
static INTERRUPTED: AtomicBool = AtomicBool::new(false);

fn child_pid() -> MutexGuard<'static, u32> {
    CHILD.lock().unwrap_or_else(|e| e.into_inner())
}

extern "C" fn note(sig: i32) {
    INTERRUPTED.store(true, Ordering::Relaxed);
    let byte = sig as u8;
    // SAFETY: write(2) may be called from a signal handler.
    unsafe { write(NOTED.load(Ordering::Relaxed), &byte, 1) };
}

/// From here on signals are passed on instead of ending this process.
fn listen() -> std::io::Result<()> {
    let (signals, noted) = UnixStream::pair()?;
    noted.set_nonblocking(true)?;
    std::thread::Builder::new().spawn(move || pass_on(signals))?;
    // Never closed: the handler has it until the process ends.
    NOTED.store(noted.into_raw_fd(), Ordering::Relaxed);
    let handler: extern "C" fn(i32) = note;
    for sig in [SIGHUP, SIGINT, SIGTERM] {
        // SAFETY: the handler only touches atomics and calls write. One that
        // was ignored (nohup) stays so, here and in the command.
        unsafe {
            if signal(sig, handler as usize) == SIG_IGN {
                signal(sig, SIG_IGN);
            }
        }
    }
    Ok(())
}

fn pass_on(mut signals: UnixStream) {
    // With a terminal, its Ctrl-C has reached everything already.
    #[cfg(target_os = "linux")]
    let terminal = File::open("/dev/tty").is_ok();
    let mut byte = [0u8];
    while signals.read_exact(&mut byte).is_ok() {
        let sig = i32::from(byte[0]);
        let child = child_pid();
        if *child == 0 {
            return;
        }
        #[cfg(not(target_os = "linux"))]
        let to = [*child];
        #[cfg(target_os = "linux")]
        let to = if sig == SIGTERM || !terminal {
            tree(&crate::load::procs::parents(), *child)
        } else {
            vec![*child]
        };
        for pid in to {
            // SAFETY: takes two numbers; the lock keeps the command's PID its own.
            unsafe { kill(pid as i32, sig) };
        }
    }
}

/// `root` and everything it started that's still under it, parents first: one
/// that's told to stop before its children starts no more of them.
#[cfg(any(target_os = "linux", test))]
fn tree(procs: &[(u32, u32)], root: u32) -> Vec<u32> {
    let mut out = vec![root];
    let mut at = 0;
    while let Some(&parent) = out.get(at) {
        for &(pid, ppid) in procs {
            if ppid == parent && !out.contains(&pid) {
                out.push(pid);
            }
        }
        at += 1;
    }
    out
}

/// Run `command` to its end; its exit code, or 128 and the signal's number.
/// With `lend`, it and what it starts hold the turn as well, so the turn lasts
/// as long as they do even if this process is killed.
pub fn run_command(
    command: &[String],
    vars: &[(&str, &str)],
    turn: Option<Turn>,
    lend: bool,
) -> i32 {
    // Opt in per host. The systemd updater already has its own cgroup.
    // --scope execs in place, preserving the lock, terminal and job control.
    let bounded = lend
        && std::env::var_os("OBSERVATORY_SERVE_STEP").is_none()
        && crate::load::turns::dir().join("systemd-limits").is_file();
    let mut cmd = if bounded {
        let mut scope = Command::new("/usr/bin/systemd-run");
        scope.args([
            "--user",
            "--scope",
            "--quiet",
            "--collect",
            "--expand-environment=no",
            "-p",
            "MemoryHigh=6G",
            "-p",
            "MemoryMax=8G",
            "-p",
            "MemorySwapMax=1G",
            "--",
        ]);
        scope.args(command);
        scope
    } else {
        let mut direct = Command::new(&command[0]);
        direct.args(&command[1..]);
        direct
    };
    cmd.envs(vars.iter().copied());
    if let Some(turn) = turn.as_ref().filter(|_| lend) {
        turn.lend(&mut cmd);
        // Tauri must be able to stop cargo run by its original PID.
        if command[0] == "cargo" && std::env::var_os("OBSERVATORY_BEFORE_RUN").is_some() {
            let err = cmd.exec();
            eprintln!("observatory: could not start cargo: {err}");
            return 127;
        }
    }
    // Held until there's a command, so a signal that comes first waits for it.
    let mut pid = child_pid();
    if let Err(e) = listen() {
        eprintln!("observatory: can't pass signals on: {e}");
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("observatory: couldn't run {}: {e}", command[0]);
            return 127;
        }
    };
    *pid = child.id();
    drop(pid);
    let status = child.wait();
    *child_pid() = 0;
    let code = match status {
        Ok(s) => s.code().unwrap_or_else(|| 128 + s.signal().unwrap_or(0)),
        Err(e) => {
            eprintln!("observatory: {e}");
            1
        }
    };
    // Cut short, it may leave compilers behind: the turn is theirs until they
    // end. Otherwise it's over now, whatever still has its file open.
    let cut_short = INTERRUPTED.load(Ordering::Relaxed) || (129..=192).contains(&code);
    if let Some(turn) = turn.filter(|_| cut_short) {
        turn.leave();
    }
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_signal_goes_to_the_command_and_all_under_it() {
        // Listed out of order: heavy (10) runs bash, npm, cargo and two rustcs.
        let procs = [
            (15, 13),
            (14, 13),
            (13, 12),
            (12, 11),
            (11, 10),
            (10, 1),
            (20, 1),
            (21, 20),
        ];
        assert_eq!(tree(&procs, 11), [11, 12, 13, 15, 14]);
        assert_eq!(tree(&[], 11), [11]);
    }
}
