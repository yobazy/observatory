//! When a project's main branch is synced (S87): 30 s after the app or a
//! serve starts, then every 15 minutes, on window focus at most every 5
//! minutes, right after a PR the app watches merges, and before New task
//! makes a worktree. The last try is kept in the store the app and a serve
//! share, so the two don't double up. Pure over the times, for the tests.

pub const MINUTE: i64 = 60_000;
/// After the process starts, before the first sync.
pub const START_DELAY_S: u64 = 30;
pub const TICK: i64 = 15 * MINUTE;

/// The tick, ms: TICK, or `OBSERVATORY_SYNC_TICK_S` for the sandbox to show
/// a tick without waiting a quarter of an hour. Never set otherwise.
pub fn tick() -> i64 {
    std::env::var("OBSERVATORY_SYNC_TICK_S")
        .ok()
        .and_then(|s| s.parse::<i64>().ok())
        .map_or(TICK, |s| s.max(10) * 1000)
}
pub const FOCUS: i64 = 5 * MINUTE;
/// New task in a row (Dispatch's batches) fetches once a minute at most.
pub const NEW_TASK: i64 = MINUTE;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trigger {
    Start,
    Tick,
    Focus,
    Merge,
    NewTask,
    /// Sync now, from the menu: always, even for a project that's off.
    Manual,
}

impl Trigger {
    pub fn parse(s: Option<&str>) -> Trigger {
        match s {
            Some("start") => Trigger::Start,
            Some("tick") => Trigger::Tick,
            Some("focus") => Trigger::Focus,
            Some("merge") => Trigger::Merge,
            Some("new-task") => Trigger::NewTask,
            _ => Trigger::Manual,
        }
    }
}

/// A project's own choice, on its card.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Default,
    On,
    Off,
}

impl Mode {
    pub fn parse(s: Option<&str>) -> Mode {
        match s {
            Some("on") => Mode::On,
            Some("off") => Mode::Off,
            _ => Mode::Default,
        }
    }
}

/// Is the project synced on its own: its own choice, else the machine's.
pub fn enabled(global: bool, mode: Mode) -> bool {
    match mode {
        Mode::On => true,
        Mode::Off => false,
        Mode::Default => global,
    }
}

/// Should `trigger` sync a project now, given whether it's on and when it
/// was last tried (by this process or another), with ticks `tick` apart.
pub fn due(trigger: Trigger, enabled: bool, last_tried: Option<i64>, now: i64, tick: i64) -> bool {
    if trigger == Trigger::Manual {
        return true;
    }
    if !enabled {
        return false;
    }
    let since = last_tried.map_or(i64::MAX, |t| now - t);
    match trigger {
        Trigger::Start | Trigger::Merge | Trigger::Manual => true,
        Trigger::Tick => since >= tick,
        Trigger::Focus => since >= FOCUS,
        Trigger::NewTask => since >= NEW_TASK,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: i64 = 1_797_156_000_000;

    #[test]
    fn focus_syncs_a_project_at_most_every_five_minutes() {
        assert!(due(Trigger::Focus, true, None, T0, TICK));
        assert!(!due(Trigger::Focus, true, Some(T0), T0 + FOCUS - 1, TICK));
        assert!(due(Trigger::Focus, true, Some(T0), T0 + FOCUS, TICK));
    }

    #[test]
    fn the_tick_syncs_fifteen_minutes_after_the_last_try() {
        assert!(due(Trigger::Tick, true, None, T0, TICK));
        assert!(!due(
            Trigger::Tick,
            true,
            Some(T0),
            T0 + 14 * MINUTE + 59_000,
            TICK
        ));
        assert!(due(Trigger::Tick, true, Some(T0), T0 + 15 * MINUTE, TICK));
    }

    #[test]
    fn start_and_a_merge_sync_at_once_and_new_task_once_a_minute() {
        assert!(due(Trigger::Start, true, Some(T0), T0 + 1_000, TICK));
        assert!(due(Trigger::Merge, true, Some(T0), T0 + 1_000, TICK));
        assert!(!due(Trigger::NewTask, true, Some(T0), T0 + 59_000, TICK));
        assert!(due(Trigger::NewTask, true, Some(T0), T0 + MINUTE, TICK));
    }

    #[test]
    fn only_sync_now_runs_for_a_project_thats_off() {
        for t in [
            Trigger::Start,
            Trigger::Tick,
            Trigger::Focus,
            Trigger::Merge,
            Trigger::NewTask,
        ] {
            assert!(!due(t, false, None, T0, TICK), "{t:?}");
        }
        assert!(due(Trigger::Manual, false, Some(T0), T0, TICK));
    }

    #[test]
    fn a_projects_own_choice_wins_over_the_machines() {
        assert!(enabled(true, Mode::Default));
        assert!(!enabled(false, Mode::Default));
        assert!(enabled(false, Mode::On));
        assert!(!enabled(true, Mode::Off));
        assert_eq!(Trigger::parse(Some("new-task")), Trigger::NewTask);
        assert_eq!(Trigger::parse(None), Trigger::Manual);
    }
}
