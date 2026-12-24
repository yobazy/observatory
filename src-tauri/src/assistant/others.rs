//! The other machines as the phone or the Mac last told this serve
//! (`assistant_note_machines`), for the context file and the morning brief,
//! since this serve has no connection to them. Kept in FILE too, so a
//! restarted serve still knows them before an app next says; one that can't
//! be read is as none.

use super::context::{Machine, MAX_PROJECTS};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

const FILE: &str = "assistant-machines.json";
/// One not heard from in this long is let go: renamed, or no longer yours.
const FORGET_MS: i64 = 14 * 24 * 3_600_000;

#[derive(Default)]
struct Others {
    machines: Vec<Machine>,
    /// Where they're kept; none until the serve loads them.
    path: Option<PathBuf>,
}

/// Whether two names are one machine: the same project folders, and a thread
/// in common, which two machines set up alike wouldn't have. A lead's line
/// says nothing: every machine's "garden's lead" is called that.
fn same_machine(a: &Machine, b: &Machine) -> bool {
    let paths =
        |m: &Machine| -> BTreeSet<String> { m.projects.iter().map(|p| p.path.clone()).collect() };
    let threads = |m: &Machine| -> BTreeSet<(String, String)> {
        let of = m
            .projects
            .iter()
            .flat_map(|p| p.threads.iter().map(move |t| (p, t)))
            .filter(|(_, t)| !t.lead)
            .map(|(p, t)| (p.path.clone(), t.name.clone()));
        of.collect()
    };
    paths(a) == paths(b) && !threads(a).is_disjoint(&threads(b))
}

impl Others {
    fn open(path: PathBuf) -> Others {
        let machines = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Others {
            machines,
            path: Some(path),
        }
    }

    fn heard(&self, now: i64) -> Vec<Machine> {
        let recent = |m: &&Machine| m.seen_at.is_none_or(|at| now - at < FORGET_MS);
        self.machines.iter().filter(recent).cloned().collect()
    }

    /// Them, each once: the phone and the Mac may call one by different names
    /// (its host name, "Mac"), so of two that are the same, the last heard.
    fn each_once(&self, now: i64) -> Vec<Machine> {
        let all = self.heard(now);
        let newer = |m: &Machine, i: usize| {
            all.iter()
                .enumerate()
                .any(|(j, o)| j != i && (o.seen_at, j) > (m.seen_at, i) && same_machine(o, m))
        };
        all.iter()
            .enumerate()
            .filter(|(i, m)| !newer(m, *i))
            .map(|(_, m)| m.clone())
            .collect()
    }

    /// Each is kept until an app says it again. Answers what was known before.
    fn note(&mut self, machines: Vec<Machine>, now: i64) -> Vec<Machine> {
        let before = self.heard(now);
        let mut all = before.clone();
        for mut new in machines.into_iter().filter(|x| !x.here) {
            new.projects.truncate(MAX_PROJECTS);
            all.retain(|old| old.name != new.name);
            all.push(new);
        }
        self.machines = all;
        if let Err(e) = self.save() {
            eprintln!("assistant: {e}");
        }
        before
    }

    fn save(&self) -> Result<(), String> {
        let Some(path) = &self.path else {
            return Ok(());
        };
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let text = serde_json::to_vec(&self.machines).map_err(|e| e.to_string())?;
        crate::serve::push::write_private(path, &text)
    }
}

fn cell() -> MutexGuard<'static, Others> {
    static M: OnceLock<Mutex<Others>> = OnceLock::new();
    let m = M.get_or_init(Default::default);
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Read what an earlier serve kept, and keep them there from now on.
pub fn load() {
    if let Ok(dir) = crate::app_dirs::data_dir() {
        *cell() = Others::open(dir.join(FILE));
    }
}

/// `assistant_note_machines`: the other machines as an app sees them. Answers
/// what was known of them before, so what finished since can go into a
/// check-in (S98).
pub fn note_machines(machines: Vec<Machine>) -> Vec<Machine> {
    cell().note(machines, now())
}

/// The other machines, for the context file and the brief.
pub(crate) fn others() -> Vec<Machine> {
    cell().each_once(now())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::os::unix::fs::PermissionsExt;

    /// As an app sends it, `since` and `asks` only from a newer one.
    fn mac(seen_at: i64) -> Machine {
        serde_json::from_value(json!({
            "name": "mac",
            "seenAt": seen_at,
            "projects": [{ "name": "garden", "path": "/r/garden", "threads": [
                { "name": "Sync config", "state": "waiting", "branch": null, "since": 5, "asks": "Ship today?" },
                { "name": "Docs pass", "state": "working" },
            ] }],
            "top": { "text": "Cache the images", "project": null, "score": 16.0 },
        }))
        .unwrap()
    }

    #[test]
    fn a_restarted_serve_still_knows_the_other_machines_from_a_private_file() {
        let dir = std::env::temp_dir().join(format!("obs-others-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("made/when/needed.json");

        let mut first = Others::open(path.clone());
        assert_eq!(first.note(vec![mac(1_000)], 1_000), vec![]);
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);

        let mut again = Others::open(path.clone());
        assert_eq!(again.heard(2_000), vec![mac(1_000)]);
        // Said again, it replaces what was known.
        assert_eq!(again.note(vec![mac(3_000)], 3_000), vec![mac(1_000)]);
        assert_eq!(Others::open(path.clone()).heard(3_000), vec![mac(3_000)]);

        // Two weeks without a word: let go.
        let later = 3_000 + FORGET_MS;
        assert_eq!(again.heard(later - 1), vec![mac(3_000)]);
        assert_eq!(again.heard(later), vec![]);

        // Half a file is as none, and the next note mends it.
        std::fs::write(&path, r#"[{"name":"mac","#).unwrap();
        let mut broken = Others::open(path.clone());
        assert_eq!(broken.heard(3_000), vec![]);
        broken.note(vec![mac(4_000)], 4_000);
        assert_eq!(Others::open(path).heard(4_000), vec![mac(4_000)]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn two_machines_set_up_alike_are_both_told_of_when_each_has_a_lead_waiting() {
        let with_lead = |name: &str, thread: &str, seen_at: i64| {
            let mut m = mac(seen_at);
            m.name = name.into();
            let of = &mut m.projects[0].threads;
            of.truncate(1);
            of[0].name = thread.into();
            of.push(
                serde_json::from_value(
                    json!({ "name": "garden's lead", "state": "waiting", "lead": true }),
                )
                .unwrap(),
            );
            m
        };
        let mut o = Others::default();
        let mac = with_lead("Mac", "Fix login", 2_000);
        o.note(vec![with_lead("laptop", "Write docs", 1_000), mac], 2_000);
        assert_eq!(o.each_once(2_000).len(), 2);
    }

    #[test]
    fn a_machine_two_apps_name_differently_is_told_once_as_last_heard() {
        let named = |name: &str, seen_at: i64| Machine {
            name: name.into(),
            ..mac(seen_at)
        };
        // Set up alike, but with threads of its own.
        let mut laptop = named("laptop", 1_000);
        laptop.projects[0].threads.truncate(1);
        laptop.projects[0].threads[0].name = "Its own".into();
        let mut o = Others::default();
        o.note(vec![named("Mac", 2_000), laptop], 2_000);
        o.note(vec![named("macbook", 3_000)], 3_000);
        let names = |o: &Others| -> Vec<String> {
            o.each_once(3_000).into_iter().map(|m| m.name).collect()
        };
        assert_eq!(names(&o), vec!["laptop", "macbook"]);
        o.note(vec![named("Mac", 4_000)], 4_000);
        assert_eq!(names(&o), vec!["laptop", "Mac"]);
    }
}
