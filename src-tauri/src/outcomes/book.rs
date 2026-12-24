//! The tasks under way on this machine, and what's counted of each. Fed the
//! threads as nebula has them every few seconds (`look`) and each project's
//! pull requests as GitHub has them (`pulls`); a task that ended comes out as
//! its row (metrics/tasks.rs). Pure, with the clock handed in.

use super::github::Pull;
use crate::metrics::{tasks::Task, token, DAY_MS, KEEP_DAYS};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A wait shorter than this was answered by a rule, not by you.
const LEAST_WAIT_MS: i64 = 10_000;
/// Stretches of work kept: the latest say when it stopped. As many of the
/// messages that set it going again.
const SPANS: usize = 60;
/// Rows kept for a machine that counts but can't be reached.
const UNSENT: usize = 500;
/// Merged tasks looked at again for a merge undone, and for how long.
const UNDO_DAYS: i64 = 14;

/// A thread as nebula has it now.
#[derive(Clone, Debug, Default)]
pub struct SeenThread {
    pub id: String,
    pub agent: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub status: String,
    pub changed: i64,
    pub made: i64,
    /// When each message it was sent came, and whether you wrote it.
    pub sent: Vec<(i64, bool)>,
}

/// A worktree that isn't the main checkout, with its threads.
#[derive(Clone, Debug, Default)]
pub struct Seen {
    pub id: String,
    pub branch: String,
    pub repo: String,
    pub threads: Vec<SeenThread>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Thread {
    status: String,
    since: i64,
    /// Its latest message heard; 0 before its first, which began it.
    heard: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Work {
    pub repo: String,
    branch: String,
    from: i64,
    whole: bool,
    agent: String,
    model: Option<String>,
    effort: Option<String>,
    threads: BTreeMap<String, Thread>,
    /// Threads it has had, those gone since included.
    had: u32,
    /// Each stretch of work: from, to.
    spans: Vec<(i64, i64)>,
    work_ms: i64,
    waits: u32,
    wait_ms: i64,
    said: u32,
    /// When you wrote to it stopped: sent back, if a pull request was up.
    wrote: Vec<i64>,
    nudged: u32,
    /// Its pull requests still open, by number: it may be on another branch
    /// by the time they merge.
    open: Vec<u64>,
    /// Those that ended before, in this worktree.
    past: Vec<u64>,
    /// When its worktree went.
    gone: Option<i64>,
}

/// A merge that may yet be undone.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Merged {
    pub repo: String,
    pub commit: String,
    pub row: Task,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Book {
    /// When this began watching: a thread from before wasn't seen whole.
    pub since: i64,
    pub works: BTreeMap<String, Work>,
    pub merged: Vec<Merged>,
    /// Rows the machine that counts hasn't taken yet.
    pub unsent: Vec<Task>,
}

/// A task that ended, with the pull request to ask its checks of.
pub struct Ended {
    pub repo: String,
    pub pull: Option<Pull>,
    pub row: Task,
}

/// A short hash that names a thing without saying it.
pub fn hash(s: &str) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, s.as_bytes());
    digest.as_ref()[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

impl Work {
    fn begin(from: i64, whole: bool) -> Work {
        Work {
            from,
            whole,
            ..Work::default()
        }
    }

    /// A thread moved on from what it was doing.
    fn left(&mut self, was: &Thread, at: i64) {
        let ms = (at - was.since.max(self.from)).max(0);
        match was.status.as_str() {
            "running" => {
                self.work_ms += ms;
                self.spans.push((was.since, at));
                let extra = self.spans.len().saturating_sub(SPANS);
                self.spans.drain(..extra);
            }
            "needs_feedback" if ms >= LEAST_WAIT_MS => {
                self.waits += 1;
                self.wait_ms += ms;
            }
            _ => {}
        }
    }

    fn see(&mut self, t: &SeenThread, now: i64) {
        let Some(was) = self.threads.get(&t.id).cloned() else {
            // Begun before this worktree's last task ended: heard already.
            let heard = match t.made >= self.from && self.whole {
                true => 0,
                false => t.sent.iter().map(|m| m.0).max().unwrap_or(0),
            };
            let since = if t.changed > 0 { t.changed } else { now };
            let now_is = Thread {
                status: t.status.clone(),
                since,
                heard,
            };
            self.threads.insert(t.id.clone(), now_is);
            self.had += 1;
            return self.hear(t, false);
        };
        // Stopped: what you write next sets it going again. An answer it was
        // waiting on doesn't.
        let stopped = !["running", "needs_feedback"].contains(&was.status.as_str());
        if was.status != t.status {
            let at = if t.changed > was.since {
                t.changed
            } else {
                now
            };
            self.left(&was, at);
            if let Some(k) = self.threads.get_mut(&t.id) {
                (k.status, k.since) = (t.status.clone(), at);
            }
        }
        self.hear(t, stopped);
    }

    /// Count the messages that came since the last look.
    fn hear(&mut self, t: &SeenThread, stopped: bool) {
        let Some(k) = self.threads.get_mut(&t.id) else {
            return;
        };
        if k.heard == 0 {
            k.heard = t.sent.iter().map(|m| m.0).min().unwrap_or(0);
        }
        let heard = k.heard;
        let (yours, others): (Vec<&(i64, bool)>, Vec<_>) =
            t.sent.iter().filter(|m| m.0 > heard).partition(|m| m.1);
        k.heard = t.sent.iter().map(|m| m.0).max().unwrap_or(0).max(k.heard);
        self.said += yours.len() as u32;
        self.nudged += others.len() as u32;
        if stopped {
            self.wrote.extend(yours.first().map(|m| m.0));
            let extra = self.wrote.len().saturating_sub(SPANS);
            self.wrote.drain(..extra);
        }
    }

    /// How long it sat done by `end`: from its last stop, or from passing its
    /// review when that came later. None of it while a thread was at work.
    fn sat(&self, end: i64, pull: &Pull) -> i64 {
        let at_work = |t: &Thread| t.status == "running" && t.since <= end;
        if self.threads.values().any(at_work)
            || self.spans.iter().any(|(a, b)| *a <= end && *b > end)
        {
            return 0;
        }
        let stops = self.spans.iter().map(|s| s.1);
        let passed = pull.reviews.iter().filter(|r| r.1).map(|r| r.0);
        let last = stops.chain(passed).filter(|t| *t <= end).max();
        last.map_or(0, |t| end - t.max(self.from))
    }

    fn row(&self, id: &str, machine: &str, project: &str, end: &str, at: i64) -> Task {
        let most = KEEP_DAYS * DAY_MS;
        let word = |s: &Option<String>| s.as_deref().and_then(token);
        Task {
            id: hash(&format!("{machine} {id} {}", self.from)),
            m: token(machine).unwrap_or_else(|| "machine".into()),
            p: hash(&project.to_lowercase()),
            from: self.from.min(at),
            t: at,
            end: end.into(),
            agent: token(&self.agent).unwrap_or_else(|| "agent".into()),
            model: word(&self.model),
            effort: word(&self.effort),
            whole: self.whole,
            threads: self.had,
            work_ms: self.work_ms.min(most),
            waits: self.waits,
            wait_ms: self.wait_ms.min(most),
            said: self.said,
            nudged: self.nudged,
            ..Task::default()
        }
    }

    /// Whether it was one even without a pull request: something ran in it,
    /// and not only after its last one merged.
    fn a_task(&self) -> bool {
        let ran = self.work_ms > 0 || self.threads.values().any(|t| t.status != "fresh");
        ran && self.past.is_empty()
    }
}

impl Book {
    /// The threads as they are now.
    pub fn look(&mut self, seen: &[Seen], now: i64) {
        if self.since == 0 {
            self.since = now;
        }
        for s in seen.iter().filter(|s| !s.threads.is_empty()) {
            let first = s.threads.iter().min_by_key(|t| (t.made, &t.id));
            let Some(first) = first else { continue };
            let since = self.since;
            let w = self
                .works
                .entry(s.id.clone())
                .or_insert_with(|| match first.made {
                    0 => Work::begin(now, false),
                    made => Work::begin(made, made >= since),
                });
            // Its first thread's, as it is now: a model picked since counts.
            w.agent = first.agent.clone();
            w.model = first.model.clone().or(w.model.take());
            w.effort = first.effort.clone().or(w.effort.take());
            (w.repo, w.branch) = (s.repo.clone(), s.branch.clone());
            for t in &s.threads {
                w.see(t, now);
            }
            // Deleted while others of it stay.
            let here = |id: &String| s.threads.iter().any(|t| t.id == *id);
            let deleted: Vec<String> = w.threads.keys().filter(|id| !here(id)).cloned().collect();
            for was in deleted
                .iter()
                .filter_map(|id| w.threads.remove(id))
                .collect::<Vec<_>>()
            {
                w.left(&was, now);
            }
            w.gone = None;
        }
        for (id, w) in &mut self.works {
            let here = seen.iter().any(|s| s.id == *id && !s.threads.is_empty());
            if !here && w.gone.is_none() {
                w.gone = Some(now);
                for was in std::mem::take(&mut w.threads).into_values() {
                    w.left(&was, now);
                }
            }
        }
    }

    /// The projects with something GitHub could say more of.
    pub fn repos(&self) -> Vec<String> {
        let mut out: Vec<String> = self.works.values().map(|w| w.repo.clone()).collect();
        out.sort();
        out.dedup();
        out
    }

    /// What GitHub has of `repo`'s pull requests, `name` its name there. The
    /// tasks that ended are taken out of the book.
    pub fn pulls(
        &mut self,
        machine: &str,
        repo: &str,
        name: &str,
        pulls: &[Pull],
        now: i64,
    ) -> Vec<Ended> {
        let mut out = Vec::new();
        let since = self.since;
        let ids: Vec<String> = self.works.keys().cloned().collect();
        for id in ids {
            let Some(w) = self.works.get_mut(&id).filter(|w| w.repo == repo) else {
                continue;
            };
            let mut mine: Vec<&Pull> = pulls
                .iter()
                .filter(|p| p.branch == w.branch || w.open.contains(&p.number))
                .filter(|p| !w.past.contains(&p.number))
                .filter(|p| p.over.is_none_or(|(t, _)| t >= w.from))
                .collect();
            // Every one that's over, the first first: two can merge between asks.
            mine.sort_by_key(|p| (p.over.map_or(i64::MAX, |o| o.0), p.number));
            let last = mine.iter().map(|p| p.number).max();
            let before_it = out.len();
            for p in &mine {
                let Some((at, merged)) = p.over else { continue };
                w.past.push(p.number);
                w.open.retain(|n| *n != p.number);
                // Closed for another from the same worktree: one task still.
                if !merged && last > Some(p.number) {
                    continue;
                }
                let end = if merged { "merged" } else { "closed" };
                let mut row = w.row(&id, machine, name, end, at);
                let before = || p.reviews.iter().filter(|r| r.0 <= at);
                // With one that ended since the last ask, whose work was which
                // isn't known: it's all told of the first.
                row.whole &= out.len() == before_it;
                row.pr = Some(p.number);
                row.reviews = before().count() as u32;
                row.fails = before().filter(|r| !r.1).count() as u32;
                row.back = w.wrote.iter().filter(|t| **t > p.made && **t <= at).count() as u32;
                if merged {
                    row.sat_ms = w.sat(at, p).clamp(0, KEEP_DAYS * DAY_MS);
                }
                out.push(Ended {
                    repo: repo.into(),
                    pull: Some((*p).clone()),
                    row,
                });
                // What its threads do next is another task.
                let was = std::mem::take(w);
                *w = Work {
                    repo: was.repo,
                    branch: was.branch,
                    agent: was.agent,
                    model: was.model,
                    effort: was.effort,
                    had: was.threads.len() as u32,
                    threads: was.threads,
                    spans: was.spans,
                    open: was.open,
                    past: was.past,
                    gone: was.gone,
                    ..Work::begin(at, at >= since)
                };
            }
            for p in mine.iter().filter(|p| p.over.is_none()) {
                if !w.open.contains(&p.number) {
                    w.open.push(p.number);
                }
            }
            let Some(gone) = w.gone else { continue };
            if w.open.is_empty() {
                if w.a_task() {
                    let row = w.row(&id, machine, name, "none", gone);
                    out.push(Ended {
                        repo: repo.into(),
                        pull: None,
                        row,
                    });
                }
                self.works.remove(&id);
            } else if now - gone > UNDO_DAYS * DAY_MS {
                // Gone with its pull request left open.
                self.works.remove(&id);
            }
        }
        out
    }

    /// Keep an ended task's row to send, and to look at again if it merged.
    pub fn ended(&mut self, e: &Ended, sends: bool, now: i64) {
        let commit = e.pull.as_ref().and_then(|p| p.commit.clone());
        if let (Some(commit), "merged") = (commit, e.row.end.as_str()) {
            self.merged.push(Merged {
                repo: e.repo.clone(),
                commit,
                row: e.row.clone(),
            });
        }
        self.merged.retain(|m| now - m.row.t < UNDO_DAYS * DAY_MS);
        if sends {
            self.unsent.push(e.row.clone());
            let extra = self.unsent.len().saturating_sub(UNSENT);
            self.unsent.drain(..extra);
        }
    }
}
