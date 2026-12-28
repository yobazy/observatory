//! What a machine has left, and who's using it (S152 to S154):
//!
//! - `machine_load`: cores and how busy they are (cpu.rs), memory, swap, the disks the asked folders are
//!   on, and the heavy steps under way. Read by the app for its own machine
//!   and through `observatory serve` for another, to decide whether a queued
//!   task may start there (src/nebula/machineLoad.ts has the rules).
//! - `observatory heavy` (turns.rs, heavy_cli.rs): full builds, test runs and
//!   the sandbox app take turns, through locks the kernel drops when their
//!   owner ends. A dev server or a browser only waits for memory to start.
//!   sort.rs tells which JavaScript command is which.
//! - `worktree_sweep` (sweep.rs, procs.rs): what a finished thread left
//!   running or built, once its PR merged or its worktree went.

mod cpu;
mod gpu;
mod heavy_cli;
pub mod leftover;
pub(crate) mod procs;
#[cfg(test)]
mod procs_tests;
mod shim;
mod sort;
#[cfg(test)]
mod sort_tests;
pub mod sweep;
#[cfg(test)]
mod sweep_tests;
mod turns;
#[cfg(test)]
mod turns_tests;

pub use heavy_cli::{cli_entry, command_in, past_turn};
pub use shim::{install as install_cargo, install_js};
pub use sweep::worktree_sweep;

use serde::Serialize;
use std::process::Command;

pub const GB: u64 = 1 << 30;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Memory {
    pub total: u64,
    /// What a new program could have without swapping.
    pub available: u64,
    pub swap_total: u64,
    pub swap_free: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Disk {
    /// The folder asked about.
    pub path: String,
    pub total: u64,
    pub free: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Load {
    pub cpus: usize,
    pub gpu_free: Option<u64>,
    /// None when it couldn't be read.
    pub cpu: Option<cpu::Cpu>,
    /// None when it couldn't be read.
    pub memory: Option<Memory>,
    /// One per folder asked about, less any that couldn't be read.
    pub disks: Vec<Disk>,
    pub heavy: turns::State,
}

/// `/proc/meminfo`'s lines, in kB.
#[cfg(any(target_os = "linux", test))]
fn parse_meminfo(text: &str) -> Option<Memory> {
    let field = |name: &str| -> Option<u64> {
        let line = text
            .lines()
            .find_map(|l| l.strip_prefix(name)?.strip_prefix(':'))?;
        Some(line.split_whitespace().next()?.parse::<u64>().ok()? * 1024)
    };
    Some(Memory {
        total: field("MemTotal")?,
        available: field("MemAvailable")?,
        swap_total: field("SwapTotal").unwrap_or(0),
        swap_free: field("SwapFree").unwrap_or(0),
    })
}

/// `sysctl hw.memsize kern.memorystatus_level`: the level is the percentage
/// of memory free, as `memory_pressure` says it. No swap is given: macOS adds
/// to its swap as it fills, so a full one says nothing, and the level already
/// counts what it would cost.
#[cfg(any(target_os = "macos", test))]
fn parse_sysctl(text: &str) -> Option<Memory> {
    let field = |name: &str| {
        text.lines()
            .find_map(|l| l.strip_prefix(name)?.strip_prefix(':').map(str::trim))
    };
    let total: u64 = field("hw.memsize")?.parse().ok()?;
    let level: u64 = field("kern.memorystatus_level")?.parse().ok()?;
    Some(Memory {
        total,
        available: total / 100 * level.min(100),
        swap_total: 0,
        swap_free: 0,
    })
}

#[cfg(target_os = "macos")]
pub fn memory() -> Option<Memory> {
    let out = Command::new("/usr/sbin/sysctl")
        .args(["hw.memsize", "kern.memorystatus_level"])
        .output()
        .ok()?;
    parse_sysctl(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(not(target_os = "macos"))]
pub fn memory() -> Option<Memory> {
    #[cfg(target_os = "linux")]
    return parse_meminfo(&std::fs::read_to_string("/proc/meminfo").ok()?);
    #[cfg(not(target_os = "linux"))]
    None
}

/// `df -Pk <path>`: a heading, then `device blocks used available use% mount`.
/// The device may hold spaces, so it's read from the percentage back.
fn parse_df(text: &str, path: &str) -> Option<Disk> {
    let fields: Vec<&str> = text.lines().nth(1)?.split_whitespace().collect();
    let at = fields.iter().position(|f| {
        f.strip_suffix('%')
            .is_some_and(|n| n.parse::<u32>().is_ok())
    })?;
    let kb = |i: usize| fields.get(i)?.parse::<u64>().ok();
    let free = kb(at.checked_sub(1)?)?;
    let used = kb(at.checked_sub(2)?)?;
    Some(Disk {
        path: path.to_string(),
        // What's kept for root isn't yours to fill: used and available are.
        total: (used + free) * 1024,
        free: free * 1024,
    })
}

/// The disk `path` is on.
pub fn disk(path: &str) -> Option<Disk> {
    if !path.starts_with('/') {
        return None;
    }
    let out = Command::new("df").args(["-Pk", path]).output().ok()?;
    parse_df(&String::from_utf8_lossy(&out.stdout), path)
}

pub fn cpus() -> usize {
    std::thread::available_parallelism().map_or(1, usize::from)
}

fn read(paths: &[String]) -> Load {
    Load {
        cpus: cpus(),
        gpu_free: gpu::free(),
        cpu: cpu::cpu(),
        memory: memory(),
        disks: paths.iter().filter_map(|p| disk(p)).collect(),
        heavy: turns::state(&turns::dir()),
    }
}

/// This machine's load, with the disks `folders` are on.
#[tauri::command]
pub async fn machine_load(folders: Vec<String>) -> Result<Load, String> {
    tauri::async_runtime::spawn_blocking(move || read(&folders))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_memory_is_what_a_new_program_could_have_not_what_is_unused() {
        let m = parse_meminfo("MemTotal:       32768000 kB\nMemFree:          512000 kB\nMemAvailable:   13631488 kB\nSwapCached: 4 kB\nSwapTotal:       7340032 kB\nSwapFree:            580 kB\n").unwrap();
        assert_eq!(m.total, 32_768_000 * 1024);
        assert_eq!(m.available, 13 * GB);
        assert_eq!((m.swap_total, m.swap_free), (7 * GB, 580 * 1024));
        assert_eq!(parse_meminfo("MemFree: 1 kB\n"), None);
    }

    #[test]
    fn mac_memory_is_read_from_the_pressure_level() {
        let m = parse_sysctl("hw.memsize: 17179869184\nkern.memorystatus_level: 41\n").unwrap();
        assert_eq!(m.total, 16 * GB);
        assert_eq!(m.available, 17_179_869_184 / 100 * 41);
        assert_eq!((m.swap_total, m.swap_free), (0, 0));
        assert_eq!(parse_sysctl("hw.memsize: 1\n"), None);
    }

    #[test]
    fn a_disk_is_read_past_a_device_name_with_spaces() {
        let d = parse_df("Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/nvme0n1p3 536870912 400000000 100000000 81% /data\n", "/data/x").unwrap();
        assert_eq!(d.path, "/data/x");
        assert_eq!((d.total, d.free), (500_000_000 * 1024, 100_000_000 * 1024));
        let d = parse_df("Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on\nmap auto home 10 4 6 40% 1 2 0% /System/Volumes/My Disk\n", "/x").unwrap();
        assert_eq!((d.total, d.free), (10 * 1024, 6 * 1024));
        assert_eq!(
            parse_df("df: /nope: No such file or directory\n", "/nope"),
            None
        );
    }

    #[test]
    fn this_machine_can_be_read() {
        let l = read(&["/".into(), "/no/such/folder".into(), "rel".into()]);
        assert!(l.cpus > 0);
        let m = l.memory.unwrap();
        assert!(m.total > m.available && m.available > 0, "{m:?}");
        assert_eq!(
            l.disks.iter().map(|d| d.path.as_str()).collect::<Vec<_>>(),
            ["/"]
        );
        assert!(l.disks[0].total >= l.disks[0].free);
    }
}
