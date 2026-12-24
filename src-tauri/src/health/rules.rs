//! When to compact an idle thread, and when to continue one stopped at a
//! usage limit (S85), as Orca decides them
//! (structured-agent-session-idle-compaction.ts, the usage-limit continue).
//! Pure: every time is passed in, so the tests use fixed clocks.

use super::context::Usage;

pub const MINUTE: i64 = 60_000;
pub const ONE_HOUR: i64 = 60 * MINUTE;
/// Only a context this big is worth compacting before its cache goes.
pub const COMPACT_FROM: u64 = 200_000;
/// Too close to the cache's end to start: it would be cold by the time the
/// compaction's request went.
pub const LATEST_BEFORE_EXPIRY: i64 = 2 * MINUTE;
/// Nothing typed, sent or logged for this long: the apps' outboxes live in
/// the apps, so a quiet spell stands in for "nothing queued".
pub const QUIET: i64 = 5 * MINUTE;
/// After a limit resets, wait this long before continuing.
pub const CONTINUE_AFTER: i64 = MINUTE;
pub const CONTINUE_TEXT: &str = "Continue where you left off. Retry with the same models you were using, including for subagents.";

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Due {
    pub due_at: i64,
    pub expires_at: i64,
}

/// When a thread's prompt cache is 90% through its hour: only a one-hour
/// cache, from 200k tokens.
pub fn compaction_due(u: &Usage) -> Option<Due> {
    if !u.cache_1h || u.tokens < COMPACT_FROM {
        return None;
    }
    Some(Due {
        due_at: u.at + ONE_HOUR * 9 / 10,
        expires_at: u.at + ONE_HOUR,
    })
}

/// What its terminal shows at the bottom (screen.rs).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Screen {
    /// At its input box, with nothing typed in it.
    Idle,
    /// Something typed and not sent: never typed over.
    Draft,
    /// No input box found.
    Unknown,
}

/// The thread as it is now, for compacting it.
#[derive(Clone, Debug, Default)]
pub struct IdleFacts {
    /// Settings › Sessions › Compact idle Claude threads.
    pub enabled: bool,
    pub opted_out: bool,
    /// Claude Code's own auto-compact.
    pub auto_compact_on: bool,
    pub archived: bool,
    /// It has a live terminal (not reaped while idle).
    pub alive: bool,
    /// nebula's status: "finished", "running", "needs_feedback"…
    pub status: String,
    pub status_changed_at: i64,
    pub last_prompt_at: i64,
    pub last_logged_at: i64,
    /// Already sent for this cache.
    pub sent: bool,
    /// None until the terminal has been read, which is done last.
    pub screen: Option<Screen>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Verdict {
    /// Not yet; ask again on the next tick.
    Wait,
    /// Everything else says yes: read its terminal.
    Look,
    Send,
    /// Not for this cache (or this stop), and why.
    Skip(&'static str),
}

pub fn compaction_verdict(due: Option<Due>, f: &IdleFacts, now: i64) -> Verdict {
    let Some(due) = due else {
        return Verdict::Skip("no one-hour cache over 200k");
    };
    if f.sent {
        return Verdict::Skip("already compacted");
    }
    if now < due.due_at {
        return Verdict::Wait;
    }
    if now > due.expires_at - LATEST_BEFORE_EXPIRY {
        return Verdict::Skip("too late: the cache is about to go");
    }
    if !f.enabled || f.opted_out {
        return Verdict::Skip("off");
    }
    if f.archived {
        return Verdict::Skip("archived");
    }
    // A thread nebula put to sleep isn't woken for it: booting its CLI
    // changes its status (a phone buzzes "finished"), costs a resume, and
    // nebula let it go for a reason.
    if !f.alive {
        return Verdict::Skip("asleep");
    }
    if !f.auto_compact_on {
        return Verdict::Skip("Claude Code's auto-compact is off");
    }
    match f.status.as_str() {
        "finished" => {}
        "needs_feedback" => return Verdict::Skip("waiting on you"),
        _ => return Verdict::Wait,
    }
    let last = f
        .status_changed_at
        .max(f.last_prompt_at)
        .max(f.last_logged_at);
    if now - last < QUIET {
        return Verdict::Wait;
    }
    match f.screen {
        None => Verdict::Look,
        Some(Screen::Idle) => Verdict::Send,
        Some(Screen::Draft) => Verdict::Skip("something typed in its input"),
        Some(Screen::Unknown) => Verdict::Wait,
    }
}

/// The thread as it is now, for continuing it after a limit.
#[derive(Clone, Debug, Default)]
pub struct ContinueFacts {
    /// Settings › Sessions › Continue after a usage limit.
    pub enabled: bool,
    pub opted_out: bool,
    pub archived: bool,
    /// When it stopped at the limit, ms.
    pub stop_at: i64,
    /// The limit is still its last word.
    pub still_stopped: bool,
    pub last_prompt_at: i64,
    /// Already sent for this stop.
    pub sent: bool,
}

/// When to continue: a minute after the limit resets.
pub fn continue_at(reset_at: i64) -> i64 {
    reset_at + CONTINUE_AFTER
}

pub fn continue_verdict(f: &ContinueFacts, at: i64, now: i64) -> Verdict {
    if f.sent {
        return Verdict::Skip("sent");
    }
    if f.archived {
        return Verdict::Skip("archived");
    }
    if f.last_prompt_at > f.stop_at {
        return Verdict::Skip("you wrote to it since");
    }
    // Not nebula's status: Codex stays "running" at a limit for good.
    if !f.still_stopped {
        return Verdict::Skip("it moved on");
    }
    if !f.enabled {
        return Verdict::Skip("off");
    }
    if f.opted_out {
        return Verdict::Skip("off for this thread");
    }
    if now < at {
        return Verdict::Wait;
    }
    Verdict::Send
}

// ---- when a limit line says it resets ----

const MONTHS: [&str; 12] = [
    "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
];

/// How far a time zone is ahead of UTC at a moment, in ms. None for an
/// unknown zone (the local one is used then).
pub type ZoneOffset<'a> = &'a dyn Fn(Option<&str>, i64) -> Option<i64>;

fn digits(s: &str) -> (&str, &str) {
    let end = s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
    s.split_at(end)
}

fn unit_ms(word: &str) -> Option<i64> {
    let w = word.trim_end_matches(|c: char| !c.is_ascii_alphabetic());
    Some(match w {
        "d" | "day" | "days" => 86_400_000,
        "h" | "hr" | "hrs" | "hour" | "hours" => 3_600_000,
        "m" | "min" | "mins" | "minute" | "minutes" => 60_000,
        "s" | "sec" | "secs" | "second" | "seconds" => 1_000,
        _ => return None,
    })
}

/// "2 hours 5 minutes", "4d 21h", "3 days, 2 hours and 1 minute".
fn durations(s: &str) -> Option<i64> {
    let mut rest = s;
    let mut total = 0;
    loop {
        rest = rest.trim_start_matches([' ', ',']);
        rest = rest.strip_prefix("and ").unwrap_or(rest);
        let (n, after) = digits(rest);
        if n.is_empty() {
            break;
        }
        let after = after.trim_start();
        let word: String = after
            .chars()
            .take_while(|c| c.is_ascii_alphabetic())
            .collect();
        let Some(ms) = unit_ms(&word) else { break };
        total += n.parse::<i64>().ok()? * ms;
        rest = &after[word.len()..];
    }
    (total > 0).then_some(total)
}

/// "3pm", "3:05 pm", "9am": hour (0-23) and minute, and what's left.
fn clock(s: &str) -> Option<(u32, u32, &str)> {
    let (h, rest) = digits(s);
    let hour: u32 = h.parse().ok().filter(|h| (1..=12).contains(h))?;
    let (minute, rest) = match rest.strip_prefix(':') {
        Some(r) => {
            let (m, r) = digits(r);
            if m.len() != 2 {
                return None;
            }
            (m.parse::<u32>().ok().filter(|m| *m < 60)?, r)
        }
        None => (0, rest),
    };
    let rest = rest.trim_start();
    let pm = if rest.starts_with("pm") {
        true
    } else if rest.starts_with("am") {
        false
    } else {
        return None;
    };
    Some((hour % 12 + if pm { 12 } else { 0 }, minute, &rest[2..]))
}

/// "sep 30, 2026, ", "sep 30 at ", "dec 27th, 2026 " (Codex): month (0-11), day, year, and what's left.
fn date(s: &str) -> Option<(u32, u32, Option<i32>, &str)> {
    let month = MONTHS.iter().position(|m| s.starts_with(m))? as u32;
    let rest = s
        .trim_start_matches(|c: char| c.is_ascii_alphabetic())
        .trim_start();
    let (d, rest) = digits(rest);
    let day: u32 = d.parse().ok().filter(|d| (1..=31).contains(d))?;
    let rest = ["st", "nd", "rd", "th"]
        .iter()
        .find_map(|th| rest.strip_prefix(th))
        .unwrap_or(rest);
    let mut rest = rest.trim_start_matches(',').trim_start();
    let mut year = None;
    let (y, after) = digits(rest);
    if y.len() == 4 {
        year = y.parse().ok();
        rest = after.trim_start_matches(',').trim_start();
    }
    let rest = rest.strip_prefix("at ").unwrap_or(rest);
    Some((month, day, year, rest))
}

fn wall_ms(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> Option<i64> {
    Some(
        chrono::NaiveDate::from_ymd_opt(y, mo + 1, d)?
            .and_hms_opt(h, mi, 0)?
            .and_utc()
            .timestamp_millis(),
    )
}

/// The next time the clock in `zone` reads `hour:minute` after `now` (on
/// the given date, when there is one).
fn next_at(
    now: i64,
    (hour, minute): (u32, u32),
    on: Option<(u32, u32, Option<i32>)>,
    zone: Option<&str>,
    offset: ZoneOffset,
) -> Option<i64> {
    use chrono::Datelike;
    let off = offset(zone, now).or_else(|| offset(None, now)).unwrap_or(0);
    let wall_now = chrono::DateTime::from_timestamp_millis(now + off)?.naive_utc();
    let (y, mo, d) = match on {
        Some((mo, d, y)) => (y.unwrap_or(wall_now.year()), mo, d),
        None => (wall_now.year(), wall_now.month0(), wall_now.day()),
    };
    let mut at = wall_ms(y, mo, d, hour, minute)? - off;
    match on {
        None if at <= now => at += 86_400_000,
        Some((mo, d, None)) if at < now - 86_400_000 => {
            at = wall_ms(y + 1, mo, d, hour, minute)? - off;
        }
        _ => {}
    }
    Some(at)
}

/// When a limit line says the limit resets, in ms, or None when it doesn't
/// say. Claude's "usage limit reached|<unix time>", "resets 3pm
/// (America/New_York)", "resets Sep 30, 9am", "will reset at 3pm"; Codex's
/// "try again in 2 hours 5 minutes" and "try again at 3:05 PM". `seen_at`
/// is when the line was written: "in 2 hours" counts from then. Rust's twin
/// of src/nebula/resets.ts `parseReset`.
pub fn parse_reset(text: &str, seen_at: i64, offset: ZoneOffset) -> Option<i64> {
    // Lowercased byte for byte, so positions match the original's.
    let low = text.to_ascii_lowercase();
    if let Some(i) = low.find("limit reached|") {
        let (n, _) = digits(&low[i + 14..]);
        if (9..=11).contains(&n.len()) {
            return n.parse::<i64>().ok().map(|s| s * 1000);
        }
    }
    for key in ["try again", "resets", "reset", "available again"] {
        let mut from = 0;
        while let Some(i) = low[from..].find(key) {
            let start = from + i + key.len();
            from = start;
            let rest = low[start..].trim_start();
            if let Some(after_in) = rest.strip_prefix("in ") {
                if let Some(ms) = durations(after_in) {
                    return Some(seen_at + ms);
                }
                continue;
            }
            let rest = rest
                .strip_prefix("at ")
                .or_else(|| rest.strip_prefix("on "))
                .unwrap_or(rest);
            let (on, rest) = match date(rest) {
                Some((mo, d, y, r)) => (Some((mo, d, y)), r),
                None => (None, rest),
            };
            let Some((h, mi, after)) = clock(rest) else {
                continue;
            };
            // The zone in its own case: "(America/New_York)".
            let zone_at = low.len() - after.len();
            let zone = text[zone_at..]
                .trim_start()
                .strip_prefix('(')
                .and_then(|z| z.split_once(')'))
                .map(|(z, _)| z.trim())
                .filter(|z| !z.is_empty());
            return next_at(seen_at.max(0), (h, mi), on, zone, offset);
        }
    }
    None
}

/// The zone's offset as this machine's own `date` says it, for a zone name
/// Claude prints; the local offset for none.
pub fn system_offset(zone: Option<&str>, at: i64) -> Option<i64> {
    use chrono::Offset;
    let Some(zone) = zone else {
        let t = chrono::DateTime::from_timestamp_millis(at)?;
        let local = t.with_timezone(&chrono::Local);
        return Some(local.offset().fix().local_minus_utc() as i64 * 1000);
    };
    let ok = |c: char| c.is_ascii_alphanumeric() || "/_+-".contains(c);
    if zone.len() > 64 || !zone.chars().all(ok) {
        return None;
    }
    // An unknown zone reads as UTC: only a zone the machine knows.
    if !std::path::Path::new("/usr/share/zoneinfo")
        .join(zone)
        .is_file()
    {
        return None;
    }
    let out = std::process::Command::new("date")
        .arg("+%z")
        .env("TZ", zone)
        .output()
        .ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let (sign, hhmm) = match s.split_at_checked(1)? {
        ("+", r) => (1, r),
        ("-", r) => (-1, r),
        _ => return None,
    };
    if hhmm.len() != 4 {
        return None;
    }
    let h: i64 = hhmm[..2].parse().ok()?;
    let m: i64 = hhmm[2..].parse().ok()?;
    Some(sign * (h * 60 + m) * 60_000)
}
