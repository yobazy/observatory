//! What the watcher does about the mail now: who to tell they have some, and
//! who to tell that a thread they count on went quiet. Pure, with the time
//! handed in, so the tests run on fixed times.

use super::store::{Kind, Link, Message};
use super::Person;
use std::collections::HashMap;

/// A turn this fresh over may be about to start another: a queued follow-up
/// of yours goes in first.
const SETTLE: i64 = 2_000;
/// A thread just made gets this long to take its first prompt.
const START: i64 = 20_000;
/// Told it has mail, a thread is told again after this long, three times.
const AGAIN: i64 = 90_000;
const POINTS: i64 = 3;
/// A thread over for this long without a word has stopped.
const QUIET: i64 = 10_000;
/// One that hasn't taken its task in this long is held up starting.
const NO_START: i64 = 60_000;
/// One the daemon doesn't list this long after it was made is gone.
const GONE: i64 = 60_000;

/// What a notice settles, so it's sent once.
#[derive(Clone, Debug, PartialEq)]
pub enum Mark {
    Message(i64),
    Stopped(String),
    /// Nothing more will come of it.
    Closed(String),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    /// Tell `to` it has `count` messages.
    Point { to: String, count: usize },
    /// Tell `to` about the thread `about`.
    Notice {
        to: String,
        about: String,
        body: String,
        mark: Mark,
    },
    /// A thread told on as stopped is at work again.
    Back { worker: String },
}

pub struct Now<'a> {
    pub at: i64,
    pub people: &'a HashMap<String, Person>,
    pub unread: &'a [Message],
    /// Questions with no reply.
    pub unanswered: &'a [Message],
    pub links: &'a [Link],
    pub cmd: &'a str,
}

impl Now<'_> {
    fn there(&self, id: &str) -> Option<&Person> {
        self.people.get(id).filter(|p| !p.archived)
    }

    /// Whether mail can still reach `id`.
    fn reachable(&self, id: &str) -> bool {
        self.there(id).is_some_and(|p| p.status != "terminated")
    }

    fn idle_for(&self, p: &Person, ms: i64) -> bool {
        p.idle() && self.at - p.changed_at >= ms
    }

    /// Whether `id` has a reason to be quiet: mail to read, an answer to
    /// come, or a thread of its own at work.
    fn waiting(&self, id: &str) -> bool {
        self.unread.iter().any(|m| m.to == id)
            || self
                .unanswered
                .iter()
                .any(|q| q.from == id && !q.noticed && self.reachable(&q.to))
            || self
                .links
                .iter()
                .any(|l| l.starter == id && l.done_at.is_none() && l.stopped_at.is_none())
    }
}

pub fn acts(n: &Now) -> Vec<Act> {
    let mut out = Vec::new();
    stopped(n, &mut out);
    unheard(n, &mut out);
    points(n, &mut out);
    out
}

/// Threads another started that stopped without saying they're done.
fn stopped(n: &Now, out: &mut Vec<Act>) {
    for l in n.links.iter().filter(|l| l.done_at.is_none()) {
        let worker = n.there(&l.worker);
        if l.stopped_at.is_some() {
            if worker.is_some_and(|p| p.begun && !p.idle()) {
                out.push(Act::Back {
                    worker: l.worker.clone(),
                });
            }
            continue;
        }
        if n.there(&l.starter).is_none() {
            continue;
        }
        let look = format!("See where it got to: nebula read {} --lines 60", l.worker);
        let (body, mark) = match worker {
            None if n.at - l.at < GONE => continue,
            None => (
                "It was archived or deleted before it said it was done.".to_string(),
                Mark::Closed(l.worker.clone()),
            ),
            Some(p) if !p.begun && matches!(p.status.as_str(), "fresh" | "running") => {
                if n.at - l.at < NO_START {
                    continue;
                }
                (
                    "It hasn't started on its task. Its CLI is probably asking the user to trust the folder or sign in: tell them to open that thread and answer it. It carries on from there.".to_string(),
                    Mark::Stopped(l.worker.clone()),
                )
            }
            Some(p) => {
                if !n.idle_for(p, QUIET) || p.changed_at < l.at || n.waiting(&p.id) {
                    continue;
                }
                let how = match p.status.as_str() {
                    "terminated" => "Its CLI quit before it said it was done.",
                    "disconnected" => "It was cut off before it said it was done.",
                    _ => "It stopped without saying it was done.",
                };
                (
                    format!(
                        "{how} {look}\nSend it on with: {} team send {} \"<what next>\"",
                        n.cmd, l.worker
                    ),
                    Mark::Stopped(l.worker.clone()),
                )
            }
        };
        out.push(Act::Notice {
            to: l.starter.clone(),
            about: l.worker.clone(),
            body,
            mark,
        });
    }
}

/// Messages that never reached anyone, and questions read and left.
fn unheard(n: &Now, out: &mut Vec<Act>) {
    let mut tell = |m: &Message, body: String| {
        if n.there(&m.from).is_some() {
            out.push(Act::Notice {
                to: m.from.clone(),
                about: m.to.clone(),
                body,
                mark: Mark::Message(m.id),
            });
        }
    };
    let sent = |m: &Message| m.kind != Kind::Notice && !m.noticed;
    for m in n.unread.iter().filter(|m| sent(m)) {
        if !n.reachable(&m.to) {
            // Just made, and not in the daemon's list yet.
            if n.at - m.at >= GONE {
                tell(
                    m,
                    format!("It's gone, so your message {} was never read.", m.id),
                );
            }
        } else if m.points >= POINTS && m.pointed_at.is_some_and(|at| n.at - at >= AGAIN) {
            tell(
                m,
                format!(
                    "It was told {POINTS} times about your message {} and hasn't read it.",
                    m.id
                ),
            );
        }
    }
    for q in n.unanswered.iter().filter(|q| sent(q)) {
        let (Some(read), Some(p)) = (q.read_at, n.there(&q.to)) else {
            continue;
        };
        // One it started is told on by stopped(), which says more.
        let mine = n
            .links
            .iter()
            .any(|l| l.worker == q.to && l.starter == q.from && l.done_at.is_none());
        if !mine && p.changed_at > read && n.idle_for(p, QUIET) && !n.waiting(&p.id) {
            tell(
                q,
                format!(
                    "It read your question {} and stopped without answering.",
                    q.id
                ),
            );
        }
    }
}

/// A thread can sit idle with a draft in its box for this long before the
/// ones who wrote to it hear that it wasn't told.
const HELD: i64 = 10 * 60_000;

/// The mail to `to` whose senders should hear it couldn't be told, held
/// `since`: each message once, and never Observatory's own notices.
pub fn held<'a>(unread: &'a [Message], to: &str, since: i64, at: i64) -> Vec<&'a Message> {
    if at - since < HELD {
        return Vec::new();
    }
    unread
        .iter()
        .filter(|m| m.to == to && m.kind != Kind::Notice && !m.noticed)
        .collect()
}

/// Idle threads with mail they haven't been told of, or not lately.
fn points(n: &Now, out: &mut Vec<Act>) {
    let mut mail: Vec<(&str, Vec<&Message>)> = Vec::new();
    for m in n.unread {
        match mail.iter_mut().find(|(to, _)| *to == m.to) {
            Some((_, list)) => list.push(m),
            None => mail.push((&m.to, vec![m])),
        }
    }
    for (to, list) in mail {
        let Some(p) = n.there(to).filter(|p| p.status != "terminated") else {
            continue;
        };
        let lately = list
            .iter()
            .filter_map(|m| m.pointed_at)
            .any(|at| n.at - at < AGAIN);
        // A new message counts even when it was told thrice of an old one.
        if !n.idle_for(p, SETTLE) || lately || list.iter().all(|m| m.points >= POINTS) {
            continue;
        }
        if p.status == "fresh" && n.at - list[0].at < START {
            continue;
        }
        out.push(Act::Point {
            to: to.to_string(),
            count: list.len(),
        });
    }
}
