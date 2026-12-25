//! What waits in a Claude thread's terminal to be taken up, from the
//! "queue-operation" lines of its log.
//!
//! That queue lives in Claude Code's memory, and only what goes in and out is
//! logged. When the process ends (pc out of memory, nebula restarted), what
//! waited is gone with no line to say so, and counting ins and outs has it
//! waiting for good. The next process logs that it took the conversation up,
//! so from there on what the last one's queue had can't be waiting any more.
//!
//! Most of it is Claude Code's own news: a job in the background ended, or a
//! thread it asked about is idle. A real message matters though it was lost:
//! nobody read it, so it still counts. The log gives no text for one from
//! another thread, nor for a notice that one is idle, so having none says
//! nothing: only the notice's own line, logged with it, tells it apart.
//! Anything else counts as a message.

use super::word::{at, text};
use serde_json::Value;

/// How far apart a notice and its place in the queue are logged, at most (ms).
/// In 28 real ones it was 7.
const TOGETHER_MS: i64 = 100;
/// What was queued this short before a process says it took over may be its
/// own (ms): it's up to 0.2 seconds in real logs.
const OWN_MS: i64 = 10_000;

/// From what matters least.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    /// A thread it asked about is idle.
    Idle,
    /// How a job of its own in the background went.
    News,
    /// Yours or another thread's, or it can't be told.
    Message,
}

#[derive(Debug)]
struct Item {
    kind: Kind,
    /// Its text, where the log has it.
    said: Option<String>,
    at: i64,
}

#[derive(Debug, Default)]
pub(super) struct Waiting(Vec<Item>);

/// How a notice reads once the thread is told of it.
const IDLE_NOTICE: &str = "[Cross-session idle notice]";

/// News of a job names it. What says "1 unread notification (message from
/// another Claude session)" looks the same but for that.
fn is_news(said: &str) -> bool {
    said.trim_start().starts_with("<task-notification>") && said.contains("<task-id>")
}

impl Waiting {
    pub(super) fn any(&self) -> bool {
        !self.0.is_empty()
    }

    /// A "queue-operation" line.
    pub(super) fn operation(&mut self, l: &Value) {
        let said = l.get("content").map(|c| match c {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        });
        match text(l, "operation").as_str() {
            "enqueue" => {
                let news = said.as_deref().is_some_and(is_news);
                self.0.push(Item {
                    kind: if news { Kind::News } else { Kind::Message },
                    said,
                    at: at(l),
                });
            }
            "popAll" => self.0.clear(),
            "remove" if said.is_some() => self.remove(&said.unwrap_or_default()),
            _ => self.next(),
        }
    }

    /// The one with this text went. One whose text the log never had is the
    /// first without, and news may be worded anew.
    fn remove(&mut self, said: &str) {
        let same = |i: &Item| i.said.as_deref() == Some(said);
        let unsaid = |i: &Item| i.kind == Kind::Message && i.said.is_none();
        let last = |kind: Kind| self.0.iter().rposition(|i| i.kind == kind);
        let which = self.0.iter().position(same).or_else(|| {
            if is_news(said) {
                last(Kind::News)
            } else if said.starts_with(IDLE_NOTICE) {
                last(Kind::Idle)
            } else {
                self.0.iter().position(unsaid)
            }
        });
        if let Some(i) = which {
            self.0.remove(i);
        }
    }

    /// One went, and the log doesn't say which: the one that matters least, so
    /// a message is never taken for gone while anything else could be.
    fn next(&mut self) {
        let least = self.0.iter().map(|i| i.kind).min();
        if let Some(i) = self.0.iter().rposition(|i| Some(i.kind) == least) {
            self.0.remove(i);
        }
    }

    /// A line Claude Code shows in the terminal: "Cart is idle — finished a
    /// turn at 16:12", logged a moment before its place in the queue is.
    pub(super) fn notice(&mut self, l: &Value) {
        let (said, shown) = (text(l, "content"), at(l));
        let idle = said.contains(" is idle — finished a turn at ")
            || said.contains(" exited at ") && said.ends_with(" before going idle.");
        if !idle || shown == 0 {
            return;
        }
        let mut near = self.0.iter_mut().filter(|i| {
            let apart = i.at - shown;
            i.kind == Kind::Message && i.said.is_none() && (0..=TOGETHER_MS).contains(&apart)
        });
        // With two, either may be a message.
        if let (Some(i), None) = (near.next(), near.next()) {
            i.kind = Kind::Idle;
        }
    }

    /// Another process took the conversation up.
    pub(super) fn resumed(&mut self, l: &Value) {
        let now = at(l);
        self.0
            .retain(|i| i.kind == Kind::Message || i.at == 0 || now - i.at < OWN_MS);
    }
}

/// Whether the line is a process saying it took the conversation up: what a
/// hook of yours did then. With no such hook there's no line, and what waited
/// goes on counting.
pub(super) fn is_resumed(l: &Value) -> bool {
    text(l, "type") == "attachment"
        && l.pointer("/attachment/hookName").and_then(Value::as_str) == Some("SessionStart:resume")
}

#[cfg(test)]
#[path = "waiting_tests.rs"]
mod tests;
