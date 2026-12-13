//! Schedule math (next.rs) on fixed clocks, in zones that change their
//! clocks too. The runs themselves are in run_tests.rs.

use super::next::{last_at_or_before, next_after, step, thread_name, Schedule, Step, HOUR};
use super::run;
use chrono::{
    Datelike, Duration, FixedOffset, MappedLocalTime, NaiveDate, NaiveDateTime, TimeZone, Utc,
};
use std::path::PathBuf;

pub(super) fn utc(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> i64 {
    Utc.with_ymd_and_hms(y, mo, d, h, mi, 0)
        .unwrap()
        .timestamp_millis()
}

pub(super) fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "observatory-schedules-{name}-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// New York's rules, as a zone of its own: daylight time from the second
/// Sunday in March at 2:00 to the first Sunday in November at 2:00.
#[derive(Clone, Copy, Debug)]
pub(super) struct NewYork;

fn nth_sunday(year: i32, month: u32, n: u32) -> NaiveDate {
    let first = NaiveDate::from_ymd_opt(year, month, 1).unwrap();
    let to_sunday = (7 - first.weekday().num_days_from_sunday()) % 7;
    first + Duration::days((to_sunday + 7 * (n - 1)) as i64)
}

fn ny_offset(utc: &NaiveDateTime) -> FixedOffset {
    let starts = nth_sunday(utc.year(), 3, 2).and_hms_opt(7, 0, 0).unwrap();
    let ends = nth_sunday(utc.year(), 11, 1).and_hms_opt(6, 0, 0).unwrap();
    let hours = if *utc >= starts && *utc < ends {
        -4
    } else {
        -5
    };
    FixedOffset::east_opt(hours * 3600).unwrap()
}

impl TimeZone for NewYork {
    type Offset = FixedOffset;
    fn from_offset(_: &FixedOffset) -> NewYork {
        NewYork
    }
    fn offset_from_local_date(&self, local: &NaiveDate) -> MappedLocalTime<FixedOffset> {
        self.offset_from_local_datetime(&local.and_hms_opt(12, 0, 0).unwrap())
    }
    fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> MappedLocalTime<FixedOffset> {
        // The offsets under which this wall time is real, earliest instant first.
        let fits: Vec<FixedOffset> = [-4, -5]
            .iter()
            .map(|h| FixedOffset::east_opt(h * 3600).unwrap())
            .filter(|o| ny_offset(&(*local - Duration::seconds(o.local_minus_utc() as i64))) == *o)
            .collect();
        match fits[..] {
            [] => MappedLocalTime::None,
            [one] => MappedLocalTime::Single(one),
            [a, b, ..] => MappedLocalTime::Ambiguous(a, b),
        }
    }
    fn offset_from_utc_date(&self, utc: &NaiveDate) -> FixedOffset {
        ny_offset(&utc.and_hms_opt(0, 0, 0).unwrap())
    }
    fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> FixedOffset {
        ny_offset(utc)
    }
}

// ---- when the next run is ----

#[test]
fn every_day_at_rolls_over_midnight_to_the_next_day() {
    let s = Schedule::Daily {
        hour: 0,
        minute: 30,
    };
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 23, 50)),
        Some(utc(2026, 12, 14, 0, 30))
    );
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 0, 10)),
        Some(utc(2026, 12, 13, 0, 30))
    );
    // Strictly after: the run at 0:30 is followed by tomorrow's.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 0, 30)),
        Some(utc(2026, 12, 14, 0, 30))
    );
    // On the last day of the year.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 31, 23, 59)),
        Some(utc(2027, 1, 1, 0, 30))
    );
}

#[test]
fn a_weekday_rule_skips_the_weekend() {
    let s = Schedule::Weekdays { hour: 9, minute: 0 };
    // Friday the 11th after 9: Monday the 14th.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 11, 10, 0)),
        Some(utc(2026, 12, 14, 9, 0))
    );
    // Saturday and Sunday: Monday too.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 12, 8, 0)),
        Some(utc(2026, 12, 14, 9, 0))
    );
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 23, 0)),
        Some(utc(2026, 12, 14, 9, 0))
    );
    // Friday before 9: that day.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 11, 8, 59)),
        Some(utc(2026, 12, 11, 9, 0))
    );
    // The last one on a Monday morning was Friday's.
    assert_eq!(
        last_at_or_before(&s, &Utc, utc(2026, 12, 14, 8, 0)),
        Some(utc(2026, 12, 11, 9, 0))
    );
}

#[test]
fn weekly_runs_on_its_day_and_then_a_week_on() {
    let monday = Schedule::Weekly {
        day: 1,
        hour: 9,
        minute: 15,
    };
    assert_eq!(
        next_after(&monday, &Utc, utc(2026, 12, 13, 12, 0)),
        Some(utc(2026, 12, 14, 9, 15))
    );
    assert_eq!(
        next_after(&monday, &Utc, utc(2026, 12, 14, 9, 15)),
        Some(utc(2026, 12, 21, 9, 15))
    );
    let sunday = Schedule::Weekly {
        day: 0,
        hour: 18,
        minute: 0,
    };
    assert_eq!(
        next_after(&sunday, &Utc, utc(2026, 12, 14, 0, 0)),
        Some(utc(2026, 12, 20, 18, 0))
    );
}

#[test]
fn every_n_hours_counts_from_its_start_in_real_hours() {
    let from = utc(2026, 12, 13, 9, 0);
    let s = Schedule::Hours { every: 3, from };
    assert_eq!(next_after(&s, &Utc, from - 1), Some(from));
    assert_eq!(next_after(&s, &Utc, from), Some(from + 3 * HOUR));
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 14, 1, 0)),
        Some(utc(2026, 12, 14, 3, 0))
    );
    // Across the autumn change it stays three hours apart, so the wall
    // clock reads 0:00, 2:00 (the second 1:00 was an hour), 5:00.
    let from = utc(2026, 11, 1, 4, 0); // midnight in New York, daylight time
    let s = Schedule::Hours { every: 3, from };
    let second = next_after(&s, &NewYork, from).unwrap();
    assert_eq!(second, utc(2026, 11, 1, 7, 0));
    let wall = chrono::DateTime::from_timestamp_millis(second)
        .unwrap()
        .with_timezone(&NewYork);
    assert_eq!(wall.format("%H:%M").to_string(), "02:00");
}

#[test]
fn a_time_of_day_is_the_machines_own_wherever_it_is() {
    let s = Schedule::Daily { hour: 9, minute: 0 };
    let kolkata = FixedOffset::east_opt(5 * 3600 + 1800).unwrap();
    assert_eq!(
        next_after(&s, &kolkata, utc(2026, 12, 13, 0, 0)),
        Some(utc(2026, 12, 13, 3, 30))
    );
    // Late on the 13th in UTC is already the 14th in Kolkata, after 9.
    assert_eq!(
        next_after(&s, &kolkata, utc(2026, 12, 13, 22, 0)),
        Some(utc(2026, 12, 14, 3, 30))
    );
    // New York: five hours behind in December, four in July.
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 12, 13, 0, 0)),
        Some(utc(2026, 12, 13, 14, 0))
    );
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 7, 1, 0, 0)),
        Some(utc(2026, 7, 1, 13, 0))
    );
    // Evening in New York is the next day in UTC: still that evening's run.
    let late = Schedule::Daily {
        hour: 22,
        minute: 0,
    };
    assert_eq!(
        next_after(&late, &NewYork, utc(2026, 12, 13, 12, 0)),
        Some(utc(2026, 12, 14, 3, 0))
    );
}

#[test]
fn across_daylight_saving_a_skipped_time_runs_after_the_gap_and_a_doubled_one_runs_once() {
    // March 8th: 2:00 to 2:59 never happens. 2:30 runs at 3:30 daylight time.
    let s = Schedule::Daily {
        hour: 2,
        minute: 30,
    };
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 3, 8, 5, 0)),
        Some(utc(2026, 3, 8, 7, 30))
    );
    // The day after, 2:30 is 2:30 again, now an hour less behind UTC.
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 3, 8, 7, 30)),
        Some(utc(2026, 3, 9, 6, 30))
    );
    // November 1st: 1:00 to 1:59 happens twice. 1:30 runs the first time,
    // and the next is the 2nd's, not the repeat an hour later.
    let s = Schedule::Daily {
        hour: 1,
        minute: 30,
    };
    let first = next_after(&s, &NewYork, utc(2026, 11, 1, 4, 0)).unwrap();
    assert_eq!(first, utc(2026, 11, 1, 5, 30));
    assert_eq!(
        next_after(&s, &NewYork, first),
        Some(utc(2026, 11, 2, 6, 30))
    );
    // A weekday rule keeps its wall time across the change.
    let s = Schedule::Weekdays { hour: 9, minute: 0 };
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 3, 6, 15, 0)),
        Some(utc(2026, 3, 9, 13, 0))
    );
}

#[test]
fn a_run_missed_within_12_hours_runs_once_and_an_older_one_is_logged_missed() {
    let s = Schedule::Daily { hour: 9, minute: 0 };
    let due = utc(2026, 12, 13, 9, 0);
    assert_eq!(step(&s, &Utc, due, due - 1), Step::Wait);
    assert_eq!(
        step(&s, &Utc, due, utc(2026, 12, 13, 20, 59)),
        Step::Run {
            due,
            next: utc(2026, 12, 14, 9, 0),
            passed: 0
        }
    );
    // Twelve hours to the minute is still in time; a minute more isn't.
    assert_eq!(
        step(&s, &Utc, due, due + 12 * HOUR),
        Step::Run {
            due,
            next: utc(2026, 12, 14, 9, 0),
            passed: 0
        }
    );
    assert_eq!(
        step(&s, &Utc, due, due + 12 * HOUR + 60_000),
        Step::Missed {
            due,
            next: utc(2026, 12, 14, 9, 0),
            passed: 0
        }
    );
    // Away three days: the latest within 12 hours runs, once; three went by.
    assert_eq!(
        step(&s, &Utc, due, utc(2026, 12, 16, 10, 0)),
        Step::Run {
            due: utc(2026, 12, 16, 9, 0),
            next: utc(2026, 12, 17, 9, 0),
            passed: 3
        }
    );
    // Hourly, six hours down: one run, for the latest hour.
    let from = utc(2026, 12, 13, 0, 0);
    let hourly = Schedule::Hours { every: 1, from };
    assert_eq!(
        step(&hourly, &Utc, from, from + 6 * HOUR + 60_000),
        Step::Run {
            due: from + 6 * HOUR,
            next: from + 7 * HOUR,
            passed: 6
        }
    );
}

#[test]
fn a_runs_thread_is_named_for_the_task_and_its_day() {
    let s = Schedule::Daily { hour: 9, minute: 0 };
    assert_eq!(
        thread_name("Nightly triage", &s, &NewYork, utc(2026, 12, 13, 14, 0)),
        "Nightly triage · Dec 13"
    );
    let h = Schedule::Hours { every: 2, from: 0 };
    assert_eq!(
        thread_name("Check CI", &h, &Utc, utc(2026, 12, 13, 14, 0)),
        "Check CI · Dec 13 14:00"
    );
    assert_eq!(
        run::slug("Nightly triage: the backlog!"),
        "nightly-triage-the-backlog"
    );
    assert_eq!(run::slug("!!!"), "task");
}

#[test]
fn the_forms_weekly_schedule_counts_days_from_sunday() {
    // The form sends 0 for Sunday, as JavaScript's getDay does.
    let s: Schedule =
        serde_json::from_str(r#"{"kind":"weekly","day":0,"hour":8,"minute":0}"#).unwrap();
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 12, 9, 0)),
        Some(utc(2026, 12, 13, 8, 0))
    );
}
