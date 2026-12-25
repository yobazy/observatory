//! Linux's `ps` gives a process's CPU over its whole life: a build that just
//! began and a server busy for a minute last week read alike. So on Linux it's
//! worked out here instead, from the time each process has spent working
//! (`/proc/<pid>/stat`) between one scan and the next. A Mac's `ps` already
//! says how it's been lately.
use super::Row;
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// Scans closer together than this say the same: too short a time to go by.
const SAME: Duration = Duration::from_millis(900);
/// `/proc`'s clock, in ticks a second: 100 on every Linux there is.
const TICKS: f32 = 100.0;

/// A process, by its pid and when it started (a pid is used again).
type Key = (u32, String);

#[derive(Default)]
pub(super) struct Lately {
    last: Option<Instant>,
    spent: HashMap<Key, u64>,
    /// Empty until there are two scans to go by.
    cpu: Option<HashMap<Key, f32>>,
}

/// Ticks spent working, from a `/proc/<pid>/stat` line: user and system, the
/// 12th and 13th fields after the name, which is in brackets and may hold any
/// character, a bracket included.
fn spent_in(stat: &str) -> Option<u64> {
    let mut f = stat.rsplit_once(')')?.1.split_whitespace().skip(11);
    let user: u64 = f.next()?.parse().ok()?;
    let system: u64 = f.next()?.parse().ok()?;
    Some(user + system)
}

impl Lately {
    /// Put each row's CPU since the last scan in place of `ps`'s.
    pub fn apply(&mut self, rows: &mut [Row], now: Instant) {
        self.apply_from(rows, now, |pid| {
            spent_in(&std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?)
        });
    }

    fn apply_from(&mut self, rows: &mut [Row], now: Instant, read: impl Fn(u32) -> Option<u64>) {
        let gap = self.last.map(|at| now.saturating_duration_since(at));
        if gap.is_none_or(|g| g >= SAME) {
            let mut spent = HashMap::new();
            let mut cpu = HashMap::new();
            for r in rows.iter() {
                let Some(ticks) = read(r.pid) else { continue };
                let key = (r.pid, r.started.clone());
                if let Some(gap) = gap {
                    // One that began since is measured over its own life.
                    let (was, over) = match self.spent.get(&key) {
                        Some(was) => (*was, gap.as_secs_f32()),
                        None => (0, (r.elapsed as f32).max(1.0)),
                    };
                    cpu.insert(
                        key.clone(),
                        ticks.saturating_sub(was) as f32 / TICKS / over * 100.0,
                    );
                }
                spent.insert(key, ticks);
            }
            *self = Lately {
                last: Some(now),
                spent,
                cpu: gap.map(|_| cpu),
            };
        }
        let Some(cpu) = &self.cpu else { return };
        for r in rows {
            // One not there had already ended (the scan's own `ps`, for one),
            // and `ps` has it at a whole core for the instant it lived.
            r.cpu = cpu.get(&(r.pid, r.started.clone())).copied().unwrap_or(0.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(pid: u32, elapsed: u64, cpu: f32) -> Row {
        Row {
            pid,
            ppid: 1,
            cpu,
            rss_kb: 1,
            elapsed,
            started: "Tue Dec 22 09:01:02 2026".into(),
            paused: false,
            comm: "x".into(),
        }
    }

    #[test]
    fn reads_the_time_spent_past_a_name_with_brackets_and_spaces() {
        let stat = "42 (tmux: a) b) S 1 42 42 0 -1 4194560 10 20 30 40 150 25 7 9 20 0 1 0 99 1 1";
        assert_eq!(spent_in(stat), Some(175));
        assert_eq!(spent_in("42 (cut) S 1"), None);
    }

    #[test]
    fn cpu_is_what_was_spent_since_the_last_scan() {
        let start = Instant::now();
        let mut lately = Lately::default();
        // The first scan has nothing to go by: `ps`'s stands.
        let mut rows = vec![row(7, 90_000, 0.4)];
        lately.apply_from(&mut rows, start, |_| Some(1_000));
        assert_eq!(rows[0].cpu, 0.4);
        // Four seconds on, it worked for six: a core and a half. The new one
        // began two seconds ago and worked for one.
        // And one that ended before it could be read takes nothing.
        let mut rows = vec![row(7, 90_004, 0.4), row(8, 2, 0.0), row(9, 0, 99.0)];
        let later = start + Duration::from_secs(4);
        lately.apply_from(&mut rows, later, |pid| match pid {
            7 => Some(1_600),
            8 => Some(100),
            _ => None,
        });
        assert_eq!((rows[0].cpu, rows[1].cpu, rows[2].cpu), (150.0, 50.0, 0.0));
        // Asked again at once (another window): the same answer.
        let mut rows = vec![row(7, 90_004, 0.4)];
        lately.apply_from(&mut rows, later + Duration::from_millis(100), |_| {
            Some(9_999)
        });
        assert_eq!(rows[0].cpu, 150.0);
    }
}
