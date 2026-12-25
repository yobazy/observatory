//! Which of this machine's finished threads ended on a question, for the
//! context file: nebula calls them finished, and the apps' Decisions, which
//! reads the reply, isn't here. The end of each one's log is read once per
//! time it finishes, a few a tick, with the reader the clean up judges by
//! (autoclean/word.rs). What you put away in an app's Decisions isn't known
//! here, so it still counts.

use crate::autoclean::{
    reply::{asks_you, prose},
    word::last_word,
};
use crate::serve::answer::{clip, first_sentence, plain, questions_in, sentence_end};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Logs read in one tick, the newest first: a first look at a long list is
/// spread out.
const READS: usize = 4;
/// Finished longer ago than this, what it asked is stale (waiting.ts's
/// STALE_MS).
const STALE_MS: i64 = 14 * 24 * 3_600_000;
/// A log with no clear end just after its thread finished may still be being
/// written: read again until this long after.
const SETTLE_MS: i64 = 60_000;

/// A finished thread, and the conversation it's in.
#[derive(Clone, Debug)]
pub struct Finished {
    pub agent: String,
    pub session: String,
    pub kind: String,
    /// When it finished (ms).
    pub at: i64,
}

/// What a finished thread's last reply says.
#[derive(Clone, Debug, Default, PartialEq)]
struct Said {
    /// What it asks you ("" when it isn't one sentence), none for nothing.
    asks: Option<String>,
    /// Its headline, and what it marks as broken or left.
    headline: String,
}

/// What each said, by thread, with when it had finished as it was read.
#[derive(Default)]
pub struct Asking {
    read: HashMap<String, (i64, Said)>,
}

/// The dots a status line is written with; the first two need telling.
const DOTS: [char; 7] = ['🔴', '🟠', '✅', '⚪', '🟡', '🟢', '🔵'];

/// What `line` marks as broken or left (🔴, 🟠), wherever in it the dot is: a
/// list, a heading, a table's cell, after a sentence. "CI: 🔴 failing" keeps
/// what the dot is about.
fn marks_in(line: &str) -> Vec<String> {
    let line = plain(line);
    let line = match line.strip_prefix('|') {
        Some(row) => row.split('|').map(str::trim).collect::<Vec<_>>().join(" "),
        None => line,
    };
    let number = line.trim_start_matches(|c: char| c.is_ascii_digit());
    let line = match number.strip_prefix(['.', ')']) {
        Some(rest) if number.len() < line.len() => rest,
        _ => &line,
    };
    let mut out = Vec::new();
    for part in line.split('·') {
        let dots: Vec<(usize, char)> = part
            .char_indices()
            .filter(|(_, c)| DOTS.contains(c))
            .collect();
        for (k, &(at, dot)) in dots.iter().enumerate() {
            if !matches!(dot, '🔴' | '🟠') {
                continue;
            }
            let after = &part[at + dot.len_utf8()..dots.get(k + 1).map_or(part.len(), |d| d.0)];
            let after = after.trim_start_matches('\u{fe0f}').trim();
            // The sentence it's in, unless another dot's words come before it.
            let mut before = if k == 0 { part[..at].trim() } else { "" };
            while !before.is_empty() {
                let end = sentence_end(before);
                let whole = before[..end].ends_with(['.', '!', '?']);
                if !whole {
                    break;
                }
                before = before[end..].trim();
            }
            let said = format!("{before} {dot} {}", &after[..sentence_end(after)]);
            let said = said.trim();
            if said.chars().count() > 1 {
                out.push(clip(said, 110));
            }
        }
    }
    out
}

/// What a reply reports: its first sentence, then what it marks as broken,
/// then as left, so a failing check isn't passed over for a good headline.
fn reported(reply: &str) -> String {
    let mut marks: Vec<String> = prose(reply).into_iter().flat_map(marks_in).collect();
    marks.sort_by_key(|m| !m.contains('🔴'));
    let mut out = first_sentence(reply, if marks.is_empty() { 160 } else { 110 });
    for m in marks {
        let start: String = m.chars().take(40).collect();
        if !out.contains(&start) {
            out = format!("{out} · {m}");
        }
    }
    clip(&out, 240)
}

/// What the thread whose log this is asks you ("" when it isn't one
/// sentence), none for nothing; or the log has no clear end.
fn asked(log: &Path, codex: bool) -> Result<Said, String> {
    let word = last_word(log, codex)?;
    let headline = reported(&word.reply);
    let asks = asks_you(&word).then(|| {
        let q = questions_in(&word.reply, 200);
        // Cut short, several in a row still say what they ask.
        if q.ends_with('?') || (q.ends_with('…') && q.contains('?')) {
            q
        } else {
            String::new()
        }
    });
    Ok(Said { asks, headline })
}

impl Asking {
    /// Read the ones of `threads` that finished since they were last read.
    pub async fn catch_up(&mut self, threads: Vec<Finished>, now: i64) {
        let log = |f: &Finished| {
            crate::thread_edits::thread_log_path(f.session.clone(), Some(f.kind.clone()))
                .map(PathBuf::from)
        };
        self.catch_up_in(threads, now, log).await
    }

    async fn catch_up_in(
        &mut self,
        mut threads: Vec<Finished>,
        now: i64,
        log: impl Fn(&Finished) -> Option<PathBuf> + Send + 'static,
    ) {
        threads.retain(|f| now - f.at < STALE_MS && (f.kind == "claude" || f.kind == "codex"));
        self.read
            .retain(|id, (at, _)| threads.iter().any(|f| f.agent == *id && f.at == *at));
        threads.retain(|f| !self.read.contains_key(&f.agent));
        threads.sort_by_key(|f| std::cmp::Reverse(f.at));
        threads.truncate(READS);
        if threads.is_empty() {
            return;
        }
        let got = tauri::async_runtime::spawn_blocking(move || {
            let read = |f: Finished| {
                let path = log(&f).ok_or("no log".to_string());
                let got = path.and_then(|p| asked(&p, f.kind == "codex"));
                (f, got)
            };
            threads.into_iter().map(read).collect::<Vec<_>>()
        })
        .await
        .unwrap_or_default();
        for (f, got) in got {
            if got.is_ok() || now - f.at >= SETTLE_MS {
                self.read.insert(f.agent, (f.at, got.unwrap_or_default()));
            }
        }
    }

    /// The threads that ask you something, with what.
    pub fn now(&self) -> HashMap<String, String> {
        self.read
            .iter()
            .filter_map(|(id, (_, s))| Some((id.clone(), s.asks.clone()?)))
            .collect()
    }

    /// What each finished thread reported, in a sentence.
    pub fn headlines(&self) -> HashMap<String, String> {
        self.read
            .iter()
            .filter(|(_, (_, s))| !s.headline.is_empty())
            .map(|(id, (_, s))| (id.clone(), s.headline.clone()))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Logs(PathBuf);
    impl Logs {
        fn new(name: &str) -> Logs {
            let dir =
                std::env::temp_dir().join(format!("obs-asking-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Logs(dir)
        }
        /// A log of one exchange, ending on `reply`; none for a prompt alone.
        fn write(&self, id: &str, reply: Option<&str>) {
            let mut text = format!(
                "{}\n",
                json!({"type": "user", "message": {"content": "go"}})
            );
            if let Some(r) = reply {
                let said = json!({"type": "assistant", "message": {"content": [{"type": "text", "text": r}]}});
                text.push_str(&format!("{said}\n"));
            }
            std::fs::write(self.0.join(id), text).unwrap();
        }
        fn catch_up(
            &self,
            a: &mut Asking,
            threads: &[(&str, i64)],
            now: i64,
        ) -> Vec<(String, String)> {
            let threads = threads
                .iter()
                .map(|(id, at)| Finished {
                    agent: id.to_string(),
                    session: id.to_string(),
                    kind: "claude".into(),
                    at: *at,
                })
                .collect();
            let dir = self.0.clone();
            let log = move |f: &Finished| Some(dir.join(&f.session));
            tauri::async_runtime::block_on(a.catch_up_in(threads, now, log));
            let mut now: Vec<_> = a.now().into_iter().collect();
            now.sort();
            now
        }
    }
    impl Drop for Logs {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn pair(id: &str, q: &str) -> (String, String) {
        (id.into(), q.into())
    }

    #[test]
    fn only_a_reply_that_needs_you_waits_with_its_question() {
        let logs = Logs::new("which");
        logs.write("choice", Some("**Built**\n\n**Needs you**\n1. Ship today?  A today · B Monday\n\n🟠 Keep open: waiting on 1"));
        logs.write("two", Some("**Needs you**\n\n1. **Which wins?**\n   A The newest · B Both\n2. Sync on mobile data?  A Yes · B Wi-Fi only\n\n🟠 Keep open: waiting on 1 and 2"));
        logs.write(
            "do",
            Some(
                "**Built**\n\n**Needs you**\nTurn on Remote Login.\n\n🟠 Keep open: waiting on you",
            ),
        );
        logs.write(
            "done",
            Some("**Built**\n\n**Needs you**\nNothing.\n\n✅ Safe to close"),
        );
        // Something left for you, but it's done with: Decisions doesn't list it.
        logs.write(
            "safe",
            Some("**Built**\n\n**Needs you**\nReopen the app.\n\n✅ Safe to close"),
        );
        logs.write("aside", Some("**Built**\n\nWant the old page back too?"));
        let mut a = Asking::default();
        logs.catch_up(&mut a, &[("choice", 1), ("do", 2)], 10);
        let threads = [
            ("choice", 1),
            ("do", 2),
            ("done", 3),
            ("safe", 4),
            ("aside", 5),
            ("two", 6),
        ];
        assert_eq!(
            logs.catch_up(&mut a, &threads, 10),
            vec![
                pair("choice", "Ship today?"),
                pair("do", ""),
                pair("two", "Which wins? Sync on mobile data?"),
            ]
        );
        let said = a.headlines();
        assert_eq!((said["done"].as_str(), said.len()), ("Built", 6));
    }

    #[test]
    fn a_report_keeps_what_it_marks_as_broken_beside_its_headline() {
        let card = "**Import is live**\n✅ merged · 🔴 e2e failing on main\n\nDetails.\n\n**🟠 Keep open: CI is red**";
        assert_eq!(
            reported(card),
            "Import is live · 🔴 e2e failing on main · 🟠 Keep open: CI is red"
        );
        assert_eq!(reported("Fixed it. Tests pass."), "Fixed it.");
    }

    #[test]
    fn a_red_dot_is_reported_wherever_in_the_reply_it_is() {
        for (reply, report) in [
            (
                "**Import built**\n\n- 🔴 CI failing on 3 date tests",
                "Import built · 🔴 CI failing on 3 date tests",
            ),
            (
                "Three things looked at.\n\n1. ✅ Docs\n2. 🔴 CI fails on main",
                "Three things looked at. · 🔴 CI fails on main",
            ),
            (
                "Import built\n\n## 🔴 CI is failing",
                "Import built · 🔴 CI is failing",
            ),
            (
                "Import built. 🔴 CI is failing. I'll look later.",
                "Import built. · 🔴 CI is failing.",
            ),
            (
                "Import built.\n\nCI: 🔴 failing on 3 tests",
                "Import built. · CI: 🔴 failing on 3 tests",
            ),
            (
                "Import built.\n\n| Check | State |\n|---|---|\n| CI | 🔴 failing |\n| Docs | ✅ |",
                "Import built. · CI 🔴 failing",
            ),
            (
                "✅ built 🔴 e2e failing 🟠 waiting on you",
                "✅ built 🔴 e2e failing 🟠 waiting on you",
            ),
            // Its own words, not a log it shows.
            ("Import built.\n\n```\n🔴 1 failed\n```", "Import built."),
            ("🔴 CI fails on main.", "🔴 CI fails on main."),
        ] {
            assert_eq!(reported(reply), report, "{reply}");
        }
        // What's broken is there though a long headline and what's left come first.
        let long = "word ".repeat(60);
        let got = reported(&format!("{long}\n\n🟠 {long}\n\n🔴 CI is failing"));
        assert!(got.contains("🔴 CI is failing"), "{got}");
    }

    #[test]
    fn each_is_read_once_per_finish_a_few_at_a_time_and_not_when_stale() {
        let logs = Logs::new("once");
        let ask = "**Needs you**\n1. Ship today?  A today · B Monday";
        let ids = ["t1", "t2", "t3", "t4", "t5"];
        ids.iter().for_each(|id| logs.write(id, Some(ask)));
        let threads: Vec<(&str, i64)> = ids.iter().zip(1..).map(|(id, at)| (*id, at)).collect();
        let mut a = Asking::default();
        let ask_of =
            |ids: &[&str]| -> Vec<_> { ids.iter().map(|i| pair(i, "Ship today?")).collect() };
        // The newest four, then the one left.
        assert_eq!(logs.catch_up(&mut a, &threads, 10), ask_of(&ids[1..]));
        assert_eq!(logs.catch_up(&mut a, &threads, 20), ask_of(&ids));
        // Its log moving on alone isn't a new finish; finishing again is.
        logs.write("t5", Some("Done.\n\n✅ Safe to close"));
        assert_eq!(logs.catch_up(&mut a, &threads, 30), ask_of(&ids));
        let mut moved = threads.clone();
        moved[4].1 = 25;
        assert_eq!(logs.catch_up(&mut a, &moved, 40), ask_of(&ids[..4]));
        // Gone from the list, or two weeks on, it asks nothing.
        assert_eq!(logs.catch_up(&mut a, &moved[..1], 50), ask_of(&ids[..1]));
        assert_eq!(logs.catch_up(&mut a, &moved[..1], 1 + STALE_MS), vec![]);
    }

    #[test]
    fn a_log_still_being_written_is_read_again() {
        let logs = Logs::new("late");
        logs.write("t1", None);
        let mut a = Asking::default();
        assert_eq!(logs.catch_up(&mut a, &[("t1", 0)], 5_000), vec![]);
        logs.write("t1", Some("1. Ship today?  A today · B Monday"));
        assert_eq!(
            logs.catch_up(&mut a, &[("t1", 0)], 15_000),
            vec![pair("t1", "Ship today?")]
        );
    }
}
