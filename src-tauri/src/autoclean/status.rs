//! Whether a last reply that says it isn't finished may be waiting on you,
//! for a folder only its log ties the thread to (reply.rs). There are more
//! ways to wait on you than anyone can list, so it goes the other way round:
//! a status has to be plainly the agents' own business ("🟠 Keep open: a
//! review is running"), every word of it. One it doesn't know, and it waits
//! on you.
//!
//! The rest of the reply is prose, so there it goes by how a line asks you for
//! something, wide enough to keep a folder too many.

use super::reply::{only_merge, plain, prose, says_nothing, words};

/// All the words of a status that's about the agents' work or a merge.
const THEIRS: &[&str] = &[
    "a",
    "after",
    "agent",
    "agent's",
    "agents",
    "all",
    "an",
    "and",
    "another",
    "are",
    "at",
    "author",
    "author's",
    "background",
    "be",
    "before",
    "being",
    "both",
    "branch",
    "bug",
    "bugs",
    "build",
    "building",
    "but",
    "by",
    "carry",
    "checks",
    "ci",
    "close",
    "continue",
    "don't",
    "done",
    "draft",
    "drafts",
    "fail",
    "failed",
    "failing",
    "fails",
    "fault",
    "faults",
    "finished",
    "finishes",
    "fix",
    "fixes",
    "for",
    "from",
    "github",
    "goes",
    "going",
    "green",
    "has",
    "have",
    "hole",
    "holes",
    "i",
    "i'll",
    "i'm",
    "in",
    "into",
    "is",
    "it",
    "it's",
    "its",
    "itself",
    "job",
    "jobs",
    "just",
    "keep",
    "land",
    "landing",
    "lands",
    "lead",
    "lead's",
    "left",
    "main",
    "merge",
    "merged",
    "merges",
    "merging",
    "messages",
    "more",
    "my",
    "needed",
    "now",
    "of",
    "on",
    "once",
    "one",
    "only",
    "open",
    "other",
    "pass",
    "passes",
    "passing",
    "pending",
    "posted",
    "pr",
    "pull",
    "pushed",
    "queued",
    "render",
    "request",
    "requests",
    "review",
    "reviewed",
    "reviewer",
    "reviewer's",
    "reviewers",
    "reviewing",
    "reviews",
    "running",
    "runs",
    "says",
    "small",
    "still",
    "tells",
    "tests",
    "that",
    "the",
    "their",
    "then",
    "these",
    "this",
    "those",
    "thread",
    "to",
    "two",
    "uncommitted",
    "unmerged",
    "unpushed",
    "until",
    "wait",
    "waiting",
    "waits",
    "was",
    "when",
    "while",
    "will",
    "with",
    "work",
    "yet",
];
/// What a status says before its reason, which is none by itself.
const NO_REASON: &[&str] = &["keep", "open", "don't", "close", "still", "it", "this"];
/// Told to someone, and maybe to you: "🟠 merge #56".
const TELLS: &[&str] = &[
    "merge", "review", "close", "land", "build", "wait", "to", "fix",
];

/// How a line of prose asks you for something, wherever in it that is.
const ASKED: &[&str] = &[
    "please",
    "approve",
    "approval",
    "confirm",
    "choose",
    "let me know",
    "tell me",
    "need you",
    "needs you",
    "from you",
    "you need",
    "you'll need",
    "you have to",
    "you'll have to",
    "you should",
    "you must",
    "you can",
    "you could",
    "can you",
    "could you",
    "would you",
    "if you",
    "when you",
    "once you",
    "until you",
    "unless you",
    "after you",
    "on you",
    "for you",
    "to you",
    "over to you",
    "your call",
    "your turn",
    "your go",
    "your answer",
    "your ok",
    "yours to",
    "can't go on",
    "can't continue",
    "cannot continue",
    "can't start",
    "can't finish",
    "blocked on",
    "blocked by",
    "sign off",
    "go ahead",
];
/// What a line that tells you to do something starts with. An agent telling
/// what it did says "I" or the past.
const DO: &[&str] = &[
    "approve", "choose", "click", "confirm", "decide", "install", "log", "merge", "needs", "open",
    "pick", "press", "restart", "run", "sign", "tap", "todo", "try", "update",
];
/// In a short heading, what makes the list under it yours.
const HEADS: &[&str] = &[
    "you",
    "your",
    "yours",
    "need",
    "needs",
    "needed",
    "decision",
    "decisions",
    "decide",
    "option",
    "options",
    "choice",
    "choices",
    "question",
    "questions",
    "todo",
    "blocked",
    "blocker",
    "blockers",
    "waiting",
];

/// The same word as a noun: "🔴 review FAIL".
const HAPPENS: &[&str] = &[
    "fail", "failed", "fails", "failing", "running", "pending", "queued",
];

const OPEN: [char; 3] = ['🟠', '🔴', '🟡'];
const SHUT: [char; 4] = ['✅', '⚪', '🟢', '🔵'];
/// Blocks the app draws for you to tick, fill in or pick from.
const FOR_YOU: [&str; 4] = ["obs-checklist", "obs-form", "obs-compare", "obs-do"];

/// "2", "#56".
fn is_number(w: &str) -> bool {
    let n = w.trim_start_matches('#');
    !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())
}

fn theirs(status: &str) -> bool {
    let all = words(status);
    let known = |w: &String| THEIRS.contains(&w.as_str()) || is_number(w);
    let mut why = all.iter().filter(|w| !NO_REASON.contains(&w.as_str()));
    let first = why.find(|w| !is_number(w));
    all.iter().all(known)
        && first.is_some_and(|w| {
            let next = all.iter().skip_while(|x| x != &w).nth(1);
            !TELLS.contains(&w.as_str()) || next.is_some_and(|n| HAPPENS.contains(&n.as_str()))
        })
}

/// Any status that isn't plainly theirs. What follows a dot is part of it up
/// to the next mark: "🟠 Keep open · your merge".
fn status_waits(line: &str) -> bool {
    let mut on = false;
    line.split('·').any(|part| {
        on = part.contains(OPEN) || on && !part.contains(SHUT);
        on && !theirs(part)
    })
}

/// A line that isn't a status, and asks you for something. A "Needs you" is
/// judged by what's in it.
fn line_waits(raw: &str, merged: &[u64]) -> bool {
    let line = plain(raw).replace('’', "'");
    let lower = line.to_lowercase();
    if line.contains(OPEN) || lower.starts_with("needs you") || says_nothing(&line) {
        return false;
    }
    let all = words(&line);
    if all == ["nothing", "needs", "you"] {
        return false;
    }
    let any = |of: &[&str]| all.iter().any(|w| of.contains(&w.as_str()));
    let spaced = format!(" {} ", all.join(" "));
    let raw = raw.trim();
    let heading = raw.starts_with(['#', '|'])
        || raw.starts_with("**") && raw.trim_end_matches(':').ends_with("**")
        || raw.ends_with(':');
    let first = all.iter().find(|w| !is_number(w));
    lower.contains("[ ]")
        || heading && all.len() <= 6 && any(HEADS)
        || !only_merge(&line, merged)
            && (first.is_some_and(|w| DO.contains(&w.as_str()))
                || ASKED.iter().any(|a| spaced.contains(&format!(" {a} "))))
}

/// A "Needs you" with anything in it, dots or not.
fn needs_waits(lines: &[&str], merged: &[u64]) -> bool {
    let bare = |raw: &str| {
        let line = plain(raw).replace(OPEN, "").replace(SHUT, "");
        plain(&line.replace('\u{fe0f}', ""))
    };
    let mut within = false;
    let mut items = 0;
    for raw in lines {
        let line = bare(raw);
        let lower = line.to_lowercase();
        if lower.is_empty() {
            continue;
        }
        if let Some(rest) = lower.strip_prefix("needs you") {
            let rest = rest.trim_start_matches([':', '.', ' ']);
            if !(says_nothing(rest) || only_merge(rest, merged)) {
                return true;
            }
            (within, items) = (rest.is_empty(), 0);
            continue;
        }
        let verdict = ["keep open", "don't close", "don’t close", "safe to close"];
        let heading = raw.trim_start().starts_with('#')
            || items > 0 && raw.trim().starts_with("**") && raw.trim().ends_with("**");
        if heading || verdict.iter().any(|v| lower.starts_with(v)) || says_nothing(&line) {
            within = false;
        } else if within && !only_merge(&line, merged) {
            return true;
        } else {
            items += 1;
        }
    }
    false
}

/// Whether the reply, or what the thread said before it in the same turn, may
/// wait on you, beyond what `asks` finds in any.
pub(super) fn waits_on_you(reply: &str, merged: &[u64]) -> bool {
    let block = |l: &str| {
        let kind = l.trim_start().trim_start_matches(['`', '~']).trim();
        kind.len() < l.trim().len() && FOR_YOU.iter().any(|b| kind.starts_with(b))
    };
    let lines = prose(reply);
    reply.lines().any(block)
        || lines.iter().any(|l| status_waits(&plain(l)))
        || lines.iter().any(|l| line_waits(l, merged))
        || needs_waits(&lines, merged)
}
