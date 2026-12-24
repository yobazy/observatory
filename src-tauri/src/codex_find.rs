//! A Codex thread nebula never learned the session id of, found by its log.
//! Since Codex 0.178 the `codex` nebula starts is a front end to a shared
//! `codex app-server`, which runs the hooks without nebula's environment, so
//! the SessionStart hook that reports the id gives up (nebula#221). The
//! thread's rollout is still written: it's the first one, in the thread's
//! checkout, to start after the thread did that no other thread has.
//!
//! nebula puts an idle thread to sleep, and with no id to resume by, opens it
//! again as a new Codex with a new rollout. So while the thread's Codex runs,
//! its rollout is the one that started when that process did.
//!
//! The id nebula has can also be another agent's: a `claude -p` the thread
//! ran as a command reports to nebula as the thread. The app looks for the
//! thread's own then too (codexSession.ts).

use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// A rollout's own start time trails its process's by a second or two,
/// however late its first message writes the file. This much more covers a
/// slow start.
const OPENS_WITHIN_MS: i64 = 30_000;
/// The system tells a process's start to the second, or a little off.
const START_SLACK_MS: i64 = 5_000;

/// Whose rollout to look for.
pub(crate) struct Look<'a> {
    pub cwd: &'a str,
    /// When the thread was made.
    pub since: i64,
    /// Other threads' ids.
    pub taken: &'a [String],
    /// The id it was last found to have.
    pub current: Option<String>,
    /// Whether `current` is the one noted for it (codex_launch.rs).
    pub noted: bool,
    /// The Codex it has running; None while it's asleep.
    pub opened: Option<Opened>,
}

/// A thread's running Codex, as the system tells it.
pub(crate) struct Opened {
    /// When it started, in Unix ms.
    pub at: i64,
    /// `codex resume <id>` (the launcher's, codex_launch.rs) carries on in
    /// that conversation's rollout and starts none; `Some(None)` is a resume
    /// whose id its arguments don't give.
    pub resumed: Option<Option<String>>,
    /// When the other processes working in its folder started: any of them
    /// could be a Codex (a plain terminal's, or another thread's nebula
    /// hasn't told of yet), so one near a rollout leaves it a guess.
    pub others: Vec<i64>,
}

/// A thread's session, and whether that's known for sure, and so may be
/// noted for it to wake in (codex_launch.rs).
#[derive(Debug, PartialEq)]
pub(crate) struct Found {
    pub id: String,
    pub sure: bool,
}

/// The session a thread is most likely in. While its Codex runs: the one
/// it was resumed in, or the rollout that started with it, when nothing
/// else working in its folder could have started that one. Asleep: the
/// one noted for it, else the earliest rollout there after it was made.
/// Anything else keeps what it had, and isn't sure.
pub(crate) fn session_for(root: &Path, look: &Look) -> Option<Found> {
    let found = |id: String, sure: bool| Found { id, sure };
    let Some(o) = &look.opened else {
        return match &look.current {
            Some(id) if look.noted => Some(found(id.clone(), true)),
            _ => first_between(root, look, look.since, None).map(|(id, _)| found(id, true)),
        };
    };
    let new = match &o.resumed {
        Some(Some(id)) => return Some(found(id.clone(), true)),
        Some(None) => None,
        None => first_between(
            root,
            look,
            o.at - START_SLACK_MS,
            Some(o.at + OPENS_WITHIN_MS),
        ),
    };
    let could_have = |at: i64| {
        o.others
            .iter()
            .any(|&other| other - START_SLACK_MS <= at && at <= other + OPENS_WITHIN_MS)
    };
    match new {
        Some((id, at)) if !could_have(at) => Some(found(id, true)),
        _ => look
            .current
            .clone()
            .or_else(|| first_between(root, look, look.since, Some(o.at)).map(|(id, _)| id))
            .map(|id| found(id, false)),
    }
}

/// The earliest rollout in `look`'s folder to start from `since` to `until`
/// (no end if None), leaving out the taken ones: its id and start (Unix ms).
fn first_between(
    root: &Path,
    look: &Look,
    since: i64,
    until: Option<i64>,
) -> Option<(String, i64)> {
    let since = chrono::DateTime::from_timestamp_millis(since)?;
    let until = match until {
        Some(ms) => Some(stamp(chrono::DateTime::from_timestamp_millis(ms)?)),
        None => None,
    };
    // Day folders are named in local time; a day before the UTC one covers any zone.
    let first_day = (since - chrono::Duration::days(1))
        .format("%Y/%m/%d")
        .to_string();
    let since = stamp(since);
    let cwd = look.cwd.trim_end_matches('/');
    days(root, &first_day)
        .into_iter()
        .flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|p| meta(&p))
        .filter(|(id, at, dir)| {
            dir.trim_end_matches('/') == cwd
                && at.as_str() >= since.as_str()
                && until.as_ref().is_none_or(|u| at <= u)
                && !look.taken.contains(id)
        })
        .min_by(|a, b| a.1.cmp(&b.1))
        .and_then(|(id, at, _)| Some((id, parse_ms(&at)?)))
}

fn parse_ms(at: &str) -> Option<i64> {
    Some(
        chrono::DateTime::parse_from_rfc3339(at)
            .ok()?
            .timestamp_millis(),
    )
}

/// A time as a rollout's first line writes it, less its fraction.
fn stamp(at: chrono::DateTime<chrono::Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// The `YYYY/MM/DD` folders under `root` from `first` on.
fn days(root: &Path, first: &str) -> Vec<PathBuf> {
    let mut out = vec![];
    for y in subdirs(root) {
        for m in subdirs(&y) {
            for d in subdirs(&m) {
                let name = d
                    .strip_prefix(root)
                    .ok()
                    .and_then(|p| p.to_str())
                    .map(|s| s.replace('\\', "/"));
                if name.is_some_and(|n| n.as_str() >= first) {
                    out.push(d);
                }
            }
        }
    }
    out
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect()
}

/// A rollout's id, start time and folder, from its first line. A subagent's
/// rollout (a `thread_source` other than the user) isn't a thread's own.
fn meta(path: &Path) -> Option<(String, String, String)> {
    let mut line = String::new();
    BufReader::new(std::fs::File::open(path).ok()?)
        .read_line(&mut line)
        .ok()?;
    let v: Value = serde_json::from_str(&line).ok()?;
    if v.get("type")?.as_str()? != "session_meta" {
        return None;
    }
    let p = v.get("payload")?;
    if p.get("thread_source")
        .and_then(|s| s.as_str())
        .is_some_and(|s| s != "user")
    {
        return None;
    }
    let get = |k: &str| p.get(k).and_then(|x| x.as_str()).map(str::to_string);
    Some((get("id")?, get("timestamp")?, get("cwd")?))
}

/// `session_for` in Codex's own sessions folder. What it's sure of is
/// noted for `agent`'s next start (codex_launch.rs), so it wakes in the
/// conversation the Read view shows. An app from before that names no agent.
#[tauri::command]
pub async fn codex_session_for(
    cwd: String,
    since: i64,
    taken: Vec<String>,
    agent: Option<String>,
    current: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::codex_log::sessions_root()?;
        let agent = agent.as_deref();
        let notes = crate::permission_hooks::config_path()
            .ok()
            .map(|c| crate::codex_launch::found_dir(&c));
        let noted = notes
            .as_deref()
            .zip(agent)
            .and_then(|(dir, a)| crate::codex_launch::noted(dir, a));
        let look = Look {
            cwd: &cwd,
            since,
            taken: &taken,
            noted: noted.is_some(),
            current: noted.or(current),
            opened: agent.and_then(|a| opened(a, &cwd)),
        };
        let found = session_for(&root, &look)?;
        if let (true, Some(agent), Some(dir)) = (found.sure, agent, &notes) {
            if let Err(e) = crate::codex_launch::note(dir, agent, &found.id) {
                eprintln!("codex: {e}");
            }
        }
        Some(found.id)
    })
    .await
    .map_err(|e| e.to_string())
}

/// The Codex thread `agent` has running in `cwd`, as the system tells it.
fn opened(agent: &str, cwd: &str) -> Option<Opened> {
    let cli = crate::load::procs::cli(agent)?;
    let resumed = resumed(&cli.args);
    let others = match resumed {
        Some(_) => vec![],
        None => crate::load::procs::started_in(Path::new(cwd.trim_end_matches('/')), cli.pid),
    };
    Some(Opened {
        at: cli.at,
        resumed,
        others,
    })
}

/// The id in `codex … resume <id> …`: Some(None) for a resume that names
/// none (`--last`) or one of Claude Code's, which Codex is about to refuse;
/// None when it's no resume.
fn resumed(args: &[String]) -> Option<Option<String>> {
    let at = args.iter().skip(1).position(|a| a == "resume")? + 1;
    let id = args.get(at + 1);
    Some(
        id.filter(|a| !a.starts_with('-') && !is_claudes(a))
            .cloned(),
    )
}

/// Whether a session id is Claude Code's: those are random UUIDs (version
/// 4), and Codex's are made from the time (version 7).
fn is_claudes(id: &str) -> bool {
    id.len() == 36 && id.as_bytes()[14] == b'4'
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rollout(root: &Path, day: &str, id: &str, at: &str, cwd: &str, source: &str) {
        let dir = root.join(day);
        std::fs::create_dir_all(&dir).unwrap();
        let line = serde_json::json!({ "timestamp": at, "type": "session_meta",
            "payload": { "id": id, "timestamp": at, "cwd": cwd, "thread_source": source } });
        std::fs::write(
            dir.join(format!("rollout-x-{id}.jsonl")),
            format!("{line}\n{{}}\n"),
        )
        .unwrap();
    }

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("obs-codex-find-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn ms(iso: &str) -> i64 {
        chrono::DateTime::parse_from_rfc3339(iso)
            .unwrap()
            .timestamp_millis()
    }

    fn look<'a>(cwd: &'a str, since: i64, taken: &'a [String]) -> Look<'a> {
        Look {
            cwd,
            since,
            taken,
            current: None,
            noted: false,
            opened: None,
        }
    }

    #[test]
    fn finds_the_first_rollout_in_the_checkout_after_the_thread_started() {
        let dir = scratch("first");
        let root = dir.as_path();
        rollout(
            root,
            "2026/12/16",
            "before",
            "2026-12-17T03:00:00.000Z",
            "/repo",
            "user",
        );
        rollout(
            root,
            "2026/12/16",
            "other-dir",
            "2026-12-17T03:29:00.000Z",
            "/elsewhere",
            "user",
        );
        rollout(
            root,
            "2026/12/16",
            "sub",
            "2026-12-17T03:29:10.000Z",
            "/repo",
            "subagent",
        );
        rollout(
            root,
            "2026/12/16",
            "mine",
            "2026-12-17T03:29:30.000Z",
            "/repo",
            "user",
        );
        rollout(
            root,
            "2026/12/16",
            "later",
            "2026-12-17T03:40:00.000Z",
            "/repo",
            "user",
        );
        let since = ms("2026-12-17T03:28:56Z");
        assert_eq!(
            id(root, &look("/repo/", since, &[])).as_deref(),
            Some("mine")
        );
        // Another thread has it: the next one is this thread's.
        assert_eq!(
            id(root, &look("/repo", since, &["mine".into()])).as_deref(),
            Some("later")
        );
        assert_eq!(id(root, &look("/nowhere", since, &[])), None);
    }

    #[test]
    fn leaves_out_days_before_the_thread() {
        let dir = scratch("days");
        let root = dir.as_path();
        // Mis-dated, in a folder two days before: not looked in.
        rollout(
            root,
            "2026/12/14",
            "old",
            "2026-12-17T04:00:00.000Z",
            "/repo",
            "user",
        );
        rollout(
            root,
            "2026/12/17",
            "new",
            "2026-12-17T05:00:00.000Z",
            "/repo",
            "user",
        );
        assert_eq!(
            id(root, &look("/repo", ms("2026-12-17T03:00:00Z"), &[])).as_deref(),
            Some("new")
        );
    }

    fn id(root: &Path, look: &Look) -> Option<String> {
        session_for(root, look).map(|f| f.id)
    }

    /// What a look finds, and whether it's sure enough to note.
    fn found(root: &Path, look: &Look) -> Option<(String, bool)> {
        session_for(root, look).map(|f| (f.id, f.sure))
    }

    /// The thread from nebula#221 (made 2026-12-19T07:21:56Z), its first
    /// rollout "slept" and its folder /repo, with these rollouts besides.
    fn reopened(name: &str, rollouts: &[(&str, &str)]) -> PathBuf {
        let dir = scratch(name);
        rollout(
            &dir,
            "2026/12/19",
            "slept",
            "2026-12-19T07:21:59.100Z",
            "/repo",
            "user",
        );
        for (id, at) in rollouts {
            rollout(&dir, "2026/12/19", id, at, "/repo", "user");
        }
        dir
    }

    fn opened(at: &str, resumed: Option<Option<&str>>, others: &[&str]) -> Option<Opened> {
        Some(Opened {
            at: ms(at),
            resumed: resumed.map(|r| r.map(str::to_string)),
            others: others.iter().map(|o| ms(o)).collect(),
        })
    }

    fn thread<'a>(current: Option<&str>, opened: Option<Opened>) -> Look<'a> {
        Look {
            current: current.map(str::to_string),
            noted: current.is_some(),
            opened,
            ..look("/repo", ms("2026-12-19T07:21:56Z"), &[])
        }
    }

    #[test]
    fn a_resume_is_read_from_codexs_arguments() {
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let launched = args(&[
            "codex",
            "--no-daemon",
            "resume",
            "01a2-9142",
            "--cd",
            "/repo",
            "--yolo",
        ]);
        assert_eq!(resumed(&launched), Some(Some("01a2-9142".into())));
        assert_eq!(resumed(&args(&["codex", "resume", "--last"])), Some(None));
        // What nebula resumes by once a `claude -p` has reported as the thread.
        let claudes = args(&["codex", "resume", "eebfe442-2d16-4432-adea-78f50b56a1e7"]);
        assert_eq!(resumed(&claudes), Some(None));
        let own = "01a29605-b058-7e82-9025-83c3c80b015b";
        assert_eq!(
            resumed(&args(&["codex", "resume", own])),
            Some(Some(own.into()))
        );
        assert_eq!(resumed(&args(&["codex", "--yolo"])), None);
        // The program's own name isn't the subcommand.
        assert_eq!(resumed(&args(&["resume"])), None);
    }

    #[test]
    fn a_thread_opened_again_is_in_the_rollout_its_new_codex_started() {
        let dir = reopened("again", &[("now", "2026-12-20T02:22:44.719Z")]);
        let root = dir.as_path();
        let fresh = || opened("2026-12-20T02:22:43Z", None, &[]);
        let now = Some(("now".to_string(), true));
        assert_eq!(found(root, &thread(Some("slept"), fresh())), now);
        assert_eq!(found(root, &thread(None, fresh())), now);
        // Asleep again: still the one it was last in.
        assert_eq!(id(root, &thread(Some("now"), None)).as_deref(), Some("now"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_resumed_thread_keeps_its_conversation_beside_a_codex_in_a_plain_terminal() {
        // Woken by the launcher as `codex resume mine` at 02:22:43, which
        // starts no rollout; 20 s later Codex starts in a terminal there.
        let dir = reopened("resumed", &[("other", "2026-12-20T02:23:03.500Z")]);
        let root = dir.as_path();
        let woke = |others: &[&str]| opened("2026-12-20T02:22:43Z", Some(Some("mine")), others);
        let mine = Some(("mine".to_string(), true));
        assert_eq!(
            found(root, &thread(Some("mine"), woke(&["2026-12-20T02:23:02Z"]))),
            mine
        );
        // Gone from the list already, or the app just started: its arguments say.
        assert_eq!(found(root, &thread(None, woke(&[]))), mine);
        // A resume that names no id: kept as it was, and not noted.
        let unnamed = opened("2026-12-20T02:22:43Z", Some(None), &[]);
        assert_eq!(
            found(root, &thread(Some("mine"), unnamed)),
            Some(("mine".to_string(), false))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rollout_another_codex_could_have_started_is_only_a_guess() {
        // Opened again at 02:22:43 with nothing said yet; a Codex in a plain
        // terminal there starts at 02:22:49 and writes its rollout.
        let dir = reopened("plain", &[("other", "2026-12-20T02:22:50.200Z")]);
        let root = dir.as_path();
        let beside = || opened("2026-12-20T02:22:43Z", None, &["2026-12-20T02:22:49Z"]);
        assert_eq!(
            found(root, &thread(Some("mine"), beside())),
            Some(("mine".to_string(), false))
        );
        // With nothing found before, it reads as the first, but isn't noted.
        assert_eq!(
            found(root, &thread(None, beside())),
            Some(("slept".to_string(), false))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_thread_not_yet_reported_keeps_its_rollout_from_a_quiet_one() {
        // Another thread starts its Codex there 20 s after this one opened;
        // nebula hasn't told its id, so it isn't taken yet.
        let dir = reopened("unreported", &[("theirs", "2026-12-20T02:23:04.100Z")]);
        let root = dir.as_path();
        let quiet = opened("2026-12-20T02:22:43Z", None, &["2026-12-20T02:23:03Z"]);
        assert_eq!(
            found(root, &thread(Some("mine"), quiet)),
            Some(("mine".to_string(), false))
        );
        // Long after it opened, a rollout isn't its own whatever else runs.
        let later = reopened("later", &[("theirs", "2026-12-20T02:30:00.000Z")]);
        let quiet = opened("2026-12-20T02:22:43Z", None, &[]);
        assert_eq!(
            id(later.as_path(), &thread(Some("mine"), quiet)).as_deref(),
            Some("mine")
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&later);
    }
}
