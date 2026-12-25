//! The schedule's live copy (S98): what's gathered for the next check-in,
//! what's held through the quiet hours and the latest morning brief, kept
//! in `push-schedule.json` beside desktop.json. The watcher (pusher.rs)
//! adds to it and ticks it; a phone reads the brief for its card
//! (`read_brief`), and tells the home what finished on the other machines
//! (`assistant_note_machines`, S97), since its serve sees only its own
//! daemon. The Matrix's top idea (rice.ts's `rank`) is worked out here from
//! this machine's ideas and the ones a phone noted for the others.

use super::schedule::{Item, Schedule, Top};
use crate::assistant::context::{Machine, State};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

pub const FILE: &str = "push-schedule.json";

#[derive(Default)]
struct Live {
    schedule: Schedule,
    /// Where it's kept; none in the tests.
    path: Option<PathBuf>,
}

fn cell() -> &'static Mutex<Live> {
    static L: OnceLock<Mutex<Live>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(Live::default()))
}

/// Read what `path` kept, and keep it there from now on.
pub fn load(path: PathBuf) {
    let kept = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Schedule>(&s).ok())
        .unwrap_or_default();
    if let Ok(mut l) = cell().lock() {
        l.schedule = kept;
        l.path = Some(path);
    }
}

/// Change the schedule, saving it when `f` changed it.
pub fn with<T>(f: impl FnOnce(&mut Schedule) -> T) -> T {
    let mut l = cell().lock().unwrap_or_else(|e| e.into_inner());
    let before = l.schedule.clone();
    let out = f(&mut l.schedule);
    if l.schedule != before {
        if let Some(path) = &l.path {
            if let Ok(text) = serde_json::to_string_pretty(&l.schedule) {
                if let Err(e) = super::push::write_private(path, text.as_bytes()) {
                    eprintln!("observatory serve: {e}");
                }
            }
        }
    }
    out
}

/// `read_brief`: the latest brief, and whether this machine sends them.
pub fn read_brief() -> Value {
    let prefs = crate::settings::read_desktop_prefs();
    let brief = with(|s| s.brief.clone());
    json!({ "brief": brief, "home": crate::assistant::on_in(&prefs) })
}

fn key(machine: &str, project: &str, t: &crate::assistant::context::ThreadLine) -> String {
    format!(
        "{machine}\u{1}{project}\u{1}{}\u{1}{}",
        t.name,
        t.branch.as_deref().unwrap_or("")
    )
}

/// What finished on the other machines between two of a phone's notes: a
/// thread now ready for you (finished, unread) that wasn't, or done that
/// was working, waiting or stopped. A machine's first note only sets where
/// things stand, so old work isn't counted as new.
pub fn finished_between(old: &[Machine], new: &[Machine]) -> Vec<Item> {
    let mut out = Vec::new();
    for m in new {
        let Some(before) = old.iter().find(|o| o.name == m.name) else {
            continue;
        };
        let was: std::collections::HashMap<String, State> = before
            .projects
            .iter()
            .flat_map(|p| {
                p.threads
                    .iter()
                    .map(move |t| (key(&m.name, &p.name, t), t.state))
            })
            .collect();
        for p in &m.projects {
            for t in &p.threads {
                let prev = was.get(&key(&m.name, &p.name, t)).copied();
                let counted = match t.state {
                    State::Ready => !matches!(prev, Some(State::Ready) | Some(State::Done)),
                    State::Done => {
                        matches!(
                            prev,
                            Some(State::Working) | Some(State::Waiting) | Some(State::Stopped)
                        )
                    }
                    _ => false,
                };
                if counted {
                    out.push(Item {
                        project: p.name.clone(),
                        thread: t.name.clone(),
                        agent: None,
                        machine: Some(m.name.clone()),
                        said: None,
                    });
                }
            }
        }
    }
    out
}

/// A phone's note of the other machines (`assistant_note_machines`): what
/// finished since its last one goes into the next check-in.
pub fn noted(old: &[Machine], new: &[Machine]) {
    let done = finished_between(old, new);
    if !done.is_empty() {
        with(|s| done.into_iter().for_each(|i| s.gather(i)));
    }
}

/// What waits on you on these machines, with what it asks: the oldest first,
/// since the card shows only the first few.
pub fn waiting_on(machines: &[Machine]) -> Vec<Item> {
    let mut out: Vec<(i64, Item)> = machines
        .iter()
        .flat_map(|m| m.projects.iter().map(move |p| (m, p)))
        .flat_map(|(m, p)| {
            p.threads
                .iter()
                .filter(|t| t.state == State::Waiting)
                .map(move |t| {
                    let item = Item {
                        project: p.name.clone(),
                        thread: t.name.clone(),
                        agent: t.agent.clone(),
                        machine: (!m.here).then(|| m.name.clone()),
                        said: t.asks.clone(),
                    };
                    (t.since.unwrap_or(i64::MAX), item)
                })
        })
        .collect();
    out.sort_by_key(|(since, _)| *since);
    out.into_iter().map(|(_, i)| i).collect()
}

/// Days from `today` to `day`, both YYYY-MM-DD.
fn days_until(day: &str, today: &str) -> Option<i64> {
    let d = |s: &str| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok();
    Some((d(day)? - d(today)?).num_days())
}

/// The best open, scored idea in these prefs (rice.ts's `rank`): Reach ×
/// Impact × Confidence ÷ Effort, ×2 overdue and ×1.5 due within two days;
/// then the nearest deadline, then the newest.
pub fn top_idea(prefs: &Value, today: &str) -> Option<Top> {
    let reach_of_project = prefs.get("projectReach");
    let mut best: Option<(f64, String, f64, Top)> = None;
    for i in prefs.get("ideas")?.as_array()? {
        let open = i.get("doneAt").is_none_or(Value::is_null)
            && i.get("startedAs").is_none_or(Value::is_null);
        let rice = i.get("rice");
        let f = |k: &str| rice.and_then(|r| r.get(k)).and_then(Value::as_f64);
        let (Some(impact), Some(confidence), Some(effort)) =
            (f("impact"), f("confidence"), f("effort"))
        else {
            continue;
        };
        if !open || effort <= 0.0 {
            continue;
        }
        let project = i.get("project").and_then(Value::as_str);
        let reach = f("reach")
            .or_else(|| reach_of_project?.get(project?)?.as_f64())
            .unwrap_or(1.0);
        let deadline = i
            .get("deadline")
            .and_then(Value::as_str)
            .unwrap_or("9999-99-99");
        let factor = match days_until(deadline, today) {
            Some(d) if d < 0 => 2.0,
            Some(d) if d <= 2 => 1.5,
            _ => 1.0,
        };
        let score = reach * impact * confidence / effort * factor;
        let created = i.get("createdAt").and_then(Value::as_f64).unwrap_or(0.0);
        let better = match &best {
            None => true,
            Some((s, dl, c, _)) => {
                score > *s + 1e-9
                    || ((score - s).abs() <= 1e-9
                        && (deadline < dl.as_str() || (deadline == dl.as_str() && created > *c)))
            }
        };
        if better {
            let name = project.map(|p| p.rsplit('/').next().unwrap_or(p).to_string());
            let text = i
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let top = Top {
                text,
                project: name,
                score,
                machine: None,
            };
            best = Some((score, deadline.to_string(), created, top));
        }
    }
    best.map(|b| b.3)
}

/// The best of this machine's top idea and the ones noted for the others.
pub fn best_top(here: Option<Top>, others: &[Machine]) -> Option<Top> {
    here.into_iter()
        .chain(others.iter().filter_map(|m| {
            let mut t = m.top.clone()?;
            t.machine = Some(m.name.clone());
            Some(t)
        }))
        .fold(None, |best: Option<Top>, t| match best {
            Some(b) if b.score >= t.score => Some(b),
            _ => Some(t),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assistant::context::{Project, ThreadLine};

    fn machine(name: &str, threads: &[(&str, State)]) -> Machine {
        Machine {
            name: name.into(),
            here: false,
            seen_at: Some(1),
            projects: vec![Project {
                name: "blog".into(),
                path: "/src/blog".into(),
                threads: threads
                    .iter()
                    .map(|(n, s)| ThreadLine {
                        name: (*n).into(),
                        state: *s,
                        branch: None,
                        since: None,
                        asks: None,
                        said: None,
                        agent: None,
                        lead: false,
                    })
                    .collect(),
            }],
            top: None,
        }
    }

    #[test]
    fn what_finished_on_another_machine_between_two_notes_goes_into_the_check_in() {
        let first = [machine(
            "mac",
            &[("Draft post", State::Working), ("Old", State::Ready)],
        )];
        // The first note only says where things stand.
        assert_eq!(finished_between(&[], &first), vec![]);
        let next = [machine(
            "mac",
            &[
                ("Draft post", State::Ready),
                ("Old", State::Ready),
                ("Quick fix", State::Ready),
                ("Read one", State::Done),
            ],
        )];
        let got: Vec<String> = finished_between(&first, &next)
            .into_iter()
            .map(|i| i.thread)
            .collect();
        assert_eq!(got, vec!["Draft post", "Quick fix"]);
    }

    #[test]
    fn what_waits_is_told_with_its_question_and_its_machine_when_its_not_this_one() {
        let mut m = machine(
            "pc",
            &[("Fix login", State::Waiting), ("Docs", State::Done)],
        );
        m.projects[0].threads[0].asks = Some("Ship today?".into());
        m.projects[0].threads[0].agent = Some("a1".into());
        let away = waiting_on(std::slice::from_ref(&m));
        assert_eq!(away.len(), 1);
        assert_eq!(away[0].machine.as_deref(), Some("pc"));
        assert_eq!(away[0].said.as_deref(), Some("Ship today?"));
        m.here = true;
        let here = &waiting_on(std::slice::from_ref(&m))[0];
        assert_eq!((&here.machine, here.agent.as_deref()), (&None, Some("a1")));
    }

    #[test]
    fn what_has_waited_longest_comes_first_whatever_its_project_or_machine() {
        let waits = |name: &str, threads: &[(&str, Option<i64>)]| {
            let all: Vec<_> = threads.iter().map(|(n, _)| (*n, State::Waiting)).collect();
            let mut m = machine(name, &all);
            for (t, (_, since)) in m.projects[0].threads.iter_mut().zip(threads) {
                t.since = *since;
            }
            m
        };
        let pc = waits("pc", &[("Newer", Some(9)), ("Oldest", Some(1))]);
        let mac = waits("mac", &[("Unknown", None), ("Between", Some(5))]);
        let got: Vec<_> = waiting_on(&[pc, mac])
            .into_iter()
            .map(|i| i.thread)
            .collect();
        assert_eq!(got, vec!["Oldest", "Between", "Newer", "Unknown"]);
    }

    #[test]
    fn the_matrix_top_is_the_best_scored_open_idea() {
        let prefs = json!({
            "projectReach": { "/src/garden": 5 },
            "ideas": [
                { "text": "Cache the plant images", "project": "/src/garden", "createdAt": 1, "rice": { "impact": 2, "confidence": 0.8, "effort": 0.5 } },
                { "text": "Done already", "project": null, "createdAt": 2, "doneAt": 5, "rice": { "reach": 10, "impact": 3, "confidence": 1, "effort": 0.25 } },
                // In motion on the Matrix (S112), but the brief's top is what to start.
                { "text": "Started already", "project": null, "createdAt": 5, "startedAs": "agent-7", "rice": { "reach": 10, "impact": 3, "confidence": 1, "effort": 0.25 } },
                { "text": "Due tomorrow", "project": null, "createdAt": 3, "deadline": "2026-12-15", "rice": { "reach": 2, "impact": 2, "confidence": 1, "effort": 0.5 } },
                { "text": "Not scored", "project": null, "createdAt": 4 }
            ]
        });
        // 5 × 2 × 0.8 ÷ 0.5 = 16 beats 2 × 2 × 1 ÷ 0.5 × 1.5 = 12.
        let top = top_idea(&prefs, "2026-12-14").unwrap();
        assert_eq!(
            (top.text.as_str(), top.project.as_deref(), top.score),
            ("Cache the plant images", Some("garden"), 16.0)
        );
        // Overdue doubles it: 8 × 2 = 16, a tie, and the nearer deadline wins.
        let late = top_idea(&prefs, "2026-12-16").unwrap();
        assert_eq!(late.text, "Due tomorrow");
        assert_eq!(top_idea(&json!({}), "2026-12-14"), None);
    }
}
