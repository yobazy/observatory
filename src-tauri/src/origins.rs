//! Who started each thread here, and whether you've written to it since: what
//! toParent.ts goes by to tell your news from another agent's (S194). A
//! thread's `nebula spawn` is in nebula's log with the thread it came from,
//! as a start from an app is without one; what a lead started is in its
//! record (leadActions.ts); and which messages are yours is told as Metrics
//! tells it (outcomes/sent.rs). nebula's log is trimmed and it keeps a
//! thread's last few prompts, so what was found is kept, in one file for
//! every build here. No words are.

use crate::health::lease;
use crate::outcomes::sent::Sends;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// How much of nebula's log is read, its end.
const LOG_TAIL: u64 = 4 << 20;
/// The prompts nebula keeps of a thread.
const PROMPTS: usize = 10;
/// The newest this many are kept: thread ids go up with time.
const MOST: usize = 3_000;

/// A thread asked about: its prompts as nebula has them, when and how each began.
#[derive(Debug, Clone, Deserialize)]
pub struct Asked {
    pub id: String,
    pub prompts: Vec<(i64, String)>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Origin {
    /// The thread that started it.
    pub by: Option<String>,
    /// An app started it, for you as far as this machine knows.
    pub app: bool,
    /// You wrote to it after what it was started with.
    pub wrote: bool,
    /// When another agent or the app last told it something (ms, 0 for
    /// never), as a lead is told of a failure.
    pub told: i64,
}

pub type Origins = BTreeMap<String, Origin>;

/// `key=` or `key="…"` in a line of nebula's log.
fn field<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let at = line.find(&format!(" {key}="))? + key.len() + 2;
    let word = line[at..].split_whitespace().next()?;
    Some(word.trim_matches('"')).filter(|w| !w.is_empty())
}

/// What nebula's log says of who started what.
fn add_log(out: &mut Origins, log: &str) {
    for line in log.lines().filter(|l| l.contains("agent session spawned")) {
        let Some(id) = field(line, "agent") else {
            continue;
        };
        if let Some(by) = field(line, "spawned_by") {
            out.entry(id.into()).or_default().by = Some(by.into());
        } else if field(line, "launch_mode") == Some("preset") {
            out.entry(id.into()).or_default().app = true;
        }
    }
}

/// The tasks in a lead's record.
fn add_lead(out: &mut Origins, record: &Value) {
    for t in record["tasks"].as_array().into_iter().flatten() {
        if let (Some(id), Some(by)) = (t["agentId"].as_str(), t["leadId"].as_str()) {
            out.entry(id.into()).or_default().by = Some(by.into());
        }
    }
}

fn tail(path: &Path) -> String {
    let read = || {
        let mut f = std::fs::File::open(path)?;
        let len = f.metadata()?.len();
        f.seek(SeekFrom::Start(len.saturating_sub(LOG_TAIL)))?;
        let mut out = Vec::new();
        f.read_to_end(&mut out)?;
        std::io::Result::Ok(out)
    };
    String::from_utf8_lossy(&read().unwrap_or_default()).into_owned()
}

/// Whether any but the first of a thread's messages is yours.
fn wrote(sends: &Sends, t: &Asked) -> bool {
    let mut sent: Vec<(i64, &str)> = t.prompts.iter().map(|p| (p.0, p.1.as_str())).collect();
    sent.sort_by_key(|m| m.0);
    // With the first gone from nebula's list, all of them came later.
    let first = usize::from(sent.len() < PROMPTS);
    sends.yours(&t.id, &sent).into_iter().skip(first).any(|y| y)
}

/// When another agent or the app last told a thread something: not a question
/// or a check-in. As workItems.ts's `toldSince` reads the words.
fn told(t: &Asked) -> i64 {
    let tells = |text: &str| {
        let text = text.trim_start();
        let text = match text.strip_prefix("<pasted_content") {
            Some(rest) => rest.split_once('>').map_or("", |r| r.1).trim_start(),
            None => text,
        };
        ["[observatory]", "[nebula", "Your lead answers: "]
            .iter()
            .any(|p| text.starts_with(p))
            || text.starts_with("You have ") && text.contains(" from the agents you work with")
    };
    let at = t.prompts.iter().filter(|p| tells(&p.1)).map(|p| p.0);
    at.max().unwrap_or(0)
}

/// Where it's all read, and what was found is kept.
struct Places {
    log: PathBuf,
    leads: PathBuf,
    kept: PathBuf,
}

impl Places {
    fn here() -> Places {
        let dir = crate::app_dirs::installed_config_dir().unwrap_or_else(|_| std::env::temp_dir());
        let key = lease::daemon_key(&nebula_core::paths::socket_path());
        Places {
            log: nebula_core::paths::daemon_log_path(),
            leads: dir.join(format!("leads-{key}")),
            kept: dir.join(format!("thread-origins-{key}.json")),
        }
    }

    fn kept(&self) -> Origins {
        std::fs::read(&self.kept)
            .ok()
            .and_then(|t| serde_json::from_slice(&t).ok())
            .unwrap_or_default()
    }

    /// What's known of `asked`, and of every thread a lead here started,
    /// which may be on another machine.
    fn of(&self, asked: &[Asked]) -> Origins {
        let mut found = Origins::new();
        add_log(&mut found, &tail(&self.log));
        let mut leads = Origins::new();
        for f in std::fs::read_dir(&self.leads)
            .into_iter()
            .flatten()
            .flatten()
        {
            if f.file_name()
                .to_str()
                .is_some_and(|n| n.ends_with("-acts.json"))
            {
                let v = std::fs::read(f.path())
                    .ok()
                    .and_then(|t| serde_json::from_slice::<Value>(&t).ok());
                add_lead(&mut leads, &v.unwrap_or_default()["record"]);
            }
        }
        for (id, o) in &leads {
            found.entry(id.clone()).or_default().by = o.by.clone();
        }
        let sends = Sends::read(&self.leads);
        for t in asked.iter().filter(|t| wrote(&sends, t)) {
            found.entry(t.id.clone()).or_default().wrote = true;
        }
        for t in asked {
            let at = told(t);
            if at > 0 {
                found.entry(t.id.clone()).or_default().told = at;
            }
        }
        let all = self.keep(found);
        all.into_iter()
            .filter(|(id, _)| leads.contains_key(id) || asked.iter().any(|t| t.id == *id))
            .collect()
    }

    /// `found` with what was known before, kept when it says something new.
    fn keep(&self, found: Origins) -> Origins {
        let merged = |mut all: Origins| {
            for (id, o) in &found {
                let had = all.entry(id.clone()).or_default();
                had.by = o.by.clone().or(had.by.take());
                had.app |= o.app;
                had.wrote |= o.wrote;
                had.told = had.told.max(o.told);
            }
            while all.len() > MOST {
                all.pop_first();
            }
            all
        };
        let was = self.kept();
        let now = merged(was.clone());
        if now == was {
            return now;
        }
        if let Some(dir) = self.kept.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        lease::exclusive(&self.kept.with_extension("json.lock"), || {
            let now = merged(self.kept());
            let put = serde_json::to_vec(&now)
                .map_err(|e| e.to_string())
                .and_then(|t| crate::lead_record::put(&self.kept, &t).map_err(|e| e.to_string()));
            if let Err(e) = put {
                eprintln!("origins: couldn't write {}: {e}", self.kept.display());
            }
            now
        })
    }
}

/// Reads files: off the async threads (`thread_origins`).
pub fn of(asked: &[Asked]) -> Origins {
    Places::here().of(asked)
}

#[tauri::command]
pub async fn thread_origins(threads: Vec<Asked>) -> Result<Origins, String> {
    tokio::task::spawn_blocking(move || of(&threads))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const LOG: &str = r#"
2026-12-24T22:40:52Z  INFO nebula_daemon::server: agent session spawned req_id=1 agent=kid spawned_by=mum launch_mode="sibling"
2026-12-24T22:41:01Z  INFO nebula_daemon::server: agent session spawned req_id=11180 agent=mine kind="claude" launch_mode="preset" extra=[("worktree", "w")]
2026-12-24T22:41:02Z  INFO nebula_daemon::server: agent session spawned req_id=2 agent=task kind="claude" launch_mode="preset"
2026-12-24T22:41:03Z  INFO nebula_daemon::server: agent session resumed agent=other
"#;

    fn asked(id: &str, texts: &[&str]) -> Asked {
        let at = |i: usize| 1_798_000_000_000 + i as i64 * 600_000;
        let prompts = texts.iter().enumerate();
        Asked {
            id: id.into(),
            prompts: prompts.map(|(i, t)| (at(i), t.to_string())).collect(),
        }
    }

    #[test]
    fn each_thread_has_who_started_it_and_whether_you_wrote_to_it() {
        let dir = std::env::temp_dir().join(format!("obs-origins-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = Places {
            log: dir.join("daemon.log"),
            leads: dir.join("leads"),
            kept: dir.join("kept.json"),
        };
        std::fs::write(&p.log, LOG).unwrap();
        std::fs::create_dir_all(&p.leads).unwrap();
        let acts = json!({"rev": 1, "record": {"tasks": [
            {"agentId": "task", "leadId": "lead"},
            {"agentId": "far", "leadId": "lead"},
            {"leadId": "lead"},
        ]}});
        std::fs::write(p.leads.join("lead-acts.json"), acts.to_string()).unwrap();
        let question = "[question from session \"Mum\"] done?";
        let got = p.of(&[
            asked("kid", &["Review PR #12", question]),
            asked("mine", &["Fix the cart"]),
            asked("task", &["Build it", "and make it blue"]),
            asked("other", &["Hello"]),
        ]);
        let is = |by: Option<&str>, app, wrote| Origin {
            by: by.map(String::from),
            app,
            wrote,
            told: 0,
        };
        assert_eq!(got["kid"], is(Some("mum"), false, false));
        assert_eq!(got["mine"], is(None, true, false));
        assert_eq!(got["task"], is(Some("lead"), true, true));
        // Started by a lead here on another machine: only this one knows.
        assert_eq!(got["far"], is(Some("lead"), false, false));
        assert_eq!(got.get("other"), None);

        // nebula's log trimmed, and what you wrote gone from its list.
        std::fs::write(&p.log, "").unwrap();
        std::fs::remove_dir_all(&p.leads).unwrap();
        let later = [question; 10];
        let got = p.of(&[asked("kid", &later), asked("task", &later)]);
        assert_eq!(got["kid"], is(Some("mum"), false, false));
        assert_eq!(got["task"], is(Some("lead"), true, true));
        // Whatever words of yours it still has count, the first too by then.
        let mut words = later;
        words[0] = "what about the empty cart?";
        assert!(p.of(&[asked("kid", &words)])["kid"].wrote);
        // What it was told is remembered once gone from the list too.
        let news = "<pasted_content id=\"85ab\"> [observatory] stopped: Kid on cart";
        let at = asked("lead", &["Hello", news]).prompts[1].0;
        assert_eq!(p.of(&[asked("lead", &["Hello", news])])["lead"].told, at);
        assert_eq!(p.of(&[asked("lead", &later)])["lead"].told, at);
        let kept = std::fs::read_to_string(&p.kept).unwrap();
        assert!(!kept.contains("cart"), "no words are kept");
    }
}
