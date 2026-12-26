//! What a review said of a pull request, from the comment it left: the same
//! rules as the page's prVerdict.ts, which has the reasons. Only a line that
//! opens with the verdict counts, and the caller takes only comments by
//! someone who can write to the repo.

/// `s` without one of these words at its start, when a word ends there.
fn past<'a>(s: &'a str, words: &[&str]) -> Option<&'a str> {
    words.iter().find_map(|w| {
        let rest = s.strip_prefix(w)?;
        let ends = |c: char| !(c.is_alphanumeric() || c == '_');
        rest.chars().next().is_none_or(ends).then_some(rest)
    })
}

/// "Review verdict: ", "Break-in review of #12 — ": up to four words, then
/// review or verdict, then a mark.
fn past_lead(line: &str) -> &str {
    let mut at = line;
    for _ in 0..5 {
        if let Some(mut rest) = past(at, &["review", "verdict"]) {
            rest = past(rest, &[" verdict"]).unwrap_or(rest);
            if let Some(of) = past(rest, &[" of", " for", " on"]) {
                let of = of.trim_start();
                let of = of.strip_prefix('#').unwrap_or(of);
                rest = of.trim_start_matches(|c: char| c.is_alphanumeric() || c == '_');
            }
            let rest = rest.trim_start();
            if let Some(said) = rest.strip_prefix([':', '—', '–', '-']) {
                return said.trim_start();
            }
        }
        let word = at.find(|c: char| !(c.is_alphanumeric() || c == '-' || c == '_'));
        match word
            .filter(|n| *n > 0)
            .and_then(|n| at[n..].strip_prefix(' '))
        {
            Some(next) => at = next,
            None => break,
        }
    }
    line
}

/// Whether a comment passes or fails the work; None when it's no verdict.
pub fn verdict(body: &str) -> Option<bool> {
    let first = body.lines().find(|l| !l.trim().is_empty())?;
    let plain = first.replace("**", "").replace("__", "").replace('`', "");
    // A reviewer told to end on its verdict does: "VERDICT: FAIL".
    let last = body.trim_end().lines().last().unwrap_or_default();
    match last.trim_matches(|c: char| c.is_whitespace() || "*_`.".contains(c)) {
        "VERDICT: PASS" => return Some(true),
        "VERDICT: FAIL" => return Some(false),
        _ => {}
    }
    let line = plain
        .trim_start_matches(|c: char| c.is_whitespace() || "#>*_-✅❌🟢🔴\u{fe0f}".contains(c))
        .trim()
        .to_lowercase()
        .replace('’', "'");
    let said = past_lead(&line);
    const FAIL: &[&str] = &[
        "fail",
        "fails",
        "failed",
        "do not merge",
        "don't merge",
        "not yet",
        "not safe",
        "not ready",
        "not merging yet",
        "changes needed",
        "changes requested",
        "blocked",
    ];
    const PASS: &[&str] = &[
        "pass",
        "passes",
        "passed",
        "safe to merge",
        "good to merge",
        "ready to merge",
        "ok to merge",
        "okay to merge",
        "looks good",
        "lgtm",
        "approve",
        "approved",
    ];
    if past(said, FAIL).is_some() {
        return Some(false);
    }
    past(said, PASS).map(|_| true)
}

#[cfg(test)]
mod tests {
    use super::verdict;

    #[test]
    fn a_verdict_is_read_as_the_page_reads_it() {
        for (said, is) in [
            ("**Review verdict: PASS**", Some(true)),
            ("Review: PASS at c69c0fff. Checks pass", Some(true)),
            ("## Break-in review: FAIL, 2 problems", Some(false)),
            ("\n✅ Review of #12 — approved", Some(true)),
            ("Don’t merge: the queue drops one", Some(false)),
            ("Looks good to me", Some(true)),
            (
                "**Review: not merging yet.** The button holds up",
                Some(false),
            ),
            ("**Not merging yet: it names the wrong one**", Some(false)),
            (
                "**One fix is needed before merge**\n\n**VERDICT: FAIL**\n",
                Some(false),
            ),
            ("**No blocking problems.**\n\nVERDICT: PASS", Some(true)),
            ("Done.\n\nVERDICT: FAIL\n\nwas about 1c527c3", None),
            ("Passing thought: rename this", None),
            ("I reviewed it: PASS", None),
            ("Failure modes to think about", None),
            ("", None),
        ] {
            assert_eq!(verdict(said), is, "{said}");
        }
    }
}
