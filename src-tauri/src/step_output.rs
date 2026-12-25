//! A step's whole output, read back from the log when you ask for it. The
//! reader's entries stay light (the end of what a failure printed, an edit's
//! patch), so a command's or a read's full result is found again by its
//! call's tool-use id, in the session's log or a subagent's own. Also the
//! pull request a `gh pr create` opened, from the URL it printed.

use serde::Serialize;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

use crate::codex_log;
use crate::opencode_log;
use crate::thread_edits::{find_log, plain_id};
use crate::transcript::{own_log, result_text};
use crate::usage::logs_root;

/// Bytes of one output sent to the webview at most; a longer one says how
/// long it was.
const MAX_OUTPUT: usize = 4 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct StepOutput {
    text: String,
    /// The whole output's size in bytes, for "Showing 4 MB of 12 MB".
    total: u64,
    /// `text` is the start of it.
    cut: bool,
}

/// `text`, cut to `max` bytes on a character's edge.
fn capped(text: String, max: usize) -> StepOutput {
    let total = text.len() as u64;
    if text.len() <= max {
        return StepOutput {
            text,
            total,
            cut: false,
        };
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    StepOutput {
        text: text[..end].to_string(),
        total,
        cut: true,
    }
}

/// What the call `id` gave back, if `line` (a Claude Code log line) has its
/// result.
fn claude_result(line: &str, id: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    let blocks = v.pointer("/message/content")?.as_array()?;
    blocks
        .iter()
        .find(|b| {
            b.get("type").and_then(|t| t.as_str()) == Some("tool_result")
                && b.get("tool_use_id").and_then(|t| t.as_str()) == Some(id)
        })
        .map(|b| b.get("content").map(result_text).unwrap_or_default())
}

/// What a Codex command `id` printed, if `line` (a rollout line) is its end.
fn codex_result(line: &str, id: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    let item = v.pointer("/payload/item")?;
    if item.get("id").and_then(|i| i.as_str()) != Some(id) {
        return None;
    }
    ["aggregated_output", "aggregatedOutput", "output"]
        .iter()
        .find_map(|k| item.get(*k).and_then(|o| o.as_str()))
        .map(str::to_string)
}

/// The result of the call `id` in the log at `path`: the first line that
/// holds it.
fn result_in(path: &Path, id: &str, codex: bool) -> std::io::Result<Option<String>> {
    let reader = BufReader::new(File::open(path)?);
    // Read as bytes: one line that isn't UTF-8 shouldn't end the search.
    for line in reader.split(b'\n') {
        let line = line?;
        let Ok(text) = std::str::from_utf8(&line) else {
            continue;
        };
        // Cheap reject: a line with the result names its call.
        if !text.contains(id) {
            continue;
        }
        let found = if codex {
            codex_result(text, id)
        } else if text.contains("\"tool_result\"") {
            claude_result(text, id)
        } else {
            None
        };
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// The whole output of the call `id` in `session`, cut at 4 MB. A subagent's
/// step names the call that sent it off (`call`) and its agent id when known:
/// its result is in that subagent's own log, or in the session's for older
/// Claude Code. None when no log has it.
#[tauri::command]
pub async fn step_output(
    session: String,
    kind: Option<String>,
    id: String,
    call: Option<String>,
    agent: Option<String>,
) -> Result<Option<StepOutput>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !plain_id(&session) || !plain_id(&id) {
            return Ok(None);
        }
        let read = |path: &Path, codex: bool| {
            result_in(path, &id, codex).map_err(|e| format!("Couldn't read its log: {e}"))
        };
        if kind.as_deref() == Some("codex") {
            let Some(log) = codex_log::find_log(&session) else {
                return Ok(None);
            };
            return Ok(read(&log, true)?.map(|t| capped(t, MAX_OUTPUT)));
        }
        if kind.as_deref() == Some("open_code") {
            let Some(db) = opencode_log::database() else {
                return Ok(None);
            };
            let found = opencode_log::output(&db, &session, &id)
                .map_err(|e| format!("Couldn't read OpenCode's database: {e}"))?;
            return Ok(found.map(|t| capped(t, MAX_OUTPUT)));
        }
        let root = logs_root().ok_or("no home folder to find Claude Code's logs in")?;
        let Some(main) = find_log(&root, &session) else {
            return Ok(None);
        };
        let call = call.filter(|c| plain_id(c));
        let agent = agent.filter(|a| plain_id(a));
        let own = call
            .as_deref()
            .and_then(|c| own_log(&main, &session, c, agent.as_deref()));
        let found = match own {
            Some(log) => read(&log, false)?,
            None => None,
        };
        let found = match found {
            Some(t) => Some(t),
            None => read(&main, false)?,
        };
        Ok(found.map(|t| capped(t, MAX_OUTPUT)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `cmd`'s words, without the shell's separators stuck to them: `(gh` and
/// `create;` read as `gh` and `create`. Quoted words keep their quotes, so
/// `echo "gh pr create"` names no command.
fn words(cmd: &str) -> Vec<&str> {
    cmd.split_whitespace()
        .map(|w| w.trim_matches(|c| matches!(c, ';' | '&' | '|' | '(' | ')' | '`')))
        .filter(|w| !w.is_empty())
        .collect()
}

/// How many times `cmd` runs `gh <a> <b>`, for any `b` in `bs`.
fn runs(words: &[&str], a: &str, bs: &[&str]) -> usize {
    words
        .windows(3)
        .filter(|w| w[0] == "gh" && w[1] == a && bs.contains(&w[2]))
        .count()
}

/// A pull request's URL, down to its number: `https://host/o/r/pull/12`
/// from `.../pull/12/files` too.
fn pr_url(line: &str) -> Option<String> {
    let rest = line.strip_prefix("https://")?;
    let parts: Vec<&str> = rest.split('/').collect();
    let [host, owner, repo, "pull", n, ..] = parts.as_slice() else {
        return None;
    };
    let n: String = n.chars().take_while(char::is_ascii_digit).collect();
    let fine = |s: &str| !s.is_empty() && !s.contains(char::is_whitespace);
    (fine(host) && fine(owner) && fine(repo) && !n.is_empty())
        .then(|| format!("https://{host}/{owner}/{repo}/pull/{n}"))
}

/// What the assistant's one way to pass your words on printed, for its chat
/// to say to whom they went (assistant/pass_on/). None for any other command.
pub(crate) fn passed_on(command: &str, output: &str) -> Option<String> {
    let said = output.trim();
    (command == crate::assistant::pass_on::COMMAND && !said.is_empty()).then(|| said.to_string())
}

/// The pull request a command opened: a PR's URL on a line of its own in
/// what a command that runs `gh pr create` printed. None when the command
/// also lists or views PRs (their URLs prove nothing), printed more PRs
/// than it creates, or gh said the branch's PR already exists. With two
/// creates, the first one's.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/tools/native-chat-opened-pull-requests.ts
pub(crate) fn opened_pr(command: &str, output: &str) -> Option<String> {
    let w = words(command);
    let creates = runs(&w, "pr", &["create"]);
    if creates == 0
        || runs(&w, "pr", &["list", "view", "status", "checks"]) > 0
        || runs(&w, "search", &["prs"]) > 0
        || w.windows(2).any(|p| p == ["gh", "api"])
    {
        return None;
    }
    let mut found: Vec<String> = vec![];
    // gh's refusal ("a pull request for branch … already exists:") names the
    // PR the branch had before: that one wasn't opened here.
    let mut existed = false;
    for line in output.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if let Some(url) = pr_url(line).filter(|_| !existed) {
            if !found.contains(&url) {
                found.push(url);
            }
        }
        existed = line.ends_with("already exists:");
    }
    if found.len() > creates {
        return None;
    }
    found.into_iter().next()
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "https://github.com/acme/shop/pull/42";

    #[test]
    fn what_passing_your_words_on_printed_is_kept_and_no_other_command_s() {
        let sent = "Sent to Cart Badge: Tell Cart Badge to go on";
        let command = crate::assistant::pass_on::COMMAND;
        assert_eq!(passed_on(command, &format!("{sent}\n")), Some(sent.into()));
        assert_eq!(passed_on(command, " \n"), None);
        assert_eq!(passed_on(&format!("{command} | cat"), sent), None);
        assert_eq!(passed_on(&format!("echo '{sent}'"), sent), None);
    }

    #[test]
    fn a_pr_a_command_opened_is_the_url_it_printed() {
        let printed = format!("Creating pull request for fix into main\n\n{URL}\n");
        assert_eq!(
            opened_pr("git push -u origin HEAD && gh pr create --fill", &printed),
            Some(URL.into())
        );
        assert_eq!(
            opened_pr("gh pr create --title x", &format!("{URL}/files\n{URL}\n")),
            Some(URL.into()),
            "one PR however its URL was printed"
        );
        assert_eq!(
            opened_pr("cd /r && (gh pr create --draft)", URL),
            Some(URL.into())
        );
    }

    #[test]
    fn a_pr_url_from_anything_else_is_not_one_it_opened() {
        assert_eq!(opened_pr("gh pr view 42 --web", URL), None);
        assert_eq!(opened_pr("echo \"gh pr create\"", URL), None, "only text");
        assert_eq!(
            opened_pr("gh pr create --fill && gh pr list", URL),
            None,
            "a list prints other PRs"
        );
        assert_eq!(
            opened_pr(
                "gh pr create --fill",
                &format!("{URL}\nhttps://github.com/acme/shop/pull/7\n")
            ),
            None,
            "more PRs than it creates"
        );
        assert_eq!(
            opened_pr(
                "gh pr create --fill",
                &format!("Exit code 1\na pull request for branch \"fix\" into branch \"main\" already exists:\n{URL}\n")
            ),
            None,
            "the branch had it already"
        );
        assert_eq!(
            opened_pr("gh pr create --fill", &format!("see {URL}")),
            None,
            "not on a line of its own"
        );
        assert_eq!(
            opened_pr("gh pr create", "https://github.com/acme/shop/issues/3"),
            None
        );
    }

    #[test]
    fn a_long_output_is_cut_on_a_character_and_says_its_size() {
        assert_eq!(
            capped("héllo".into(), 2),
            StepOutput {
                text: "h".into(),
                total: 6,
                cut: true
            },
            "é is two bytes, so the cut steps back before it"
        );
        assert_eq!(
            capped("ok".into(), 2),
            StepOutput {
                text: "ok".into(),
                total: 2,
                cut: false
            }
        );
    }

    #[test]
    fn a_steps_whole_output_is_read_back_from_its_log_by_its_call() {
        let dir = std::env::temp_dir().join(format!("step-output-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let log = dir.join("s.jsonl");
        let long: String = (1..=300).map(|i| format!("line {i}\n")).collect();
        let lines = [
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_a","name":"Bash","input":{"command":"seq"}}]}}"#.to_string(),
            serde_json::json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_a","content":[{"type":"text","text":long}]}]}}).to_string(),
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_b","content":"other"}]}}"#.to_string(),
        ];
        std::fs::write(&log, lines.join("\n") + "\n").unwrap();
        let codex = dir.join("c.jsonl");
        std::fs::write(
            &codex,
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","id":"e1","aggregated_output":"built\n"}}}"#,
        )
        .unwrap();
        let a = result_in(&log, "toolu_a", false).unwrap();
        let b = result_in(&log, "toolu_b", false).unwrap();
        let none = result_in(&log, "toolu_c", false).unwrap();
        let e1 = result_in(&codex, "e1", true).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(a.as_deref(), Some(long.as_str()), "all 300 lines");
        assert_eq!(b.as_deref(), Some("other"));
        assert_eq!(none, None);
        assert_eq!(e1.as_deref(), Some("built\n"));
    }
}
