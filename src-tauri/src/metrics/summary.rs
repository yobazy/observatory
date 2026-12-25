//! What a window of events adds up to: the Metrics view's numbers and the
//! report's (report.rs), counted once here so the two agree.

use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// One event as kept (mod.rs's `clean`).
#[derive(Clone, Debug, Default, Deserialize)]
struct Ev {
    t: i64,
    app: String,
    #[serde(default)]
    v: Option<String>,
    sid: String,
    #[serde(default)]
    m: Option<String>,
    k: String,
    n: String,
    #[serde(default)]
    ms: Option<i64>,
    #[serde(default)]
    ok: Option<bool>,
    #[serde(default)]
    step: Option<String>,
    #[serde(default)]
    via: Option<String>,
    #[serde(default)]
    from: Option<String>,
    #[serde(default)]
    kind: Option<String>,
}

/// An action that failed and was tried again within this long counts as retried.
const RETRY_MS: i64 = 5 * 60_000;
/// A Start up to this long after New task closed still counts as its own.
const START_GRACE_MS: i64 = 5_000;
/// Kept for a view of the desktop app's Home that's gone (S192): left out, or
/// your time deciding would rank among the slowest things the app does.
const RETIRED: [&str; 10] = [
    "home.review",
    "home.first_pick",
    "home.sent",
    "home.waited",
    "home.context",
    "home.later",
    "home.return",
    "home.preview_missing",
    "home.send",
    "home.resume_open",
];
const OPENED_GRACE_MS: i64 = 120_000;
const ANSWER_WITHIN_MS: i64 = 30 * 60_000;
/// How many of the screens an error happens on are named.
const ERROR_SCREENS: usize = 3;

pub use super::rows::*;

/// The lower median: the middle one, or the lower of the middle two.
pub fn median(sorted: &[i64]) -> Option<i64> {
    (!sorted.is_empty()).then(|| sorted[(sorted.len() - 1) / 2])
}

/// The 90th percentile, nearest rank.
pub fn p90(sorted: &[i64]) -> Option<i64> {
    (!sorted.is_empty()).then(|| {
        let rank = (sorted.len() * 9).div_ceil(10);
        sorted[rank.max(1) - 1]
    })
}

fn sorted(mut v: Vec<i64>) -> Vec<i64> {
    v.sort_unstable();
    v
}

/// Count by key, keeping each key's rows.
fn group<'a, K: Ord>(
    evs: impl Iterator<Item = &'a Ev>,
    key: impl Fn(&Ev) -> K,
) -> BTreeMap<K, Vec<&'a Ev>> {
    let mut out: BTreeMap<K, Vec<&Ev>> = BTreeMap::new();
    for e in evs {
        out.entry(key(e)).or_default().push(e);
    }
    out
}

/// Whether `sid` has an event `k`/`n` (that passes `pass`) between `from` and `to`.
fn any_in(
    evs: &[Ev],
    sid: &str,
    k: &str,
    n: &str,
    from: i64,
    to: i64,
    pass: impl Fn(&Ev) -> bool,
) -> bool {
    evs.iter()
        .any(|e| e.sid == sid && e.k == k && e.n == n && e.t >= from && e.t <= to && pass(e))
}

/// Visits of a screen: (sid, start, end).
fn visits<'a>(evs: &'a [Ev], screen: &'a str) -> impl Iterator<Item = (&'a str, i64, i64)> + 'a {
    evs.iter()
        .filter(move |e| e.k == "screen" && e.n == screen)
        .map(|e| (e.sid.as_str(), e.t - e.ms.unwrap_or(0), e.t))
}

/// Each visit with how far past its end something may still count for it:
/// `grace`, but never into the next visit to the same screen in that
/// session, so a Start after a New task left unfinished counts only for the
/// one it was made from.
fn windows<'a>(evs: &'a [Ev], screen: &'a str, grace: i64) -> Vec<(&'a str, i64, i64)> {
    let all: Vec<_> = visits(evs, screen).collect();
    all.iter()
        .map(|&(sid, s, e)| {
            let next = all
                .iter()
                .filter(|&&(o, os, _)| o == sid && os > s)
                .map(|&(_, os, _)| os - 1)
                .min()
                .unwrap_or(i64::MAX);
            (sid, s, (e + grace).min(next))
        })
        .collect()
}

/// Visits of `screen` that ended in `action` going through.
fn finished(evs: &[Ev], screen: &str, action: &str) -> (usize, usize) {
    let all = windows(evs, screen, START_GRACE_MS);
    let done = all
        .iter()
        .filter(|(sid, s, to)| any_in(evs, sid, "action", action, *s, *to, |x| x.ok == Some(true)))
        .count();
    (all.len(), done)
}

fn by_count<T>(v: &mut [T], count: impl Fn(&T) -> usize) {
    // Stable: ties keep the key order they were grouped in.
    v.sort_by_key(|x| std::cmp::Reverse(count(x)));
}

pub fn summarize(
    raw: &[Value],
    days: i64,
    since: i64,
    until: i64,
    app: Option<&str>,
    machine: Option<&str>,
) -> Summary {
    let mut evs: Vec<Ev> = raw
        .iter()
        .filter_map(|v| serde_json::from_value::<Ev>(v.clone()).ok())
        .filter(|e| e.t >= since && e.t <= until)
        .filter(|e| e.app != "desktop" || !RETIRED.contains(&e.n.as_str()))
        .filter(|e| app.is_none_or(|a| e.app == a))
        .filter(|e| machine.is_none_or(|m| e.m.as_deref() == Some(m)))
        .collect();
    evs.sort_by_key(|e| e.t);
    let sessions = |rows: &[&Ev]| rows.iter().map(|e| &e.sid).collect::<BTreeSet<_>>().len();
    let all: Vec<&Ev> = evs.iter().collect();

    let mut apps: Vec<AppRow> = group(evs.iter(), |e| (e.app.clone(), e.m.clone()))
        .into_iter()
        .map(|((app, machine), rows)| AppRow {
            app,
            machine,
            events: rows.len(),
            sessions: sessions(&rows),
        })
        .collect();
    by_count(&mut apps, |a| a.events);

    let mut daily = Vec::new();
    if let (Some(first), Some(last)) = (
        chrono::DateTime::from_timestamp_millis(since).map(|d| d.date_naive()),
        chrono::DateTime::from_timestamp_millis(until).map(|d| d.date_naive()),
    ) {
        let mut day = first;
        while day <= last {
            let label = day.format("%Y-%m-%d").to_string();
            let count = |a: &str| {
                evs.iter()
                    .filter(|e| e.app == a && super::day_of(e.t) == label)
                    .count()
            };
            daily.push(DayRow {
                desktop: count("desktop"),
                web: count("web"),
                phone: count("phone"),
                day: label,
            });
            day = match day.succ_opt() {
                Some(d) => d,
                None => break,
            };
        }
    }

    let actions = || evs.iter().filter(|e| e.k == "action");
    let mut workflows: Vec<Workflow> = group(actions(), |e| (e.app.clone(), e.n.clone()))
        .into_iter()
        .map(|((app, name), rows)| Workflow {
            app,
            name,
            count: rows.len(),
            failed: rows.iter().filter(|e| e.ok == Some(false)).count(),
        })
        .collect();
    by_count(&mut workflows, |w| w.count);
    workflows.truncate(20);

    // New task → started → thread opened, by each visit to New task.
    let nt = windows(&evs, "new_task", START_GRACE_MS);
    let long = windows(&evs, "new_task", OPENED_GRACE_MS);
    let started: Vec<usize> = (0..nt.len())
        .filter(|&i| {
            let (sid, s, to) = nt[i];
            any_in(&evs, sid, "action", "task.start", s, to, |x| {
                x.ok == Some(true)
            })
        })
        .collect();
    let opened = started
        .iter()
        .filter(|&&i| {
            let (sid, s, to) = long[i];
            any_in(&evs, sid, "timing", "task.opened", s, to, |_| true)
        })
        .count();
    // Needs you opened → answered.
    let opens: Vec<&Ev> = actions().filter(|e| e.n == "needs_you.open").collect();
    let answered = opens
        .iter()
        .filter(|o| {
            any_in(
                &evs,
                &o.sid,
                "timing",
                "needs_you.answered",
                o.t,
                o.t + ANSWER_WITHIN_MS,
                |_| true,
            )
        })
        .count();
    let step = |name: &str, count| Step {
        name: name.into(),
        count,
    };
    let funnels = vec![
        Funnel {
            name: "new_task".into(),
            steps: vec![
                step("opened", nt.len()),
                step("started", started.len()),
                step("thread_opened", opened),
            ],
        },
        Funnel {
            name: "needs_you".into(),
            steps: vec![step("opened", opens.len()), step("answered", answered)],
        },
    ];

    let timed = |n: &'static str| evs.iter().filter(move |e| e.k == "timing" && e.n == n);
    let answers = sorted(timed("needs_you.answered").filter_map(|e| e.ms).collect());
    let mut by_via: Vec<Via> = group(timed("needs_you.answered"), |e| {
        e.via.clone().unwrap_or_else(|| "unknown".into())
    })
    .into_iter()
    .map(|(via, rows)| Via {
        via,
        count: rows.len(),
        median_ms: median(&sorted(rows.iter().filter_map(|e| e.ms).collect())),
    })
    .collect();
    by_count(&mut by_via, |v| v.count);
    let answer = Answer {
        count: answers.len(),
        median_ms: median(&answers),
        p90_ms: p90(&answers),
        by_via,
    };

    let mut timings: Vec<Timing> = group(evs.iter().filter(|e| e.k == "timing"), |e| {
        (e.app.clone(), e.n.clone())
    })
    .into_iter()
    .map(|((app, name), rows)| {
        let ms = sorted(rows.iter().filter_map(|e| e.ms).collect());
        Timing {
            app,
            name,
            count: rows.len(),
            median_ms: median(&ms),
            p90_ms: p90(&ms),
        }
    })
    .collect();
    by_count(&mut timings, |t| t.count);
    let mut slowest: Vec<Slow> = timings
        .iter()
        .filter_map(|t| {
            t.median_ms.map(|m| Slow {
                app: t.app.clone(),
                name: t.name.clone(),
                median_ms: m,
                count: t.count,
            })
        })
        .collect();
    slowest.sort_by_key(|s| std::cmp::Reverse(s.median_ms));
    slowest.truncate(10);

    let mut screens: Vec<Screen> = group(evs.iter().filter(|e| e.k == "screen"), |e| {
        (e.app.clone(), e.n.clone())
    })
    .into_iter()
    .map(|((app, name), rows)| {
        let ms = sorted(rows.iter().filter_map(|e| e.ms).collect());
        Screen {
            app,
            name,
            opens: rows.len(),
            median_ms: median(&ms),
            total_ms: ms.iter().sum(),
        }
    })
    .collect();
    by_count(&mut screens, |s| s.opens);
    screens.truncate(30);

    let (ap_open, ap_done) = finished(&evs, "add_project", "project.add");
    let (pair_open, pair_done) = finished(&evs, "pair", "pair");
    let mut abandoned: Vec<Abandoned> = [
        ("new_task", nt.len(), started.len()),
        ("add_project", ap_open, ap_done),
        ("pair", pair_open, pair_done),
        ("needs_you", opens.len(), answered),
    ]
    .into_iter()
    .filter(|(_, o, _)| *o > 0)
    .map(|(path, opened, finished)| Abandoned {
        path: path.into(),
        opened,
        finished,
    })
    .collect();
    // Most abandoned first: by the share left, then by how many.
    abandoned.sort_by(|a, b| {
        let left = |x: &Abandoned| (x.opened - x.finished.min(x.opened)) as f64 / x.opened as f64;
        left(b).total_cmp(&left(a)).then(b.opened.cmp(&a.opened))
    });

    let mut fallbacks: Vec<Fallback> = group(actions().filter(|e| e.n == "terminal.open"), |e| {
        (
            e.app.clone(),
            e.from.clone().unwrap_or_else(|| "unknown".into()),
        )
    })
    .into_iter()
    .map(|((app, from), rows)| Fallback {
        app,
        from,
        count: rows.len(),
        waiting: rows
            .iter()
            .filter(|e| e.via.as_deref() == Some("waiting"))
            .count(),
    })
    .collect();
    by_count(&mut fallbacks, |f| f.count);

    let mut errors: Vec<ErrorRow> = group(evs.iter().filter(|e| e.k == "error"), |e| {
        (e.app.clone(), e.n.clone(), e.kind.clone())
    })
    .into_iter()
    .map(|((app, name, kind), rows)| {
        let newest = rows.iter().max_by_key(|e| e.t);
        let mut on: BTreeMap<&str, usize> = BTreeMap::new();
        for from in rows.iter().filter_map(|e| e.from.as_deref()) {
            *on.entry(from).or_default() += 1;
        }
        let mut screens: Vec<Step> = on
            .into_iter()
            .map(|(name, count)| Step {
                name: name.into(),
                count,
            })
            .collect();
        by_count(&mut screens, |s| s.count);
        screens.truncate(ERROR_SCREENS);
        ErrorRow {
            app,
            name,
            kind,
            count: rows.len(),
            last: newest.map_or(0, |e| e.t),
            version: newest.and_then(|e| e.v.clone()),
            screens,
        }
    })
    .collect();
    by_count(&mut errors, |e| e.count);

    let mut failed_steps: Vec<FailedStep> = group(
        actions().filter(|e| e.ok == Some(false) && e.step.is_some()),
        |e| {
            (
                e.app.clone(),
                e.n.clone(),
                e.step.clone().unwrap_or_default(),
            )
        },
    )
    .into_iter()
    .map(|((app, name, step), rows)| FailedStep {
        app,
        name,
        step,
        count: rows.len(),
        last: rows.iter().map(|e| e.t).max().unwrap_or(0),
    })
    .collect();
    by_count(&mut failed_steps, |f| f.count);

    let mut retried: BTreeMap<(String, String), usize> = BTreeMap::new();
    for f in actions().filter(|e| e.ok == Some(false)) {
        if evs.iter().any(|e| {
            e.k == "action" && e.sid == f.sid && e.n == f.n && e.t > f.t && e.t <= f.t + RETRY_MS
        }) {
            *retried.entry((f.app.clone(), f.n.clone())).or_default() += 1;
        }
    }
    let mut retries: Vec<Retry> = retried
        .into_iter()
        .map(|((app, name), count)| Retry { app, name, count })
        .collect();
    by_count(&mut retries, |r| r.count);

    let conns: Vec<&Ev> = evs
        .iter()
        .filter(|e| e.k == "conn" && e.n == "reconnect")
        .collect();
    let offline = sorted(conns.iter().filter_map(|e| e.ms).collect());
    let mut by_machine: Vec<MachineConn> = group(conns.iter().copied(), |e| {
        e.m.clone().unwrap_or_else(|| "unknown".into())
    })
    .into_iter()
    .map(|(machine, rows)| MachineConn {
        machine,
        count: rows.len(),
        offline_ms: rows.iter().filter_map(|e| e.ms).sum(),
    })
    .collect();
    by_count(&mut by_machine, |m| m.count);
    let reconnects = Reconnects {
        count: conns.len(),
        offline_ms: offline.iter().sum(),
        median_ms: median(&offline),
        by_machine,
    };

    Summary {
        days,
        since,
        until,
        source: "local".into(),
        hub_error: None,
        events: all.len(),
        sessions: sessions(&all),
        apps,
        daily,
        workflows,
        funnels,
        answer,
        timings,
        slowest,
        screens,
        abandoned,
        fallbacks,
        errors,
        failed_steps,
        retries,
        reconnects,
        tasks: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_797_033_600_000;

    #[test]
    fn a_view_that_is_gone_is_left_out_of_the_desktops_numbers_and_the_phones_stay() {
        let kept = |app: &str, k: &str, n: &str| json!({ "t": NOW, "app": app, "sid": "a1b2c3d4", "k": k, "n": n, "ms": 900_000, "ok": true });
        let s = summarize(
            &[
                kept("desktop", "timing", "home.first_pick"),
                kept("desktop", "action", "home.send"),
                kept("phone", "action", "home.send"),
            ],
            7,
            NOW - super::super::DAY_MS,
            NOW,
            None,
            None,
        );
        assert!(s.slowest.is_empty());
        let left: Vec<_> = s
            .workflows
            .iter()
            .map(|w| (w.app.as_str(), w.name.as_str()))
            .collect();
        assert_eq!(left, [("phone", "home.send")]);
    }
}
