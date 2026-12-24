//! The close verdict a Codex thread is asked to end its replies on, for the
//! threads the server starts (schedules, `observatory spawn`, teammates, the
//! phone's). The app adds the same line to those it starts: closeLine.ts,
//! which says why.

const CLOSE_LINE: &str = r#"End every reply with a close verdict on a line of its own, last but for a DONE line if you write one: "✅ Safe to close" when the work is over, nothing of yours is still running, uncommitted or left unpushed when there is a remote, and I have nothing to answer or do; "🟠 Keep open: <reason>" when something still runs or waits on me; "🔴 Don't close: <reason>" when work is uncommitted or unpushed, even if I asked for that. Check git status, your background commands and your open questions before you say ✅."#;

/// `/review main`, and not a path (`/Users/me/shot.png is cut off`).
fn is_command(text: &str) -> bool {
    let word = text.split_whitespace().next().unwrap_or("");
    word.strip_prefix('/').is_some_and(|name| {
        !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | ':' | '-'))
    })
}

/// A new thread's first prompt with the line after it, for Codex.
pub fn with_close_line(prompt: &str, kind: &str) -> String {
    let text = prompt.trim();
    if kind != "codex" || text.is_empty() || is_command(text) || text.ends_with(CLOSE_LINE) {
        return prompt.to_string();
    }
    format!("{}\n\n{CLOSE_LINE}", prompt.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_codex_threads_first_prompt_asks_for_the_verdict_once() {
        let got = with_close_line("Fix the cart. \n", "codex");
        assert_eq!(got, format!("Fix the cart.\n\n{CLOSE_LINE}"));
        assert_eq!(with_close_line(&got, "codex"), got);
        for (prompt, kind) in [
            ("Fix the cart.", "claude"),
            ("Fix the cart.", "cursor"),
            ("/compact", "codex"),
            (" ", "codex"),
        ] {
            assert_eq!(with_close_line(prompt, kind), prompt);
        }
        // A path isn't a command, and a line quoted further up isn't the ask.
        for prompt in [
            "/Users/me/shot.png is cut off".to_string(),
            format!("Asked there: {CLOSE_LINE}\n\nPick up from there."),
        ] {
            assert!(with_close_line(&prompt, "codex").ends_with(CLOSE_LINE));
        }
    }

    /// The app and the server ask in the same words, so either is known as
    /// the app's when a prompt is shown (addedLines.ts).
    #[test]
    fn the_app_asks_in_the_same_words() {
        let ts = include_str!("../../src/nebula/closeLine.ts").replace("\\'", "'");
        assert!(ts.contains(&format!("'{CLOSE_LINE}'")));
    }
}
