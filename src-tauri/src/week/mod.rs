//! The weekly review (S181): once a week, on the machine that holds the
//! metrics, the user's own Claude is handed the week and suggests at most
//! three things worth fixing. Off until it's turned on, and reading what you
//! wrote in the projects you pick is a second switch.
//!
//! The agent has no tools. It gets the week as text (gather.rs) and answers in
//! JSON; what it can't back up is dropped (answer.rs), the numbers are
//! counted here (measures.rs), and nothing is started, changed or sent for it.
//! A change to agents' instructions is a diff to approve (instruct.rs). It's
//! kept in one private file (store.rs) apart from the metrics, which hold no
//! words.

mod answer;
pub mod check;
#[cfg(test)]
mod check_tests;
mod gather;
mod instruct;
pub mod measures;
mod moments;
pub mod store;
#[cfg(test)]
mod tests;
pub mod watch;

use crate::metrics::{self, tasks::Task, DAY_MS};
use measures::{Span, Unit, MEASURES};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const WEEK: i64 = 7 * DAY_MS;

/// Where it's kept, and the metrics it reads.
#[derive(Clone)]
pub struct Place {
    pub dir: PathBuf,
    pub metrics: PathBuf,
}

impl Place {
    pub fn here() -> Result<Place, String> {
        Ok(Place {
            dir: crate::app_dirs::config_dir()?,
            metrics: metrics::default_dir()?,
        })
    }
}

/// What was noted from `since` on.
pub(crate) struct Noted {
    pub tasks: Vec<Task>,
    pub events: Vec<Value>,
}

impl Noted {
    pub fn read(dir: &Path, since: i64, now: i64) -> Noted {
        Noted {
            tasks: metrics::tasks::read(dir, since, now),
            events: metrics::read(dir, since, now),
        }
    }

    pub fn span(&self, from: i64, to: i64) -> Span<'_> {
        Span {
            from,
            to,
            tasks: &self.tasks,
            events: &self.events,
        }
    }
}

/// One of the page's numbers: this week's, and whether it moved.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Line {
    id: &'static str,
    what: &'static str,
    unit: Unit,
    value: Option<f64>,
    before: Option<f64>,
    cases: usize,
    moved: measures::Moved,
}

fn lines(noted: &Noted, now: i64) -> Vec<Line> {
    let (week, before) = (
        noted.span(now - WEEK, now + 1),
        noted.span(now - 2 * WEEK, now - WEEK),
    );
    let line = |m: &'static measures::Measure| {
        let which = measures::Which {
            id: m.id.into(),
            agent: None,
        };
        let is = measures::cases(&which, &week);
        let was = measures::cases(&which, &before);
        Line {
            id: m.id,
            what: m.what,
            unit: m.unit,
            value: measures::value(m.unit, &is),
            before: measures::value(m.unit, &was),
            cases: is.len(),
            moved: measures::moved(m.unit, &was, &is),
        }
    };
    let all = MEASURES.iter().map(line);
    all.filter(|l| l.cases > 0).collect()
}

/// Every number, for one that had no cases this week.
fn names() -> Value {
    let one = |m: &measures::Measure| (m.id.into(), json!({ "what": m.what, "unit": m.unit }));
    Value::Object(MEASURES.iter().map(one).collect())
}

/// The page: the week's numbers, the settings and every review kept.
pub fn page(at: &Place, now: i64) -> Result<Value, String> {
    let kept = store::read(&at.dir)?;
    let noted = Noted::read(&at.metrics, now - 2 * WEEK, now);
    Ok(json!({
        "at": now,
        "lines": lines(&noted, now),
        "settings": kept.settings,
        "names": names(),
        "projects": crate::outcomes::watch::projects(),
        "running": kept.settings.on && (kept.asked || kept.running(now)),
        "reviews": kept.reviews.iter().rev().collect::<Vec<_>>(),
    }))
}

/// What the page does: `{do: "set" | "run" | "seen" | "choose" | "apply" |
/// "revert" | "shipped" | "moments", …}`.
/// It answers with the page as it is then.
pub fn act(at: &Place, body: &Value, now: i64) -> Result<Value, String> {
    let id = || body["id"].as_str().ok_or("Which suggestion is {id}.");
    match body["do"].as_str().unwrap_or_default() {
        "set" => {
            let settings = serde_json::from_value(body["settings"].clone())
                .map_err(|e| format!("Those aren't its settings: {e}"))?;
            store::change(&at.dir, |k| k.set(settings))?;
        }
        "run" => store::change(&at.dir, |k| match k.settings.on {
            true => {
                k.asked = true;
                Ok(())
            }
            false => Err("Turn the weekly review on first."),
        })??,
        "seen" => store::change(&at.dir, |k| {
            for r in &mut k.reviews {
                r.seen = true;
                let checks = r.suggestions.iter_mut().filter_map(|s| s.check.as_mut());
                checks.for_each(|c| c.seen = true);
            }
        })?,
        "choose" => {
            let choice = match body["choice"].as_str() {
                Some("picked") => Some(store::Chose::Picked),
                Some("rejected") => Some(store::Chose::Rejected),
                None => None,
                Some(other) => return Err(format!("Not a choice: {other}")),
            };
            let id = id()?;
            store::change(&at.dir, |k| k.choose(id, choice, now))??;
        }
        "apply" => {
            let id = id()?;
            store::change(&at.dir, |k| instruct::apply(k, id, now))??;
        }
        "revert" => {
            let id = id()?;
            store::change(&at.dir, |k| instruct::revert(k, id, now))??;
        }
        // By a merge, with when it was, or because you say so.
        "shipped" => {
            let (id, when) = (id()?, body["at"].as_i64().unwrap_or(now).min(now));
            store::change(&at.dir, |k| {
                check::shipped(k, id, when, body["pr"].as_u64());
            })?;
        }
        "moments" => moments::take(at, &body["moments"], now)?,
        other => return Err(format!("Not something it does: {other}")),
    }
    page(at, now)
}

// ---- the desktop app's commands ----

/// The page, from the machine that holds the metrics, or `body` done there.
#[tauri::command]
pub async fn metrics_week(body: Option<Value>, hub: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || match hub.filter(|h| !h.is_empty()) {
        Some(hub) => {
            if body.as_ref().is_some_and(|b| b["do"] == "run") {
                // It reads them too; one that can't be sent waits for the next.
                let _ = moments::send(&hub, metrics::now_ms());
            }
            metrics::from_hub(&hub, "/metrics/week", body.as_ref())
        }
        None => {
            let (at, now) = (Place::here()?, metrics::now_ms());
            match body {
                Some(body) => act(&at, &body, now),
                None => page(&at, now),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
