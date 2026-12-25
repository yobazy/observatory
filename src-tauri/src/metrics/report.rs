//! `observatory metrics [--days N]`: the summary (summary.rs) as markdown,
//! for an agent to read at the start of an improvement round. Counts and
//! medians only, as the events hold nothing else.

use super::summary::Summary;

const USAGE: &str = "Usage: observatory metrics [--days N]

  Prints what this machine's workflow metrics add up to over the last N days
  (1 to 90; default 7), as markdown: the top workflows, the funnels, the
  slowest and most-abandoned paths, terminal fallbacks, errors, reconnects
  and screens. The events are in the app's config folder, metrics/.";

/// 850ms, 12s, 1m 20s, 4m, 1h 5m.
pub fn duration(ms: i64) -> String {
    let ms = ms.max(0);
    if ms < 1_000 {
        return format!("{ms}ms");
    }
    let s = ms / 1_000;
    if s < 60 {
        return format!("{s}s");
    }
    let (m, s) = (s / 60, s % 60);
    if m < 60 {
        return if s == 0 {
            format!("{m}m")
        } else {
            format!("{m}m {s}s")
        };
    }
    let (h, m) = (m / 60, m % 60);
    if m == 0 {
        format!("{h}h")
    } else {
        format!("{h}h {m}m")
    }
}

fn opt(ms: Option<i64>) -> String {
    ms.map(duration).unwrap_or_else(|| "–".into())
}

fn pct(part: usize, whole: usize) -> String {
    if whole == 0 {
        String::new()
    } else {
        format!(
            " ({}%)",
            (part as f64 * 100.0 / whole as f64).round() as i64
        )
    }
}

fn table(out: &mut String, head: &[&str], rows: Vec<Vec<String>>) {
    if rows.is_empty() {
        out.push_str("None.\n");
        return;
    }
    out.push_str(&format!("| {} |\n", head.join(" | ")));
    out.push_str(&format!("|{}\n", "---|".repeat(head.len())));
    for r in rows {
        out.push_str(&format!("| {} |\n", r.join(" | ")));
    }
}

fn section(out: &mut String, title: &str) {
    out.push_str(&format!("\n## {title}\n\n"));
}

/// What `name` is called in a sentence: `new_task` → New task.
fn funnel_label(name: &str) -> String {
    match name {
        "new_task" => "New task".into(),
        "needs_you" => "Needs you".into(),
        other => other.replace('_', " "),
    }
}

/// What became of the tasks (S179).
fn tasks(out: &mut String, t: &super::tasks::Tasks) {
    section(out, "How tasks went");
    out.push_str(&format!(
        "{} merged, {} closed without merging, {} ended with no pull request, {} undone after merging.\n",
        t.merged, t.closed, t.no_pr, t.undone
    ));
    if t.merged == 0 {
        return;
    }
    let of = |n: usize, all: usize| format!("{n} of {all}{}", pct(n, all));
    out.push_str(&format!(
        "- Start to merge: median {}. Finished, waiting to merge: median {}.\n",
        opt(t.lead_ms),
        opt(t.sat_ms)
    ));
    out.push_str(&format!(
        "- Failed a review: {}. Failed a check: {}; {} runs again.\n",
        of(t.failed_review, t.reviewed),
        of(t.failed_checks, t.checked),
        t.reruns
    ));
    out.push_str(&format!(
        "- Of those watched from their start: waited on you {} (median {}), you wrote again once up for review {}, needed a nudge {}.\n\n",
        of(t.waited, t.watched),
        opt(t.wait_ms),
        of(t.back, t.watched),
        of(t.nudged, t.watched)
    ));
    let rows = t
        .agents
        .iter()
        .map(|a| {
            vec![
                a.agent.clone(),
                a.model.clone().unwrap_or_else(|| "–".into()),
                a.merged.to_string(),
                opt(a.lead_ms),
                of(a.failed_review, a.reviewed),
            ]
        })
        .collect();
    let head = [
        "Agent",
        "Model",
        "Merged",
        "Start to merge",
        "Failed a review",
    ];
    table(out, &head, rows);
}

/// How Home's questions went (S192).
fn home(out: &mut String, h: &super::home::Home) {
    section(out, "Home");
    let took = |t: &super::home::Took| {
        format!(
            "median {}, p90 {} (from {})",
            opt(t.median_ms),
            opt(t.p90_ms),
            t.count
        )
    };
    // One shown before these days can be answered in them.
    let inline = h.inline.min(h.reviews);
    out.push_str(&format!(
        "{inline} of {}{} answered without opening the thread; {} with it.\n",
        h.reviews,
        pct(inline, h.reviews),
        h.with_thread
    ));
    out.push_str(&format!(
        "- Your time on one, to the first pick: {}. Until it arrived: {}.\n- The rest of the time it waited: {}.\n",
        took(&h.first_pick),
        took(&h.sent),
        took(&h.waited)
    ));
    out.push_str(&format!(
        "- More context {}. Put off {}; back when due {}, early {}, because it changed {}.\n",
        h.context, h.later, h.returned_due, h.returned_early, h.returned_changed
    ));
    out.push_str(&format!(
        "- Previews missing {}. Sends that failed {} of {}{}.\n",
        h.missing,
        h.failed,
        h.sends,
        pct(h.failed, h.sends)
    ));
    out.push_str(&format!(
        "- Resume opened a preview {}, a thread {}: opened, which doesn't prove work went on.\n\n",
        h.resume_preview, h.resume_thread
    ));
    let rows = h
        .spans
        .iter()
        .map(|x| {
            let part = |t: &super::home::Took| format!("{} ({})", opt(t.median_ms), t.count);
            vec![
                super::day_of(x.until),
                x.reviews.to_string(),
                x.inline.to_string(),
                part(&x.first_pick),
                part(&x.sent),
            ]
        })
        .collect();
    let head = ["Up to", "Shown", "No thread", "First pick", "Arrived"];
    table(out, &head, rows);
}

pub fn markdown(s: &Summary) -> String {
    let mut out = format!("# Observatory metrics: the last {} days\n\n", s.days);
    let apps: Vec<String> = s
        .apps
        .iter()
        .map(|a| match &a.machine {
            Some(m) => format!("{} on {m} {}", a.app, a.events),
            None => format!("{} {}", a.app, a.events),
        })
        .collect();
    out.push_str(&format!(
        "{} to {} (UTC). {} events in {} sessions{}\n",
        super::day_of(s.since),
        super::day_of(s.until),
        s.events,
        s.sessions,
        if apps.is_empty() {
            ".".to_string()
        } else {
            format!(": {}.", apps.join(" · "))
        },
    ));

    if let Some(t) = &s.tasks {
        tasks(&mut out, t);
    }
    if let Some(h) = &s.home {
        home(&mut out, h);
    }

    section(&mut out, "Top workflows");
    let rows = s
        .workflows
        .iter()
        .take(10)
        .enumerate()
        .map(|(i, w)| {
            vec![
                (i + 1).to_string(),
                w.app.clone(),
                w.name.clone(),
                w.count.to_string(),
                w.failed.to_string(),
            ]
        })
        .collect();
    table(&mut out, &["#", "App", "Workflow", "Count", "Failed"], rows);

    section(&mut out, "Funnels");
    for f in &s.funnels {
        let mut line = format!("- {}:", funnel_label(&f.name));
        for (i, st) in f.steps.iter().enumerate() {
            let label = st.name.replace('_', " ");
            if i == 0 {
                line.push_str(&format!(" {label} {}", st.count));
            } else {
                line.push_str(&format!(
                    " → {label} {}{}",
                    st.count,
                    pct(st.count, f.steps[i - 1].count)
                ));
            }
        }
        out.push_str(&line);
        out.push('\n');
    }

    section(&mut out, "Time to answer");
    if s.answer.count == 0 {
        out.push_str("None.\n");
    } else {
        let vias: Vec<String> = s
            .answer
            .by_via
            .iter()
            .map(|v| format!("{} {} (median {})", v.via, v.count, opt(v.median_ms)))
            .collect();
        out.push_str(&format!(
            "{} answers, median {}, p90 {}. {}.\n",
            s.answer.count,
            opt(s.answer.median_ms),
            opt(s.answer.p90_ms),
            vias.join(" · ")
        ));
    }

    section(&mut out, "Slowest");
    let rows = s
        .slowest
        .iter()
        .map(|t| {
            let p90 = s
                .timings
                .iter()
                .find(|x| x.app == t.app && x.name == t.name)
                .and_then(|x| x.p90_ms);
            vec![
                t.app.clone(),
                t.name.clone(),
                duration(t.median_ms),
                opt(p90),
                t.count.to_string(),
            ]
        })
        .collect();
    table(&mut out, &["App", "Timing", "Median", "p90", "Count"], rows);

    section(&mut out, "Most abandoned");
    let rows = s
        .abandoned
        .iter()
        .map(|a| {
            let left = a.opened - a.finished.min(a.opened);
            vec![
                a.path.clone(),
                a.opened.to_string(),
                a.finished.to_string(),
                format!(
                    "{}%",
                    (left as f64 * 100.0 / a.opened as f64).round() as i64
                ),
            ]
        })
        .collect();
    table(&mut out, &["Path", "Opened", "Finished", "Abandoned"], rows);

    section(&mut out, "Terminal fallbacks");
    let rows = s
        .fallbacks
        .iter()
        .map(|f| {
            vec![
                f.app.clone(),
                f.from.clone(),
                f.count.to_string(),
                f.waiting.to_string(),
            ]
        })
        .collect();
    table(
        &mut out,
        &["App", "From", "Count", "While waiting on you"],
        rows,
    );

    section(&mut out, "Errors and failed steps");
    let rows: Vec<Vec<String>> = s
        .errors
        .iter()
        .map(|e| {
            let on: Vec<String> = if e.screens.is_empty() {
                vec!["–".into()]
            } else {
                e.screens
                    .iter()
                    .map(|x| format!("{} {}", x.name, x.count))
                    .collect()
            };
            vec![
                e.app.clone(),
                e.name.clone(),
                e.kind.clone().unwrap_or_else(|| "–".into()),
                on.join(", "),
                super::day_of(e.last),
                e.version.clone().unwrap_or_else(|| "–".into()),
                e.count.to_string(),
            ]
        })
        .collect();
    let steps: Vec<Vec<String>> = s
        .failed_steps
        .iter()
        .map(|f| {
            vec![
                f.app.clone(),
                f.name.clone(),
                f.step.clone(),
                f.count.to_string(),
            ]
        })
        .collect();
    if rows.is_empty() && steps.is_empty() && s.retries.is_empty() {
        out.push_str("None.\n");
    } else {
        if !rows.is_empty() {
            table(
                &mut out,
                &[
                    "App", "Where", "Kind", "Screens", "Last", "Version", "Count",
                ],
                rows,
            );
            out.push('\n');
        }
        if !steps.is_empty() {
            table(&mut out, &["App", "Action", "Failed step", "Count"], steps);
            out.push('\n');
        }
        if !s.retries.is_empty() {
            let r: Vec<String> = s
                .retries
                .iter()
                .map(|r| format!("{} {} {}", r.app, r.name, r.count))
                .collect();
            out.push_str(&format!("Tried again within 5 min: {}.\n", r.join(" · ")));
        }
    }

    section(&mut out, "Reconnects");
    let r = &s.reconnects;
    if r.count == 0 {
        out.push_str("None.\n");
    } else {
        let machines: Vec<String> = r
            .by_machine
            .iter()
            .map(|m| format!("{} {}", m.machine, m.count))
            .collect();
        out.push_str(&format!(
            "{} reconnect{}, {} offline in all (median {}): {}.\n",
            r.count,
            if r.count == 1 { "" } else { "s" },
            duration(r.offline_ms),
            opt(r.median_ms),
            machines.join(" · ")
        ));
    }

    section(&mut out, "Screens");
    let rows = s
        .screens
        .iter()
        .map(|sc| {
            vec![
                sc.app.clone(),
                sc.name.clone(),
                sc.opens.to_string(),
                opt(sc.median_ms),
                duration(sc.total_ms),
            ]
        })
        .collect();
    table(
        &mut out,
        &["App", "Screen", "Opens", "Median", "Total"],
        rows,
    );
    out
}

fn days_of(args: &[String]) -> Result<i64, String> {
    match args.iter().position(|a| a == "--days") {
        None => Ok(7),
        Some(i) => {
            let v = args.get(i + 1).ok_or("--days needs a number")?;
            let n: i64 = v
                .parse()
                .map_err(|_| format!("Not a number of days: {v}"))?;
            if (1..=super::KEEP_DAYS).contains(&n) {
                Ok(n)
            } else {
                Err(format!("--days is 1 to {}", super::KEEP_DAYS))
            }
        }
    }
}

pub fn run_cli(args: &[String]) -> i32 {
    if args.iter().any(|a| a == "-h" || a == "--help") {
        println!("{USAGE}");
        return 0;
    }
    let days = match days_of(args) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("{e}\n\n{USAGE}");
            return 2;
        }
    };
    match super::default_dir() {
        Ok(dir) => {
            let s = super::local_summary(&dir, days, None, None, super::now_ms());
            print!("{}", markdown(&s));
            0
        }
        Err(e) => {
            eprintln!("observatory metrics: {e}");
            1
        }
    }
}
