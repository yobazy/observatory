//! Answer first (S98): a push says what happened in the words that matter,
//! so a glance at the lock screen is enough. Its title is the project and
//! the thread ("garden · Fix the login redirect"); its body is the first
//! sentence of the thread's reply, or the question it's waiting on, at
//! most MAX_BODY characters. Never "Thread finished". Pure, so the tests
//! hand it text.

use crate::turns::Turn;

/// The most a push's body says.
pub const MAX_BODY: usize = 120;

/// What a thread did, for a push.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Waiting,
    Finished,
    Stopped,
}

/// "garden · Fix the login redirect", or the thread alone without a project.
pub fn title(project: &str, thread: &str) -> String {
    if project.is_empty() {
        thread.to_string()
    } else {
        format!("{project} · {thread}")
    }
}

/// Markdown's marks a lock screen would show as they are.
pub fn plain(line: &str) -> String {
    let t = line.trim_start_matches(|c: char| c == '#' || c == '>' || c.is_whitespace());
    let t = t
        .strip_prefix("- ")
        .or_else(|| t.strip_prefix("* "))
        .unwrap_or(t);
    t.replace("**", "").replace("__", "").replace('`', "")
}

/// Where the first sentence of `s` ends: after a `.`, `!` or `?` that a
/// space or the end follows (not "e.g." or "i.e.").
pub fn sentence_end(s: &str) -> usize {
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    for (k, &(i, c)) in chars.iter().enumerate() {
        if !matches!(c, '.' | '!' | '?') {
            continue;
        }
        let next = chars.get(k + 1).map(|&(_, n)| n);
        if next.is_some_and(|n| !n.is_whitespace()) {
            continue;
        }
        let before = &s[..i];
        if c == '.' && (before.ends_with("e.g") || before.ends_with("i.e")) {
            continue;
        }
        return i + c.len_utf8();
    }
    s.len()
}

/// `s` on one line, at most `max` characters, cut at a word with "…".
pub fn clip(s: &str, max: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= max {
        return one;
    }
    let cut: String = one.chars().take(max.saturating_sub(1)).collect();
    let at_word = match cut.rfind(' ') {
        Some(i) if i > max / 2 => &cut[..i],
        _ => &cut[..],
    };
    format!("{}…", at_word.trim_end_matches([',', ';', ':']))
}

/// The first sentence of `text`: its first line with words in it, to its
/// first full stop, clipped to `max` characters.
pub fn first_sentence(text: &str, max: usize) -> String {
    let Some(line) = text.lines().map(plain).find(|l| !l.trim().is_empty()) else {
        return String::new();
    };
    let line = line.trim();
    clip(&line[..sentence_end(line)], max)
}

/// The question in `text`: its last sentence that asks one, else its first.
pub fn question_in(text: &str, max: usize) -> String {
    let flat = text.lines().map(plain).collect::<Vec<_>>().join(" ");
    let mut rest = flat.trim();
    let mut asked = None;
    while !rest.is_empty() {
        let end = sentence_end(rest);
        let s = rest[..end].trim();
        if s.ends_with('?') {
            asked = Some(s.to_string());
        }
        rest = rest[end..].trim_start();
    }
    match asked {
        Some(q) => clip(&q, max),
        None => first_sentence(text, max),
    }
}

/// Every numbered question of `text` in a line ("1. Ship today? 2. ..."),
/// their choices left out; the one it asks when none is numbered.
pub fn questions_in(text: &str, max: usize) -> String {
    let asked: Vec<String> = text
        .lines()
        .filter_map(|l| {
            let l = plain(l);
            let rest = l.trim_start_matches(|c: char| c.is_ascii_digit());
            let q = rest
                .strip_prefix(['.', ')'])
                .filter(|_| rest.len() < l.len())?;
            let end = q.find("? ").map_or(q.trim_end().len(), |i| i + 1);
            let q = q.get(..end)?.trim();
            q.ends_with('?').then(|| q.to_string())
        })
        .collect();
    if asked.len() > 1 {
        clip(&asked.join(" "), max)
    } else {
        question_in(text, max)
    }
}

/// The question the turn's last step asks you, while it waits on the
/// answer (AskUserQuestion, or a plan to approve).
fn asking(turn: &Turn) -> Option<&str> {
    let last = turn.steps.last()?;
    let asks = matches!(last.tool.as_str(), "AskUserQuestion" | "ExitPlanMode");
    (asks && last.ok.is_none() && !last.target.is_empty()).then_some(last.target.as_str())
}

/// A push's body for `kind`, from the thread's latest turn when there's one.
pub fn body(kind: Kind, turn: Option<&Turn>) -> String {
    let said = turn
        .and_then(|t| t.said.as_deref())
        .filter(|s| !s.trim().is_empty());
    match kind {
        Kind::Waiting => match turn.and_then(asking) {
            Some(q) => first_sentence(q, MAX_BODY),
            None => said
                .map(|s| question_in(s, MAX_BODY))
                .unwrap_or_else(|| "Waiting on you".into()),
        },
        Kind::Finished => said
            .map(|s| first_sentence(s, MAX_BODY))
            .unwrap_or_else(|| "Done, with nothing said".into()),
        Kind::Stopped => match said {
            Some(s) => clip(
                &format!("Stopped with an error: {}", first_sentence(s, MAX_BODY)),
                MAX_BODY,
            ),
            None => "Stopped with an error".into(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_push_body_is_the_replys_first_sentence_trimmed_to_120() {
        assert_eq!(
            first_sentence(
                "Fixed it. The login redirect now keeps the query string.\n\nDetails…",
                MAX_BODY
            ),
            "Fixed it."
        );
        assert_eq!(
            first_sentence("\n## **Done:** tests pass!  More below.", MAX_BODY),
            "Done: tests pass!"
        );
        // No full stop on the first line: the line is the sentence.
        assert_eq!(
            first_sentence("Merged `fix-login` into main\nThen I tidied up.", MAX_BODY),
            "Merged fix-login into main"
        );
        // e.g. and a version number don't end it.
        assert_eq!(
            first_sentence("Pinned it, e.g. to v1.2.3 for now. Next.", MAX_BODY),
            "Pinned it, e.g. to v1.2.3 for now."
        );
        let long = "The cache now stores every plant image on the CDN with a long max-age, so repeat visits load from the edge instead of the origin server and the page is fast.";
        let got = first_sentence(long, MAX_BODY);
        assert_eq!(
            got,
            "The cache now stores every plant image on the CDN with a long max-age, so repeat visits load from the edge instead of…"
        );
        assert!(got.chars().count() <= MAX_BODY);
        assert_eq!(first_sentence("   \n\n", MAX_BODY), "");
    }

    #[test]
    fn a_waiting_push_says_the_question_asked() {
        assert_eq!(
            question_in(
                "I found two ways to do it. Should I keep the old route? Either works.",
                MAX_BODY
            ),
            "Should I keep the old route?"
        );
        assert_eq!(question_in("Ready to merge.", MAX_BODY), "Ready to merge.");
        let mut turn = Turn::default();
        turn.said = Some("Both work. Should I keep the old route? Say which.".into());
        assert_eq!(
            body(Kind::Waiting, Some(&turn)),
            "Should I keep the old route?"
        );
        assert_eq!(body(Kind::Finished, Some(&turn)), "Both work.");
        assert_eq!(
            body(Kind::Stopped, Some(&turn)),
            "Stopped with an error: Both work."
        );
        assert_eq!(body(Kind::Waiting, None), "Waiting on you");
        assert_eq!(body(Kind::Finished, None), "Done, with nothing said");
        assert_eq!(body(Kind::Stopped, None), "Stopped with an error");
        assert_eq!(title("garden", "Fix login"), "garden · Fix login");
        assert_eq!(title("", "Fix login"), "Fix login");
    }
}
