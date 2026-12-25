//! Whether a last reply that says it isn't finished may be waiting on you,
//! for a folder only its log ties the thread to (reply.rs). There are more
//! ways to wait on you than anyone can list, so it goes the other way round:
//! a status has to be plainly the agents' own business ("🟠 Keep open: a
//! review is running"), every word of it. One it doesn't know, and it waits
//! on you.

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
    "done",
    "don't",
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
    "for",
    "from",
    "github",
    "goes",
    "going",
    "green",
    "has",
    "have",
    "i",
    "i'll",
    "i'm",
    "in",
    "into",
    "is",
    "isn't",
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
    "message",
    "messages",
    "more",
    "my",
    "not",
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
    "merge", "review", "close", "land", "build", "message", "wait",
];

const OPEN: [char; 3] = ['🟠', '🔴', '🟡'];
const SHUT: [char; 4] = ['✅', '⚪', '🟢', '🔵'];
/// Blocks the app draws for you to tick, fill in or pick from.
const FOR_YOU: [&str; 4] = ["obs-checklist", "obs-form", "obs-compare", "obs-do"];

fn theirs(status: &str) -> bool {
    let all = words(status);
    let known = |w: &String| {
        let number = w.trim_start_matches('#');
        THEIRS.contains(&w.as_str())
            || !number.is_empty() && number.chars().all(|c| c.is_ascii_digit())
    };
    let mut why = all.iter().filter(|w| !NO_REASON.contains(&w.as_str()));
    let first = why.find(|w| !w.chars().all(|c| c.is_ascii_digit()));
    all.iter().all(known) && first.is_some_and(|w| !TELLS.contains(&w.as_str()))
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

/// Whether the reply may wait on you, beyond what `asks` finds in any.
pub(super) fn waits_on_you(reply: &str, merged: &[u64]) -> bool {
    let block = |l: &str| {
        let kind = l.trim_start().trim_start_matches(['`', '~']).trim();
        kind.len() < l.trim().len() && FOR_YOU.iter().any(|b| kind.starts_with(b))
    };
    let lines = prose(reply);
    reply.lines().any(block)
        || lines.iter().any(|l| status_waits(&plain(l)))
        || needs_waits(&lines, merged)
}
