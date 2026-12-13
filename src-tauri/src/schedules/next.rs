//! When a scheduled task runs (S93): its four kinds of schedule, read in the
//! machine's own time zone with its daylight-saving changes, and what the
//! holder of the lease does with a run that fell due while nothing held it.
//! Pure: the clock and the zone are passed in, so the tests fix both.

use chrono::{Datelike, Days, Duration, MappedLocalTime, NaiveDate, Offset, TimeZone, Weekday};
use serde::{Deserialize, Serialize};

pub const HOUR: i64 = 3_600_000;
/// A run missed by up to this much still runs, once, when a holder comes up.
pub const GRACE_MS: i64 = 12 * HOUR;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Schedule {
    /// Every day at `hour:minute`.
    Daily { hour: u32, minute: u32 },
    /// Monday to Friday at `hour:minute`.
    Weekdays { hour: u32, minute: u32 },
    /// Every `every` hours from `from` (ms), whatever the wall clock does.
    Hours { every: u32, from: i64 },
    /// One `day` a week (0 Sunday to 6 Saturday) at `hour:minute`.
    Weekly { day: u32, hour: u32, minute: u32 },
}

impl Schedule {
    /// Why it can't be saved, if it can't.
    pub fn check(&self) -> Result<(), String> {
        let clock = |hour: u32, minute: u32| {
            if hour < 24 && minute < 60 {
                Ok(())
            } else {
                Err(format!("{hour}:{minute:02} isn't a time of day."))
            }
        };
        match *self {
            Schedule::Daily { hour, minute } | Schedule::Weekdays { hour, minute } => {
                clock(hour, minute)
            }
            Schedule::Weekly { day, hour, minute } if day < 7 => clock(hour, minute),
            Schedule::Weekly { .. } => Err("Pick a day of the week.".into()),
            Schedule::Hours { every, .. } if (1..=168).contains(&every) => Ok(()),
            Schedule::Hours { .. } => Err("Every 1 to 168 hours.".into()),
        }
    }

    /// The time it runs on `date`, if it runs that day (the day kinds only).
    fn time_on(&self, date: NaiveDate) -> Option<(u32, u32)> {
        let weekday = date.weekday();
        match *self {
            Schedule::Daily { hour, minute } => Some((hour, minute)),
            Schedule::Weekdays { hour, minute } => {
                (!matches!(weekday, Weekday::Sat | Weekday::Sun)).then_some((hour, minute))
            }
            Schedule::Weekly { day, hour, minute } => {
                (weekday.num_days_from_sunday() == day).then_some((hour, minute))
            }
            Schedule::Hours { .. } => None,
        }
    }
}

fn local_date<Tz: TimeZone>(tz: &Tz, ms: i64) -> Option<NaiveDate> {
    Some(
        chrono::DateTime::from_timestamp_millis(ms)?
            .with_timezone(tz)
            .date_naive(),
    )
}

/// `hour:minute` on `date` in `tz`, ms. A time the clocks pass twice (the
/// autumn change) runs the first time; one they skip (spring) runs as far
/// past the gap as it was into it, so 2:30 on the night clocks jump from 2
/// to 3 runs at 3:30. Both as RFC 5545 has it, and Orca does.
fn at_local<Tz: TimeZone>(tz: &Tz, date: NaiveDate, hour: u32, minute: u32) -> Option<i64> {
    let naive = date.and_hms_opt(hour, minute, 0)?;
    match tz.from_local_datetime(&naive) {
        MappedLocalTime::Single(t) => Some(t.timestamp_millis()),
        MappedLocalTime::Ambiguous(first, _) => Some(first.timestamp_millis()),
        MappedLocalTime::None => {
            let before = tz
                .offset_from_utc_datetime(&(naive - Duration::days(1)))
                .fix();
            let utc = naive - Duration::seconds(before.local_minus_utc() as i64);
            Some(utc.and_utc().timestamp_millis())
        }
    }
}

/// The first run strictly after `after`.
pub fn next_after<Tz: TimeZone>(s: &Schedule, tz: &Tz, after: i64) -> Option<i64> {
    if let Schedule::Hours { every, from } = *s {
        let step = every.max(1) as i64 * HOUR;
        if after < from {
            return Some(from);
        }
        return Some(from + ((after - from) / step + 1) * step);
    }
    // From the day before (a zone ahead of the clock's date), a week and a bit.
    let start = local_date(tz, after)?.pred_opt()?;
    (0..10)
        .filter_map(|i| start.checked_add_days(Days::new(i)))
        .filter_map(|d| s.time_on(d).and_then(|(h, m)| at_local(tz, d, h, m)))
        .find(|&t| t > after)
}

/// The last run at or before `at`.
pub fn last_at_or_before<Tz: TimeZone>(s: &Schedule, tz: &Tz, at: i64) -> Option<i64> {
    if let Schedule::Hours { every, from } = *s {
        let step = every.max(1) as i64 * HOUR;
        return (at >= from).then(|| from + (at - from) / step * step);
    }
    let end = local_date(tz, at)?.succ_opt()?;
    (0..10)
        .filter_map(|i| end.checked_sub_days(Days::new(i)))
        .filter_map(|d| s.time_on(d).and_then(|(h, m)| at_local(tz, d, h, m)))
        .find(|&t| t <= at)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// Nothing due yet.
    Wait,
    /// Run the one due at `due` now; `passed` earlier ones went by unrun.
    Run { due: i64, next: i64, passed: u32 },
    /// The latest one due is over GRACE_MS old: log it as missed (with the
    /// `passed` before it) and wait for `next`.
    Missed { due: i64, next: i64, passed: u32 },
}

/// What the holder does at `now` with a task whose next run was `next_run`.
/// However many fell due meanwhile, at most one runs: the latest, if it's
/// within GRACE_MS.
pub fn step<Tz: TimeZone>(s: &Schedule, tz: &Tz, next_run: i64, now: i64) -> Step {
    if now < next_run {
        return Step::Wait;
    }
    let due = last_at_or_before(s, tz, now)
        .unwrap_or(next_run)
        .max(next_run);
    let next = next_after(s, tz, now).unwrap_or(i64::MAX);
    let mut passed = 0;
    let mut t = next_run;
    while t < due && passed < 10_000 {
        passed += 1;
        match next_after(s, tz, t) {
            Some(n) => t = n,
            None => break,
        }
    }
    if now - due <= GRACE_MS {
        Step::Run { due, next, passed }
    } else {
        Step::Missed { due, next, passed }
    }
}

/// The run's thread: "<task> · Dec 13", with the time too for the hourly
/// kind, which runs more than once a day.
pub fn thread_name<Tz: TimeZone>(name: &str, s: &Schedule, tz: &Tz, due: i64) -> String
where
    Tz::Offset: std::fmt::Display,
{
    let Some(t) = chrono::DateTime::from_timestamp_millis(due) else {
        return name.to_string();
    };
    let t = t.with_timezone(tz);
    let when = match s {
        Schedule::Hours { .. } => t.format("%b %-d %H:%M"),
        _ => t.format("%b %-d"),
    };
    format!("{name} · {when}")
}
