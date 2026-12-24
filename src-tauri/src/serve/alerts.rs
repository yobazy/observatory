//! A push when an app's errors jump (S180, metrics/alerts.rs), once an
//! alert, from the machine that holds the metrics. In the quiet hours it
//! waits. A tap opens Tasks, where the alert's card is.

use super::push::Note;
use super::schedule::PushPrefs;
use crate::metrics::alerts::{to_push, told_here, Alert};
use std::time::Duration;
use tokio::sync::mpsc;

const EVERY: Duration = Duration::from_secs(5 * 60);

/// `waiting` is the threads waiting on you, which the web app's badge shows.
pub fn note_of(a: &Alert, waiting: usize) -> Note {
    let app = match a.app.as_str() {
        "phone" => "phone app",
        "web" => "web page",
        _ => "desktop app",
    };
    let usual = match (a.fresh, a.usual) {
        (true, _) => "none in the two weeks before".to_string(),
        (_, n) => format!("usually {n}"),
    };
    let version = a.version.as_ref().map(|v| format!(", in {v}"));
    Note {
        title: format!("Observatory's {app} is failing more than usual"),
        body: format!(
            "{} errors in a day, {usual}{}. Open it to start a fix.",
            a.count,
            version.unwrap_or_default()
        ),
        thread: None,
        waiting,
        project: None,
        needs_you: false,
        open: Some("tasks".into()),
    }
}

fn due() -> Result<Vec<Alert>, String> {
    let prefs = crate::settings::read_desktop_prefs();
    let off = prefs["keepMetrics"].as_bool() == Some(false);
    if off || PushPrefs::read(&prefs).quiet(chrono::Local::now().naive_local()) {
        return Ok(Vec::new());
    }
    let all = to_push(&crate::metrics::default_dir()?, crate::metrics::now_ms())?;
    Ok(told_here(all, &prefs))
}

/// Look every few minutes for as long as the server runs, and give the
/// watcher (pusher.rs) what there is to tell.
pub fn listen() -> mpsc::UnboundedReceiver<Alert> {
    let (tx, rx) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(EVERY);
        loop {
            every.tick().await;
            match tokio::task::spawn_blocking(due).await {
                Ok(Ok(alerts)) => {
                    for a in alerts {
                        if tx.send(a).is_err() {
                            return;
                        }
                    }
                }
                Ok(Err(e)) => eprintln!("alerts: {e}"),
                Err(e) => eprintln!("alerts: {e}"),
            }
        }
    });
    rx
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_push_says_how_many_what_is_usual_and_which_version() {
        let mut a = Alert {
            id: "x".into(),
            app: "phone".into(),
            name: "js".into(),
            kind: None,
            count: 41,
            usual: 3,
            fresh: false,
            version: Some("0.28.0".into()),
            screens: Vec::new(),
            at: 1,
            last: 1,
            away: false,
            pushed: false,
        };
        let n = note_of(&a, 2);
        assert_eq!(n.waiting, 2);
        assert_eq!(
            n.title,
            "Observatory's phone app is failing more than usual"
        );
        assert_eq!(
            n.body,
            "41 errors in a day, usually 3, in 0.28.0. Open it to start a fix."
        );
        (a.fresh, a.version) = (true, None);
        assert_eq!(
            note_of(&a, 2).body,
            "41 errors in a day, none in the two weeks before. Open it to start a fix."
        );
    }
}
