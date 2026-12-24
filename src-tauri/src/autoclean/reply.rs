//! Whether what a finished thread last said (word.rs) still wants an answer.
//! The one mistake to avoid is closing a thread you still have to answer, so
//! anything unclear counts as a question: only a reply plainly past asking, or
//! waiting for nothing but its own pull request to merge, lets it go.

use super::reply_words::*;
use super::word::Word;

/// Two of what `asks` answers, which `asks_you` goes by.
const NEEDS: &str = "needs something from you";
const CHOOSE: &str = "asked you to choose";

pub(super) fn words(s: &str) -> Vec<String> {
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

/// "No action needed from you", "Nothing needs your intervention": a sentence
/// of just that shape, where you come only after the need that isn't there.
fn unneeded(s: &str) -> bool {
    let w = words(s);
    let need = |w: &String| ["needed", "required", "needs", "requires"].contains(&w.as_str());
    let you = |w: &String| w == "you" || w == "your";
    let Some(at) = w.iter().position(need) else {
        return false;
    };
    let shape = match w[0].as_str() {
        "no" => ["needed", "required"].contains(&w[at].as_str()),
        "nothing" | "none" => true,
        _ => false,
    };
    shape
        && !s.contains([',', ';', ':', '—', '–', '(', '/'])
        && w.iter().filter(|w| need(w)).count() == 1
        && !w[..at].iter().any(you)
        && w.iter().all(|w| UNNEEDED.contains(&w.as_str()))
}

/// The line without its sentences that only say nothing is wanted of you.
fn wanted_of_you(line: &str) -> String {
    let left: Vec<&str> = line.split(". ").filter(|s| !unneeded(s)).collect();
    left.join(". ")
}

/// "The PR remains open for you to merge", when `in_main` has every pull
/// request it names: nothing but that merge, with no name or work beside it.
fn merged_since(s: &str, in_main: &[u64]) -> bool {
    let w = words(s);
    let known = |w: &String| match w.strip_prefix('#') {
        Some(n) => n.parse().is_ok_and(|n| in_main.contains(&n)),
        None => MERGE_WORDS.contains(&w.as_str()) || w == "remains" || w == "finishes",
    };
    w.iter().any(|w| w.starts_with("merg")) && w.iter().all(known)
}

/// "Review posted on GitHub": what it did, not a review for you to do.
fn posted(s: &str) -> bool {
    let w = words(s);
    let w: Vec<&str> = w.iter().map(String::as_str).collect();
    matches!(
        w[..],
        ["review", "posted"] | ["review", "posted", "on" | "at" | "as", ..]
    )
}

/// The parts of a sentence, each of which may say something of its own.
fn clauses(s: &str) -> impl Iterator<Item = &str> {
    s.split([':', ';', ',', '—', '–', '(', '|'])
        .flat_map(|p| p.split(" - "))
}

/// Whether something is still to come: "No edits, but a restart is needed".
/// Not "No push needed", nor "All required checks passed".
fn wants(clause: &str) -> bool {
    let w = words(clause);
    let w: Vec<&str> = w.iter().map(String::as_str).collect();
    w.iter().enumerate().any(|(i, word)| {
        let it_is = w[..i].iter().any(|w| IT_IS.contains(w));
        let none = w[0] == "no" && !it_is;
        let checks = matches!(w[i + 1..], ["checks", ..] | ["github" | "ci", "checks", ..]);
        match *word {
            "needed" => !none,
            "required" => !none && (it_is || !checks),
            other => WANTS.contains(&other),
        }
    })
}

/// Whether a sentence tells how something went or is, or what a pull request,
/// merged by now, needed before that. A request in words `MAY_ASK` and
/// `DO_THIS` don't have is hardly ever one: "Off to you", "Needs testing".
fn reports(s: &str) -> bool {
    let w = words(s);
    let did = |w: &String| w.len() > 3 && w.ends_with("ed") && !NOT_DONE.contains(&w.as_str());
    let tells = |w: &String| did(w) || REPORTS.contains(&w.as_str());
    w.is_empty()
        || w.ends_with(&["before".into(), "merging".into()])
        || !clauses(s).any(wants) && (ABOUT.contains(&w[0].as_str()) || w.iter().any(tells))
}

/// "BLOCKED - PR #532 review posted": the verdict on one that's since merged.
fn old_verdict(s: &str, merged: &[u64], in_main: &[u64]) -> bool {
    let w = words(s);
    let w: Vec<&str> = w.iter().map(String::as_str).collect();
    let landed = |n: &str| {
        let n = n.strip_prefix('#').and_then(|n| n.parse().ok());
        n.is_some_and(|n| merged.contains(&n) || in_main.contains(&n))
    };
    !s.contains([';', ','])
        && !s.contains(": ")
        && matches!(w[..], ["blocked", "pr", n, "review", "posted", ..] if landed(n))
        && w.iter().filter(|w| MAY_ASK.contains(w)).count() == 1
}

/// "Also run the migration", "2) Restart it", "Don't archive this".
fn an_order(s: &str) -> bool {
    let w = words(s);
    let w: Vec<&str> = w.iter().map(String::as_str).collect();
    let number = |w: &str| w.chars().all(|c| c.is_ascii_digit());
    let Some(at) = w.iter().position(|w| !BEFORE_IT.contains(w) && !number(w)) else {
        return false;
    };
    let of_it = w.get(at + 1).is_some_and(|w| OF_IT.contains(w));
    DO_THIS.contains(&w[at]) || OR_A_THING.contains(&w[at]) && of_it
}

/// Whether a reply that doesn't say it's done with may be asking something
/// all the same: a word of `MAY_ASK`, a sentence that tells you to do
/// something or doesn't report anything, a question mark of another script, a language those words
/// aren't in, or a code block with no end, which may hide any of it.
fn may_ask(reply: &str, merged: &[u64], in_main: &[u64]) -> bool {
    let (lines, whole) = outside_code(reply);
    let lines: Vec<String> = lines.iter().map(|l| plain(l)).collect();
    let foreign = |c: char| c.is_alphabetic() && !c.is_ascii();
    let english = lines
        .iter()
        .flat_map(|l| words(l))
        .any(|w| ENGLISH.contains(&w.as_str()));
    let asks = |line: &str| {
        let line = wanted_of_you(line);
        if line.contains(['？', '؟', '¿']) || line.contains(foreign) {
            return true;
        }
        let lower = line.to_lowercase().replace('’', "'");
        let w = words(&line);
        // A sentence may follow "Action:" or "Built;", or "then".
        let told = clauses(&lower).any(|p| an_order(p) && !posted(p));
        let row = format!(" {} ", w.join(" "));
        let said = told
            || !reports(&line)
            || w.iter().any(|w| MAY_ASK.contains(&w.as_str()))
            || MAY_ASK_IN.iter().any(|a| row.contains(&format!(" {a} ")));
        said && !only_merge(&line, merged)
            && !merged_since(&line, in_main)
            && !old_verdict(&line, merged, in_main)
    };
    // A sentence each: one that only waits for a merge may follow another.
    !whole
        || !english
        || lines
            .iter()
            .flat_map(|l| l.split(". "))
            .flat_map(|s| s.split("! "))
            .any(asks)
}

/// A line without its list mark, quote mark and emphasis. The `#` of "#12"
/// is a pull request's, not a heading's.
fn plain(line: &str) -> String {
    let marks = ['-', '*', '•', '>', '#', ' '];
    let line = line.trim();
    let bare = line.trim_start_matches(marks);
    let own = &line[..line.len() - bare.len()];
    let pr = own.ends_with('#') && bare.starts_with(|c: char| c.is_ascii_digit());
    line[own.len() - usize::from(pr)..]
        .replace("**", "")
        .replace("__", "")
        .trim()
        .to_string()
}

/// The lines outside code fences, and whether every fence was closed: by one
/// of the same mark, at least as long, with nothing after it.
fn outside_code(reply: &str) -> (Vec<&str>, bool) {
    let mut fence: Option<(char, usize)> = None;
    let mut out = Vec::new();
    for l in reply.lines() {
        let t = l.trim();
        let mark = t.chars().next().filter(|c| "`~".contains(*c));
        let long = mark.map_or(0, |m| t.chars().take_while(|c| *c == m).count());
        match (fence, mark) {
            (None, Some(m)) if long >= 3 => fence = Some((m, long)),
            (None, _) => out.push(l),
            (Some((m, n)), Some(is)) if is == m && long >= n && t.chars().all(|c| c == m) => {
                fence = None
            }
            _ => {}
        }
    }
    (out, fence.is_none())
}

fn prose(reply: &str) -> Vec<&str> {
    outside_code(reply).0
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

/// What `text` asks of you, or none. `last`: it's the reply the thread ended
/// on, whose status is the one that stands.
fn asks(text: &str, merged: &[u64], last: bool) -> Option<&'static str> {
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
            if last && (outcome != "done" || !clear) {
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
                if last && !only_merge(rest, merged) {
                    return Some("said it isn't finished with");
                }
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
        let lower = wanted_of_you(&plain(raw));
        let lower = lower.to_lowercase().replace('’', "'");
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
/// Codex never says so (`unsaid`, with every pull request in the default
/// branch), so there a reply with nothing in it that may be said to you is
/// enough.
pub fn open_question(w: &Word, merged: &[u64], unsaid: Option<&[u64]>) -> Option<String> {
    let before = || w.turn.iter().find_map(|t| asks(t, merged, false));
    if let Some(why) = asks(&w.reply, merged, true).or_else(before) {
        return Some(why.into());
    }
    if !says_done(&w.reply, merged) {
        let Some(in_main) = unsaid else {
            return Some("didn't say it's done with".into());
        };
        if may_ask(&w.reply, merged, in_main) {
            return Some("may be waiting on you".into());
        }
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
    match asks(&w.reply, &[], false) {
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
