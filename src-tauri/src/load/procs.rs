//! This user's processes, as sweep.rs judges them (S154): which thread
//! started each (`NEBULA_AGENT_ID` in its environment), the session it's in,
//! where it works and whether it listens on a TCP port. Linux has all of it in
//! /proc; macOS gives the environment through sysctl and the rest through
//! ps and lsof. Nothing here goes by a process's name.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

pub const AGENT_VAR: &str = nebula_core::env::AGENT_ID;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Proc {
    pub pid: u32,
    pub ppid: u32,
    /// Its session's id (setsid): a thread's CLI leads one of its own, and the
    /// commands it runs get others.
    pub sid: u32,
    /// When it started, as the system writes it: with the PID, which
    /// process this is even after the PID is used again.
    pub started: String,
    /// For the note afterwards only.
    pub name: String,
    /// The thread it was started in.
    pub agent: Option<String>,
    /// Its working folder; None when it can't be read.
    pub cwd: Option<PathBuf>,
    /// TCP ports it listens on.
    pub ports: Vec<u16>,
}

/// A value from a NUL-separated environment.
pub fn env_value(env: &[u8], name: &str) -> Option<String> {
    env.split(|b| *b == 0).find_map(|kv| {
        let v = kv.strip_prefix(name.as_bytes())?.strip_prefix(b"=")?;
        Some(String::from_utf8_lossy(v).into_owned()).filter(|v| !v.is_empty())
    })
}

/// Linux names a deleted working folder `/x/y (deleted)`.
#[cfg(any(target_os = "linux", test))]
pub fn undeleted(p: PathBuf) -> PathBuf {
    match p.to_str().and_then(|s| s.strip_suffix(" (deleted)")) {
        Some(s) => PathBuf::from(s),
        None => p,
    }
}

/// When the CLI thread `agent` has running started, in Unix ms; None when it
/// has none. Only the daemon's own children count: what a thread's CLI
/// starts carries the same id, and can outlive it.
pub fn cli_started(agent: &str) -> Option<i64> {
    let pid = std::fs::read_to_string(nebula_core::paths::pidfile_path()).ok()?;
    child_started(pid.trim().parse().ok()?, agent)
}

/// `cli_started` for the daemon `parent`: the latest, should two overlap.
pub fn child_started(parent: u32, agent: &str) -> Option<i64> {
    children(parent)
        .into_iter()
        .filter(|(pid, _)| agent_of(*pid).as_deref() == Some(agent))
        .map(|(_, at)| at)
        .max()
}

/// `pid` and all it descends from.
pub fn line_of(procs: &[Proc], pid: u32) -> HashSet<u32> {
    let parent: HashMap<u32, u32> = procs.iter().map(|p| (p.pid, p.ppid)).collect();
    let mut out = HashSet::from([pid]);
    let mut at = pid;
    while let Some(&p) = parent.get(&at) {
        if p == 0 || !out.insert(p) {
            break;
        }
        at = p;
    }
    out
}

#[cfg(target_os = "linux")]
mod system {
    use super::*;
    use std::fs;

    /// `/proc/<pid>/stat`: the name is in brackets and may hold anything, so
    /// the fields are read from after the last one. ppid is field 4, session
    /// 6, start time 22.
    pub fn parse_stat(text: &str) -> Option<(String, u32, u32, String)> {
        let (open, close) = (text.find('(')?, text.rfind(')')?);
        let f: Vec<&str> = text.get(close + 1..)?.split_whitespace().collect();
        Some((
            text.get(open + 1..close)?.to_string(),
            f.get(1)?.parse().ok()?,
            f.get(3)?.parse().ok()?,
            (*f.get(19)?).to_string(),
        ))
    }

    /// Listening sockets' ports by inode, from /proc/net/tcp or tcp6.
    pub fn parse_listeners(table: &str) -> HashMap<u64, u16> {
        table
            .lines()
            .skip(1)
            .filter_map(|l| {
                let f: Vec<&str> = l.split_whitespace().collect();
                if *f.get(3)? != "0A" {
                    return None;
                }
                let port = u16::from_str_radix(f.get(1)?.rsplit_once(':')?.1, 16).ok()?;
                Some((f.get(9)?.parse().ok()?, port))
            })
            .collect()
    }

    fn pids() -> Vec<u32> {
        fs::read_dir("/proc")
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.file_name().to_str()?.parse().ok())
            .collect()
    }

    fn fds(pid: u32) -> Vec<PathBuf> {
        fs::read_dir(format!("/proc/{pid}/fd"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| fs::read_link(e.path()).ok())
            .collect()
    }

    pub fn started(pid: u32) -> Option<String> {
        Some(parse_stat(&fs::read_to_string(format!("/proc/{pid}/stat")).ok()?)?.3)
    }

    /// Start times count in hundredths of a second (USER_HZ) from boot.
    pub fn children(parent: u32) -> Vec<(u32, i64)> {
        let boot: Option<i64> = fs::read_to_string("/proc/stat").ok().and_then(|s| {
            let l = s.lines().find_map(|l| l.strip_prefix("btime "))?;
            l.trim().parse().ok()
        });
        let Some(boot) = boot else {
            return vec![];
        };
        pids()
            .into_iter()
            .filter_map(|pid| {
                let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
                let (_, ppid, _, started) = parse_stat(&stat)?;
                let ticks: i64 = started.parse().ok()?;
                (ppid == parent).then_some((pid, boot * 1000 + ticks * 10))
            })
            .collect()
    }

    pub fn agent_of(pid: u32) -> Option<String> {
        env_value(&fs::read(format!("/proc/{pid}/environ")).ok()?, AGENT_VAR)
    }

    pub fn all() -> Result<Vec<Proc>, String> {
        let mut listening = HashMap::new();
        for t in ["/proc/net/tcp", "/proc/net/tcp6"] {
            listening.extend(parse_listeners(&fs::read_to_string(t).unwrap_or_default()));
        }
        Ok(pids()
            .into_iter()
            .filter_map(|pid| {
                let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
                let (name, ppid, sid, started) = parse_stat(&stat)?;
                // Another user's can't be read, and so belongs to no thread.
                let env = fs::read(format!("/proc/{pid}/environ")).unwrap_or_default();
                let agent = env_value(&env, AGENT_VAR);
                let mut ports: Vec<u16> = Vec::new();
                if agent.is_some() {
                    ports.extend(fds(pid).iter().filter_map(|l| {
                        let inode = l.to_str()?.strip_prefix("socket:[")?.strip_suffix(']')?;
                        listening.get(&inode.parse().ok()?).copied()
                    }));
                    ports.sort_unstable();
                    ports.dedup();
                }
                Some(Proc {
                    pid,
                    ppid,
                    sid,
                    started,
                    name,
                    agent,
                    cwd: fs::read_link(format!("/proc/{pid}/cwd"))
                        .ok()
                        .map(undeleted),
                    ports,
                })
            })
            .collect())
    }

    /// Whether a process of this user's has anything inside `dir` open, runs
    /// from it, or works in it.
    pub fn in_use(dir: &Path) -> Result<bool, String> {
        Ok(pids().into_iter().any(|pid| {
            ["cwd", "exe"]
                .iter()
                .filter_map(|l| fs::read_link(format!("/proc/{pid}/{l}")).ok())
                .chain(fds(pid))
                .any(|p| p.starts_with(dir))
        }))
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::*;
    use std::process::Command;

    extern "C" {
        fn sysctl(
            name: *mut i32,
            namelen: u32,
            old: *mut u8,
            oldlen: *mut usize,
            new: *mut u8,
            newlen: usize,
        ) -> i32;
        fn getsid(pid: i32) -> i32;
    }
    const CTL_KERN: i32 = 1;
    const KERN_PROCARGS2: i32 = 49;

    /// A process's arguments and environment as the kernel hands them over;
    /// nothing for another user's.
    fn procargs(pid: u32) -> Vec<u8> {
        let mut name = [CTL_KERN, KERN_PROCARGS2, pid as i32];
        // ARG_MAX, the most there can be.
        let mut buf = vec![0u8; 1 << 20];
        let mut len = buf.len();
        // SAFETY: the name has 3 parts, and the kernel writes at most `len`
        // bytes into `buf` and says how many.
        let ok = unsafe {
            sysctl(
                name.as_mut_ptr(),
                3,
                buf.as_mut_ptr(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        };
        buf.truncate(if ok == 0 { len } else { 0 });
        buf
    }

    fn run(cmd: &str, args: &[&str]) -> Result<String, String> {
        let out = Command::new(cmd)
            .args(args)
            // Opened from the Dock the app has no locale, and then lsof writes
            // an é as \xc3\xa9: a path that matches nothing.
            .env("LC_ALL", "en_US.UTF-8")
            .output()
            .map_err(|e| format!("couldn't run {cmd}: {e}"))?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    /// `lsof -F pn`: each pid's names.
    fn lsof(args: &[&str]) -> Result<HashMap<u32, Vec<String>>, String> {
        let mut out: HashMap<u32, Vec<String>> = HashMap::new();
        let mut pid = 0;
        for l in run("/usr/sbin/lsof", args)?.lines() {
            if let Some(p) = l.strip_prefix('p') {
                pid = p.parse().unwrap_or(0);
            } else if let Some(n) = l.strip_prefix('n') {
                out.entry(pid).or_default().push(n.to_string());
            }
        }
        Ok(out)
    }

    pub fn started(pid: u32) -> Option<String> {
        let s = run("/bin/ps", &["-o", "lstart=", "-p", &pid.to_string()]).ok()?;
        Some(s.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|s| !s.is_empty())
    }

    pub fn children(parent: u32) -> Vec<(u32, i64)> {
        run("/bin/ps", &["-axo", "pid=,ppid=,lstart="])
            .unwrap_or_default()
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split_whitespace().collect();
                if f.get(1)?.parse() != Ok(parent) {
                    return None;
                }
                let at = chrono::NaiveDateTime::parse_from_str(
                    &f.get(2..7)?.join(" "),
                    "%a %b %d %H:%M:%S %Y",
                )
                .ok()?
                .and_local_timezone(chrono::Local)
                .earliest()?;
                Some((f.first()?.parse().ok()?, at.timestamp_millis()))
            })
            .collect()
    }

    pub fn agent_of(pid: u32) -> Option<String> {
        env_value(env_of(&procargs(pid)), AGENT_VAR)
    }

    pub fn all() -> Result<Vec<Proc>, String> {
        let cwds = lsof(&["-a", "-d", "cwd", "-n", "-F", "pn"])?;
        let ports = lsof(&["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pn"])?;
        Ok(run("/bin/ps", &["-axo", "pid=,ppid=,lstart=,comm="])?
            .lines()
            .filter_map(|l| {
                // lstart is five words: "Sat Dec 19 10:00:00 2026".
                let f: Vec<&str> = l.split_whitespace().collect();
                let pid: u32 = f.first()?.parse().ok()?;
                let comm = f.get(7..)?.join(" ");
                let mut p: Vec<u16> = ports
                    .get(&pid)
                    .into_iter()
                    .flatten()
                    .filter_map(|n| n.rsplit_once(':')?.1.parse().ok())
                    .collect();
                p.sort_unstable();
                p.dedup();
                Some(Proc {
                    pid,
                    ppid: f.get(1)?.parse().ok()?,
                    // SAFETY: takes a number and returns one.
                    sid: u32::try_from(unsafe { getsid(pid as i32) }).unwrap_or(0),
                    started: f.get(2..7)?.join(" "),
                    name: comm.rsplit('/').next().unwrap_or(&comm).to_string(),
                    agent: env_value(env_of(&procargs(pid)), AGENT_VAR),
                    cwd: cwds.get(&pid).and_then(|n| n.last()).map(PathBuf::from),
                    ports: p,
                })
            })
            .collect())
    }

    pub fn in_use(dir: &Path) -> Result<bool, String> {
        // Every open file of this user's, the programs they run included.
        let names = lsof(&["-n", "-P", "-F", "pn"])?;
        if names.is_empty() {
            return Err("lsof listed nothing".into());
        }
        Ok(names
            .values()
            .flatten()
            .any(|n| Path::new(n).starts_with(dir)))
    }
}

/// The environment in what KERN_PROCARGS2 gives: how many arguments (an
/// i32), the program's path, NULs to pad it, the arguments, then the
/// environment. An argument that looks like a variable is no part of it.
#[cfg(any(target_os = "macos", test))]
pub fn env_of(buf: &[u8]) -> &[u8] {
    let Some((count, rest)) = buf.split_first_chunk::<4>() else {
        return &[];
    };
    let args = i32::from_ne_bytes(*count).max(0) as usize;
    let Some(path_end) = rest.iter().position(|b| *b == 0) else {
        return &[];
    };
    let mut at = path_end;
    while rest.get(at) == Some(&0) {
        at += 1;
    }
    for _ in 0..args {
        let Some(n) = rest.get(at..).and_then(|r| r.iter().position(|b| *b == 0)) else {
            return &[];
        };
        at += n + 1;
    }
    rest.get(at..).unwrap_or(&[])
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub use system::{agent_of, all, children, in_use, started};
#[cfg(all(test, target_os = "linux"))]
pub use system::{parse_listeners, parse_stat};

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod elsewhere {
    use super::*;
    const NO: &str = "processes can't be read on this system";
    pub fn all() -> Result<Vec<Proc>, String> {
        Err(NO.into())
    }
    pub fn in_use(_: &Path) -> Result<bool, String> {
        Err(NO.into())
    }
    pub fn started(_: u32) -> Option<String> {
        None
    }
    pub fn children(_: u32) -> Vec<(u32, i64)> {
        vec![]
    }
    pub fn agent_of(_: u32) -> Option<String> {
        None
    }
}
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub use elsewhere::{agent_of, all, children, in_use, started};
