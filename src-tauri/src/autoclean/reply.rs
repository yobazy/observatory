//! Whether what a finished thread last said (word.rs) still wants an answer.
//! The one mistake to avoid is closing a thread you still have to answer, so
//! anything unclear counts as a question: only a reply plainly past asking, or
//! waiting for nothing but its own pull request to merge, lets it go.

use super::word::Word;

/// Ways of asking without a question mark.
const ASKING: &[&str] = &[
    "let me know",
    "tell me",
    "say the word",
    "say so",
    "your call",
    "your decision",
    "your choice",
    "up to you",
    "waiting on you",
    "waiting for you",
    "waits on you",
    "waits for you",
    "need you to",
    "needs you to",
    "need your",
    "needs your",
    "please confirm",
    "please check",
    "please try",
    "want me to",
    "if you want",
    "if you'd like",
    "if you like",
    "if you prefer",
    "which one",
    "pick one",
    "reply with",
    "reply 1",
    "reply a ",
    "once you",
    "when you've",
    "before i ",
    // Not a question, but as plain a wish that it stays.
    "keep this worktree",
    "keep the worktree",
    "from this worktree",
    "leave this worktree",
    "leave the worktree",
    "don't remove",
    "do not remove",
    "don't delete",
    "do not delete",
    "remove it only",
    "only remove it",
    "still need this worktree",
    "still needs this worktree",
];

/// What a reply is to the one judging it.
#[derive(Clone, Copy, PartialEq)]
enum Part {
    /// Said on the way: how things stood then isn't how they stand.
    Before,
    /// What the thread ended on, whose status is the one that stands.
    Last,
    /// The same, asked of a folder only its log ties it to: that it isn't
    /// finished is about where it works, but what it waits on you for still counts.
    LastElsewhere,
}

/// Two of what `asks` answers, which `asks_you` goes by.
const NEEDS: &str = "needs something from you";
const CHOOSE: &str = "asked you to choose";

/// All the words a line that only waits for a merge is made of.
const MERGE_WORDS: &[&str] = &[
    "a",
    "agent",
    "all",
    "an",
    "and",
    "approval",
    "approve",
    "approves",
    "are",
    "auto",
    "automatically",
    "be",
    "before",
    "being",
    "branch",
    "by",
    "call",
    "check",
    "checks",
    "ci",
    "close",
    "don't",
    "else",
    "for",
    "from",
    "github",
    "github's",
    "goes",
    "going",
    "green",
    "has",
    "have",
    "here",
    "in",
    "into",
    "is",
    "it",
    "it's",
    "its",
    "itself",
    "just",
    "keep",
    "land",
    "landing",
    "lands",
    "lead",
    "lead's",
    "main",
    "merge",
    "merged",
    "merger",
    "merges",
    "merging",
    "my",
    "needs",
    "nothing",
    "now",
    "of",
    "on",
    "once",
    "only",
    "open",
    "own",
    "pass",
    "passes",
    "passing",
    "pc",
    "pc's",
    "pending",
    "pr",
    "pull",
    "ready",
    "request",
    "review",
    "reviewed",
    "reviewer",
    "reviewer's",
    "reviewing",
    "reviews",
    "running",
    "runs",
    "still",
    "that",
    "the",
    "this",
    "to",
    "until",
    "wait",
    "waiting",
    "waits",
    "was",
    "when",
    "while",
    "will",
    "with",
    "you",
    "your",
];

/// Words that make a status one that waits on you: "🟠 yours to merge".
const FOR_YOU: &[&str] = &[
    "you",
    "you'll",
    "you're",
    "you've",
    "your",
    "yours",
    "user",
    "user's",
    "decision",
    "decisions",
    "decide",
    "answer",
    "answers",
    "question",
    "questions",
    "choice",
    "choose",
    "pick",
    "approve",
    "approval",
];

/// Where a pull request's own name ends: "#449 lead desk **is** in review".
const LINKS: &[&str] = &[
    "is", "waits", "waiting", "to", "merges", "in", "has", "needs",
];
/// Words that ask for something, so they're never part of a name.
const NOT_NAMES: &[&str] = &[
    "you", "your", "need", "needs", "pick", "choose", "decide", "decision", "sign", "try", "test",
    "check", "confirm", "answer", "say", "tell", "run", "approve", "after", "then", "before",
    "failed", "failing", "blocked", "broken", "key", "password", "login", "not", "but", "and",
];

fn words(s: &str) -> Vec<String> {
    s.to_lowercase()
        .replace('’', "'")
        .split(|c: char| !(c.is_alphanumeric() || c == '#' || c == '\''))
        .map(|w| w.trim_matches('\'').to_string())
        .filter(|w| !w.is_empty())
        .collect()
}

/// Whether `s` waits for nothing but one of `merged` to merge, or for the
/// review and checks before that. Every word has to be about it: one it
/// doesn't know means it says something else too.
fn only_merge(s: &str, merged: &[u64]) -> bool {
    let all = words(s);
    let yours = all.iter().any(|w| w == "you" || w == "your");
    let mut about = false;
    let mut i = 0;
    while i < all.len() {
        let w = &all[i];
        i += 1;
        // A list item's own number.
        if i == 1 && w.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if let Some(n) = w.strip_prefix('#') {
            if !n.parse().is_ok_and(|n| merged.contains(&n)) {
                return false;
            }
            about = true;
            let name = all[i..].iter().take(9);
            if let Some(end) = name.clone().position(|w| LINKS.contains(&w.as_str())) {
                if !name
                    .take(end)
                    .any(|w| NOT_NAMES.contains(&w.as_str()) || w.starts_with('#'))
                {
                    i += end;
                }
            }
            continue;
        }
        if !MERGE_WORDS.contains(&w.as_str()) {
            return false;
        }
        about |= w.starts_with("merg") || w.starts_with("land");
        about |= !yours && (w.starts_with("review") || w.starts_with("check") || w == "ci");
    }
    about
}

fn for_you(status: &str) -> bool {
    words(status).iter().any(|w| FOR_YOU.contains(&w.as_str()))
}

/// "Nothing.", "- None", "Nothing for you": there's nothing to do.
fn says_nothing(s: &str) -> bool {
    // "Nothing. Restart the app." is something.
    let mut parts = s
        .split(['.', ';', ','])
        .map(words)
        .filter(|w| !w.is_empty());
    let Some(w) = parts.next() else {
        return true;
    };
    ["nothing", "none", "n"].contains(&w[0].as_str())
        && w.len() <= 4
        && parts.next().is_none()
        && !w
            .iter()
            .any(|w| ["but", "unless", "except", "until"].contains(&w.as_str()))
}

/// A line without its list mark, quote mark and emphasis.
fn plain(line: &str) -> String {
    line.trim()
        .trim_start_matches(['-', '*', '•', '>', '#', ' '])
        .replace("**", "")
        .replace("__", "")
        .trim()
        .to_string()
}

/// The lines outside code fences.
pub(crate) fn prose(reply: &str) -> Vec<&str> {
    let mut fenced = false;
    reply
        .lines()
        .filter(|l| {
            let t = l.trim_start();
            if t.starts_with("```") || t.starts_with("~~~") {
                fenced = !fenced;
                return false;
            }
            !fenced
        })
        .collect()
}

/// "2. Ship today?  A today · B Monday": lettered choices, on one line or a
/// line each.
fn lettered(lines: &[&str]) -> bool {
    let starts = |s: &str, l: char| {
        let s = s.trim_start_matches(['-', '*', '•', '(', ' ', '_', '`']);
        let mut c = s.chars();
        c.next() == Some(l) && c.next().is_some_and(|c| " .):*—–-`".contains(c))
    };
    let has = |line: &str, l: char| {
        starts(line, l)
            || line
                .char_indices()
                .filter(|(_, c)| " ·*(/,;|".contains(*c))
                .any(|(i, c)| starts(&line[i + c.len_utf8()..], l))
    };
    (0..lines.len()).any(|i| {
        has(lines[i], 'A')
            && lines[i..lines.len().min(i + 6)]
                .iter()
                .any(|l| has(l, 'B'))
            // An "A" alone is an article: the pair has to look like choices.
            && (lines[i].contains('·') || starts(lines[i], 'A') || lines[i].contains("(A"))
    })
}

/// A question mark that ends something, past any inline code and links.
fn question_mark(line: &str) -> bool {
    let outside: String = line.split('`').step_by(2).collect::<Vec<_>>().join(" ");
    outside
        .split_whitespace()
        .filter(|w| !w.contains("://"))
        .any(|w| {
            w.trim_end_matches(|c: char| !c.is_alphanumeric() && c != '?')
                .ends_with('?')
        })
}

/// Its report line, as workerReport.ts reads it: the outcome, and the rest.
fn report(line: &str) -> Option<(String, String)> {
    let line = plain(&line.replace('`', ""));
    let rest = line.strip_prefix("DONE ")?;
    let (outcome, rest) = rest.split_once(':')?;
    Some((outcome.trim().to_lowercase(), rest.to_string()))
}

/// What `text` asks of you, or none.
fn asks(text: &str, merged: &[u64], of: Part) -> Option<&'static str> {
    if text
        .lines()
        .any(|l| plain(&l.replace('`', "")).starts_with("ASK LEAD"))
    {
        return Some("asked its lead something");
    }
    let mut asked = false;
    // In the "Needs you" section, and whether it has had an item yet.
    let mut needs = None;
    let mut said = Vec::new();
    for raw in prose(text) {
        if let Some((outcome, rest)) = report(raw) {
            let blockers = rest.split("blockers:").nth(1).unwrap_or("");
            let clear = says_nothing(blockers) || only_merge(blockers, merged);
            if of != Part::Before && (outcome != "done" || !clear) {
                return Some("reported that something blocks it");
            }
            continue;
        }
        let line = plain(raw);
        let verdict = line.contains(['🟠', '🔴', '🟡']);
        // Each part of a status line stands alone: "✅ done · 🟠 waiting on you".
        for part in line.split('·') {
            if let Some((_, rest)) = part.split_once(['🟠', '🔴', '🟡']) {
                let rest = rest.trim_start_matches('\u{fe0f}');
                if of == Part::Last && !only_merge(rest, merged) {
                    return Some("said it isn't finished with");
                }
                asked |= of == Part::LastElsewhere && for_you(rest);
                needs = None;
            }
        }
        let lower = line.to_lowercase();
        if let Some(at) = lower.find("needs you").filter(|at| *at < 4) {
            let rest = lower[at + "needs you".len()..].trim_start_matches([':', '.', ' ']);
            // "Needs you: nothing" is all there is to it.
            needs = rest.is_empty().then_some(false);
            asked |= !(says_nothing(rest) || only_merge(rest, merged));
            continue;
        }
        if let (Some(some), false, false) = (needs, verdict, line.is_empty()) {
            // The section ends at the next heading or the verdict. A bold line
            // right under it is its first item, not a heading.
            let bold = raw.trim().starts_with("**") && raw.trim().ends_with("**");
            let heading = raw.trim_start().starts_with('#') || bold && some;
            if heading || line.contains('✅') || says_nothing(&line) {
                needs = None;
            } else {
                needs = Some(true);
                asked |= !only_merge(&line, merged);
            }
        }
        said.push(raw);
    }
    if asked {
        return Some(NEEDS);
    }
    if lettered(&said) {
        return Some(CHOOSE);
    }
    let asks = |raw: &&str| {
        let lower = raw.to_lowercase().replace('’', "'");
        question_mark(raw)
            || ASKING.iter().any(|a| lower.contains(a)) && !only_merge(&plain(raw), merged)
    };
    said.iter().any(asks).then_some("asked you something")
}

/// Whether the reply says the thread is done with: safe to close, a report
/// with nothing in the way, a reviewer's pass as its last word, or only its
/// own merge to wait for. Asked once
/// `asks` has found nothing in it, which any other status would be.
fn says_done(reply: &str, merged: &[u64]) -> bool {
    let lines = prose(reply);
    let last = lines.iter().rfind(|l| !l.trim().is_empty());
    last.is_some_and(|l| plain(&l.replace("**", "")) == "VERDICT: PASS")
        || lines
            .iter()
            .any(|l| safe(l, merged) || report(l).is_some() || l.contains(['🟠', '🔴', '🟡']))
}

/// What the thread still wants from you, or none. `merged`: the pull requests
/// that landed what's checked out. There are more ways to ask than anyone can
/// list, so finding no question isn't enough: it has to have said it's done.
pub fn open_question(w: &Word, merged: &[u64]) -> Option<String> {
    open(w, merged, Part::Last)
}

/// The same for a folder only its log ties it to: one that says it isn't
/// finished ("🟠 Keep open: a review is running") and asks nothing is done
/// with that.
pub fn open_question_elsewhere(w: &Word, merged: &[u64]) -> Option<String> {
    open(w, merged, Part::LastElsewhere)
}

fn open(w: &Word, merged: &[u64], part: Part) -> Option<String> {
    left(w, merged, part)
        .or_else(|| (!says_done(&w.reply, merged)).then(|| "didn't say it's done with".into()))
}

/// What it asked and you haven't answered, whether or not it said it's done:
/// for one nobody has touched in days.
pub fn unanswered(w: &Word, merged: &[u64]) -> Option<String> {
    left(w, merged, Part::Last)
}

/// The same for a folder only its log ties it to.
pub fn unanswered_elsewhere(w: &Word, merged: &[u64]) -> Option<String> {
    left(w, merged, Part::LastElsewhere)
}

fn left(w: &Word, merged: &[u64], part: Part) -> Option<String> {
    let before = || w.turn.iter().find_map(|t| asks(t, merged, Part::Before));
    if let Some(why) = asks(&w.reply, merged, part).or_else(before) {
        return Some(why.into());
    }
    // One that says it's safe to close has moved past what was asked before.
    if prose(&w.reply).iter().any(|l| safe(l, merged)) {
        return None;
    }
    let since = w
        .earlier
        .iter()
        .rposition(|(r, _)| r.lines().any(|l| safe(l, merged)))
        .map_or(0, |i| i + 1);
    w.earlier[since..]
        .iter()
        .any(|(r, next)| lettered(&prose(r)) && !answers(next))
        .then(|| "asked you to choose earlier, and you haven't".into())
}

/// Whether the reply leaves you something to answer, as Decisions reads it
/// (waiting.ts): lettered choices, or a "Needs you" with something in it on a
/// reply that doesn't say it's safe to close. Narrower than `open_question`,
/// which keeps a thread for anything unclear; this one calls you.
pub fn asks_you(w: &Word) -> bool {
    match asks(&w.reply, &[], Part::Before) {
        Some(CHOOSE) => true,
        Some(NEEDS) => {
            let lines = prose(&w.reply);
            lettered(&lines) || !lines.iter().any(|l| safe(l, &[]))
        }
        _ => false,
    }
}

/// The verdict itself, "✅ Safe to close. The rest": its line starts with it,
/// and doesn't go on to say when, or what's left.
fn safe(line: &str, merged: &[u64]) -> bool {
    let line = plain(line);
    let Some(rest) = line
        .strip_prefix('✅')
        .map(|r| r.trim_start_matches(['\u{fe0f}', ' ']))
        .and_then(|r| r.strip_prefix("Safe to close"))
    else {
        return false;
    };
    const NOT_YET: &[&str] = &[
        "after", "until", "till", "once", "when", "if", "unless", "except", "but", "not", "yet",
        "leave", "before", "as", "keep", "though", "although", "pending",
    ];
    let on = rest.trim_start();
    let stops = on.is_empty() || on.starts_with(|c: char| !c.is_alphanumeric());
    // The sentence it's in: what comes after is judged as any other.
    let own = on.trim_start_matches(|c: char| !c.is_alphanumeric());
    let next = words(own);
    // "Safe to close: no.", "Safe to close. Not before the deploy."
    let taken_back = next == ["no"] || next.first().is_some_and(|w| w == "not");
    let own = if on.starts_with('.') { "" } else { own };
    let own = own.split(". ").next().unwrap_or("");
    let later = taken_back || words(own).iter().any(|w| NOT_YET.contains(&w.as_str()));
    (stops && !later) || only_merge(own, merged)
}

/// "2 A", "1a, 3 B", or a letter alone.
fn answers(said: &str) -> bool {
    let w = words(said);
    let letter = |w: &str| w.len() == 1 && w.chars().all(|c| c.is_ascii_alphabetic());
    let number = |w: &str| !w.is_empty() && w.len() < 3 && w.chars().all(|c| c.is_ascii_digit());
    w.len() == 1 && letter(&w[0])
        || w.windows(2).any(|p| number(&p[0]) && letter(&p[1]))
        || w.iter().any(|w| {
            w.is_ascii()
                && w.len() < 4
                && w.len() > 1
                && number(&w[..w.len() - 1])
                && letter(&w[w.len() - 1..])
        })
}
