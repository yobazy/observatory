//! How busy a machine's processors are, all of them together: the share of
//! their time spent working since the last look, and how much is asking for
//! them. The share stops at 100%; the second says by how much it's past that.

use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Cpu {
    /// Of every core's time, the share spent working: 0 to 1.
    pub used: f64,
    /// What was running or waiting for a core, averaged over a minute.
    pub load: f64,
}

/// Time since the machine started, over all its cores.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Ticks {
    busy: u64,
    idle: u64,
}

struct Look {
    at: Instant,
    ticks: Ticks,
    used: f64,
}

/// The last look, so the next one covers the time between. Several windows
/// and machines ask: those close together get the same answer.
static LAST: Mutex<Option<Look>> = Mutex::new(None);
const SAME: Duration = Duration::from_secs(2);
/// A look older than this says nothing of now: take two, `PAUSE` apart.
const OLD: Duration = Duration::from_secs(45);
const PAUSE: Duration = Duration::from_millis(500);

/// `/proc/stat`'s first line: user, nice, system, idle, iowait, irq, softirq,
/// steal, then guest time, which user already counts.
#[cfg(any(target_os = "linux", test))]
fn parse_stat(text: &str) -> Option<Ticks> {
    let line = text.lines().find_map(|l| l.strip_prefix("cpu "))?;
    let n: Vec<u64> = line
        .split_whitespace()
        .take(8)
        .map(|f| f.parse().ok())
        .collect::<Option<_>>()?;
    let idle = n.get(3)? + n.get(4).unwrap_or(&0);
    Some(Ticks {
        busy: n.iter().sum::<u64>() - idle,
        idle,
    })
}

#[cfg(target_os = "linux")]
fn ticks() -> Option<Ticks> {
    parse_stat(&std::fs::read_to_string("/proc/stat").ok()?)
}

#[cfg(target_os = "macos")]
fn ticks() -> Option<Ticks> {
    extern "C" {
        fn mach_host_self() -> u32;
        fn host_statistics(host: u32, flavor: i32, info: *mut u32, count: *mut u32) -> i32;
    }
    // Each call to it takes another reference to the port: one is enough.
    static HOST: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    const HOST_CPU_LOAD_INFO: i32 = 3;
    // User, system, idle, nice.
    let mut info = [0u32; 4];
    let mut count = info.len() as u32;
    // SAFETY: `info` holds the four counters this flavor writes, and `count`
    // says so.
    let result = unsafe {
        let host = *HOST.get_or_init(|| mach_host_self());
        host_statistics(host, HOST_CPU_LOAD_INFO, info.as_mut_ptr(), &mut count)
    };
    (result == 0).then(|| Ticks {
        busy: u64::from(info[0]) + u64::from(info[1]) + u64::from(info[3]),
        idle: u64::from(info[2]),
    })
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn ticks() -> Option<Ticks> {
    None
}

/// None when no time passed, or the counters started over (macOS's wrap).
fn share(from: Ticks, to: Ticks) -> Option<f64> {
    let busy = to.busy.checked_sub(from.busy)?;
    let idle = to.idle.checked_sub(from.idle)?;
    (busy + idle > 0).then(|| busy as f64 / (busy + idle) as f64)
}

fn load_average() -> Option<f64> {
    extern "C" {
        fn getloadavg(averages: *mut f64, count: i32) -> i32;
    }
    let mut one = 0f64;
    // SAFETY: asks for one average, and gives room for one.
    (unsafe { getloadavg(&mut one, 1) } == 1).then_some(one)
}

/// How busy the cores are now. Takes half a second the first time.
pub fn cpu() -> Option<Cpu> {
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    let since = last
        .as_ref()
        .map(|l| (l.at.elapsed(), l.ticks, l.used))
        .filter(|(age, ..)| *age < OLD);
    let used = match since {
        Some((age, _, used)) if age < SAME => used,
        _ => {
            let measured = since.and_then(|(_, from, _)| {
                let to = ticks()?;
                Some((to, share(from, to)?))
            });
            let (ticks, used) = match measured {
                Some(m) => m,
                None => {
                    let from = ticks()?;
                    std::thread::sleep(PAUSE);
                    let to = ticks()?;
                    (to, share(from, to)?)
                }
            };
            *last = Some(Look {
                at: Instant::now(),
                ticks,
                used,
            });
            used
        }
    };
    Some(Cpu {
        used,
        load: load_average()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waiting_for_a_disk_is_idle_and_guest_time_is_counted_once() {
        let text = "cpu  100 20 30 800 50 0 5 5 60 7\ncpu0 1 1 1 1 1 1 1 1 1 1\n";
        assert_eq!(
            parse_stat(text),
            Some(Ticks {
                busy: 160,
                idle: 850
            })
        );
        assert_eq!(parse_stat("cpu0 1 2 3 4\n"), None);
        assert_eq!(parse_stat("cpu  1 2 x 4\n"), None);
        assert_eq!(parse_stat("cpu  1 2\n"), None);
    }

    #[test]
    fn the_share_is_of_the_time_between_two_looks() {
        let at = |busy, idle| Ticks { busy, idle };
        assert_eq!(share(at(100, 1000), at(175, 1025)), Some(0.75));
        assert_eq!(share(at(100, 1000), at(100, 1000)), None);
        // macOS's counters wrap.
        assert_eq!(share(at(4_294_967_000, 9), at(12, 10)), None);
    }

    #[test]
    fn this_machine_can_be_read() {
        let c = cpu().unwrap();
        assert!((0.0..=1.0).contains(&c.used) && c.load >= 0.0, "{c:?}");
        // A second one straight after is the same look.
        assert_eq!(cpu().unwrap().used, c.used);
    }
}
