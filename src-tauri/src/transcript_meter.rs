//! What the Read view says about a thread's context, read off the same lines
//! as its entries: how full the context was at the newest main-thread request
//! (the reply box's gauge), how big each compaction found it and left it (its
//! row), and a usage limit as the log's last word (the card over the box).
//! The health watcher (health/context.rs) reads the same facts for what the
//! machine does on its own; these go with the transcript, so the phone and a
//! thread the watcher doesn't follow have them too. Its MCP servers ride
//! along (transcript_mcp.rs).

use serde::Serialize;
use serde_json::Value;
use std::collections::VecDeque;

use super::{mcp, result_text, Line};
use crate::health::context::is_limit_text;

/// Compactions kept: one per recap entry, and those are few.
const MAX_COMPACTIONS: usize = 20;

/// The newest request's size, as Claude Code's own status line counts it.
#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// Its input: fresh, read from the prompt cache and written to it.
    tokens: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    /// The effort it ran at; "default" is a Codex model's own.
    #[serde(skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
    /// The window, when the log names it (Codex). Claude's goes by its model.
    #[serde(skip_serializing_if = "Option::is_none")]
    window: Option<u64>,
    /// When its reply was logged, Unix ms.
    at: i64,
}

/// Claude Code's `compact_boundary`, and the recap after it.
#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Compaction {
    /// The recap entry it wrote, once that line has come.
    #[serde(skip_serializing_if = "Option::is_none")]
    n: Option<u64>,
    /// The context's size when it started; 0 when the log doesn't say.
    before: u64,
    /// Its size at the first request after: none until one goes.
    #[serde(skip_serializing_if = "Option::is_none")]
    after: Option<u64>,
    /// "manual" (a `/compact`) or "auto".
    trigger: String,
    /// Unix ms.
    at: i64,
}

/// A usage limit the thread stopped at: the CLI's line, as it said it.
#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Limit {
    text: String,
    /// Unix ms.
    at: i64,
}

#[derive(Default)]
pub(super) struct Meter {
    context: Option<Context>,
    /// The model and effort a Codex log named for the requests after it.
    codex_on: (Option<String>, Option<String>),
    compactions: VecDeque<Compaction>,
    limit: Option<Limit>,
    mcp: mcp::Servers,
    /// Subagents out as the last turn ended, less those that ended since.
    agents_out: u64,
    agents_in: Vec<String>,
}

/// What a read of the transcript says of them, beside its entries.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Said {
    #[serde(skip_serializing_if = "Option::is_none")]
    context: Option<Context>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    compactions: Vec<Compaction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<Limit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp: Option<mcp::Said>,
    /// Subagents still out in the background since the last turn ended.
    #[serde(skip_serializing_if = "is_none_out")]
    agents_out: u64,
}

fn is_none_out(n: &u64) -> bool {
    *n == 0
}

fn num(v: Option<&Value>, key: &str) -> u64 {
    v.and_then(|v| v.get(key))
        .and_then(Value::as_u64)
        .unwrap_or(0)
}

fn effort_of(l: &Line) -> Option<String> {
    l.effort.as_ref()?.as_str().map(String::from)
}

impl Meter {
    /// Take in a main-thread line; `ms` is its time in Unix ms (0 if none).
    pub(super) fn read(&mut self, l: &Line, ms: i64) {
        let msg = l.message.as_ref();
        let content = msg.and_then(|m| m.content.as_ref());
        match l.kind.as_deref() {
            Some("attachment") => {
                if let Some(a) = &l.attachment {
                    self.mcp.read(a, ms);
                }
            }
            Some("system") if l.subtype.as_deref() == Some("turn_duration") => {
                self.agents_out = l.pending_background_agent_count.unwrap_or(0);
                self.agents_in.clear();
            }
            Some("system") if l.subtype.as_deref() == Some("codex_on") => {
                self.codex_on = (msg.and_then(|m| m.model.clone()), effort_of(l));
            }
            Some("system") if l.subtype.as_deref() == Some("compact_boundary") => {
                let meta = l.compact_metadata.as_ref();
                self.compactions.push_back(Compaction {
                    n: None,
                    before: num(meta, "preTokens"),
                    after: None,
                    trigger: meta
                        .and_then(|m| m.get("trigger"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                    at: ms,
                });
                if self.compactions.len() > MAX_COMPACTIONS {
                    self.compactions.pop_front();
                }
            }
            Some("assistant") => {
                let model = msg.and_then(|m| m.model.as_deref());
                if l.is_api_error_message || model == Some("<synthetic>") {
                    // An error the CLI logged as Claude's reply. A usage limit
                    // stays the last word until something else is said.
                    let text = content.map(result_text).unwrap_or_default();
                    let kind = l.error.as_ref().and_then(Value::as_str);
                    let limit = kind == Some("rate_limit") || is_limit_text(&text);
                    self.limit = limit.then(|| Limit {
                        text: text.split_whitespace().collect::<Vec<_>>().join(" "),
                        at: ms,
                    });
                    return;
                }
                if content.is_some() {
                    self.limit = None;
                }
                let usage = msg.and_then(|m| m.usage.as_ref());
                let tokens = num(usage, "input_tokens")
                    + num(usage, "cache_read_input_tokens")
                    + num(usage, "cache_creation_input_tokens");
                if tokens == 0 {
                    return;
                }
                let model = model
                    .map(str::to_string)
                    .or_else(|| self.codex_on.0.clone())
                    .or_else(|| self.context.as_ref().and_then(|c| c.model.clone()));
                self.context = Some(Context {
                    tokens,
                    model,
                    effort: effort_of(l).or_else(|| self.codex_on.1.clone()),
                    window: l.context_window,
                    at: ms,
                });
                for c in self.compactions.iter_mut().filter(|c| c.after.is_none()) {
                    c.after = Some(tokens);
                }
            }
            // Something you sent it, not a tool's result: the limit is behind it.
            Some("user") if !l.is_meta && !l.is_compact_summary => {
                let result = content.and_then(Value::as_array).is_some_and(|blocks| {
                    blocks
                        .iter()
                        .any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result"))
                });
                if !result {
                    self.limit = None;
                }
            }
            _ => {}
        }
    }

    /// A subagent's end was noted: the log says it more than once.
    pub(super) fn agent_in(&mut self, id: &str) {
        if !self.agents_in.iter().any(|a| a == id) {
            self.agents_in.push(id.to_string());
            self.agents_out = self.agents_out.saturating_sub(1);
        }
    }

    /// Its session closed: whatever was out is gone.
    pub(super) fn none_out(&mut self) {
        self.agents_out = 0;
    }

    /// The recap entry `n` is the newest compaction's.
    pub(super) fn recap(&mut self, n: u64) {
        if let Some(c) = self.compactions.back_mut().filter(|c| c.n.is_none()) {
            c.n = Some(n);
        }
    }

    /// As sent with a read: compactions whose recap is still kept.
    pub(super) fn said(&self, dropped: u64) -> Said {
        Said {
            context: self.context.clone(),
            compactions: self
                .compactions
                .iter()
                .filter(|c| c.n.is_none_or(|n| n >= dropped))
                .cloned()
                .collect(),
            limit: self.limit.clone(),
            mcp: self.mcp.said(),
            agents_out: self.agents_out,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{read, DONE, PROMPT};

    const WORK: &str = r#"{"type":"assistant","timestamp":"2026-12-13T10:00:05.000Z","message":{"model":"claude-opus-5-5","usage":{"input_tokens":3,"cache_creation_input_tokens":15000,"cache_read_input_tokens":0,"output_tokens":40},"content":[{"type":"text","text":"Looking."}]}}"#;
    const LATER: &str = r#"{"type":"assistant","timestamp":"2026-12-13T10:00:10.000Z","message":{"model":"claude-opus-5-5","usage":{"input_tokens":2,"cache_creation_input_tokens":4000,"cache_read_input_tokens":148000,"output_tokens":619},"content":[{"type":"text","text":"Fixed."}]}}"#;
    const HELPER: &str = r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-12-13T10:00:11.000Z","message":{"model":"claude-haiku-4-5","usage":{"input_tokens":900000},"content":[{"type":"text","text":"a subagent"}]}}"#;
    const BOUNDARY: &str = r#"{"type":"system","subtype":"compact_boundary","content":"Conversation compacted","timestamp":"2026-12-13T10:05:00.000Z","compactMetadata":{"trigger":"manual","preTokens":152345}}"#;
    const RECAP: &str = r#"{"type":"user","isCompactSummary":true,"isVisibleInTranscriptOnly":true,"timestamp":"2026-12-13T10:05:00.000Z","message":{"role":"user","content":"This session is being continued from a previous conversation."}}"#;
    const AFTER: &str = r#"{"type":"assistant","timestamp":"2026-12-13T10:06:00.000Z","message":{"model":"claude-opus-5-5","usage":{"input_tokens":1800,"cache_creation_input_tokens":0,"cache_read_input_tokens":8000,"output_tokens":20},"content":[{"type":"text","text":"Carrying on."}]}}"#;
    const LIMIT: &str = r#"{"type":"assistant","timestamp":"2026-12-13T10:07:00.000Z","isApiErrorMessage":true,"error":"rate_limit","message":{"model":"<synthetic>","usage":{"input_tokens":0},"content":[{"type":"text","text":"You’ve hit your session limit · resets 3pm (America/New_York)"}]}}"#;
    const OLD_LIMIT: &str = r#"{"type":"assistant","timestamp":"2026-12-13T10:07:00.000Z","isApiErrorMessage":true,"message":{"model":"<synthetic>","content":[{"type":"text","text":"Claude AI usage limit reached|1797174000"}]}}"#;
    const OVERLOADED: &str = r#"{"type":"assistant","timestamp":"2026-12-13T10:07:00.000Z","isApiErrorMessage":true,"message":{"model":"<synthetic>","content":[{"type":"text","text":"API Error: 529 Overloaded"}]}}"#;
    const RESULT: &str = r#"{"type":"user","timestamp":"2026-12-13T10:08:00.000Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#;
    const CONTINUE: &str = r#"{"type":"user","timestamp":"2026-12-13T15:01:00.000Z","message":{"content":"continue"}}"#;

    fn json(lines: &[&str]) -> serde_json::Value {
        serde_json::to_value(read(lines).since(None)).unwrap()
    }

    #[test]
    fn the_gauge_reads_the_newest_main_thread_request_with_its_cache() {
        let t = json(&[PROMPT, WORK, LATER, HELPER]);
        assert_eq!(
            t["context"],
            serde_json::json!({ "tokens": 152002, "model": "claude-opus-5-5", "at": 1797156010000_i64 }),
            "input + cache read + cache write; a subagent's request isn't the thread's"
        );
        assert!(
            json(&[PROMPT, DONE]).get("context").is_none(),
            "no usage, no gauge"
        );
    }

    #[test]
    fn a_line_whose_error_is_not_a_word_is_still_read() {
        // A retry's note carries its error as an object; the line mustn't be dropped for it.
        let retry = r#"{"type":"system","subtype":"api_error","timestamp":"2026-12-13T10:00:07.000Z","error":{"status":529},"retryInMs":1000}"#;
        assert!(serde_json::from_str::<super::super::Line>(retry).is_ok());
        assert!(json(&[PROMPT, WORK, retry]).get("limit").is_none());
    }

    #[test]
    fn a_compaction_says_its_size_before_and_after_once_a_request_goes() {
        let t = json(&[PROMPT, LATER, BOUNDARY, RECAP]);
        let recap = t["entries"].as_array().unwrap().last().unwrap()["n"].clone();
        assert_eq!(
            t["compactions"],
            serde_json::json!([{ "n": recap, "before": 152345, "trigger": "manual", "at": 1797156300000_i64 }]),
            "no after until the next request"
        );
        let t = json(&[PROMPT, LATER, BOUNDARY, RECAP, AFTER]);
        assert_eq!(t["compactions"][0]["after"], 9800);
        assert_eq!(t["context"]["tokens"], 9800);
    }

    #[test]
    fn a_usage_limit_is_the_last_word_until_you_send_something() {
        let t = json(&[PROMPT, WORK, LIMIT]);
        assert_eq!(
            t["limit"],
            serde_json::json!({ "text": "You’ve hit your session limit · resets 3pm (America/New_York)", "at": 1797156420000_i64 })
        );
        assert_eq!(
            t["context"]["tokens"], 15003,
            "the error's own usage isn't a request"
        );
        assert_eq!(
            json(&[PROMPT, OLD_LIMIT])["limit"]["text"],
            "Claude AI usage limit reached|1797174000"
        );
        assert!(
            json(&[PROMPT, OVERLOADED]).get("limit").is_none(),
            "another API error isn't a limit"
        );
        assert!(
            json(&[PROMPT, LIMIT, RESULT]).get("limit").is_some(),
            "a tool's result isn't you"
        );
        assert!(json(&[PROMPT, LIMIT, CONTINUE]).get("limit").is_none());
        assert!(
            json(&[PROMPT, LIMIT, AFTER]).get("limit").is_none(),
            "it carried on"
        );
    }

    #[test]
    fn a_request_says_the_effort_it_ran_at() {
        let effort = |lines: &[&str]| {
            let t = serde_json::to_value(read(lines).since(None)).unwrap();
            t["context"]["effort"].clone()
        };
        assert_eq!(effort(&[PROMPT, WORK]), serde_json::Value::Null);
        let high = WORK.replacen('{', r#"{"effort":"high","#, 1);
        assert_eq!(effort(&[PROMPT, &high]), "high");
        assert_eq!(
            effort(&[PROMPT, &high, LATER]),
            serde_json::Value::Null,
            "the newest request's, not an older one's"
        );
        let odd = WORK.replacen('{', r#"{"effort":{"level":1},"#, 1);
        assert_eq!(effort(&[PROMPT, &odd]), serde_json::Value::Null);
    }

    #[test]
    fn a_codex_turn_names_the_model_and_effort_of_its_requests() {
        let count = r#"{"timestamp":"2026-12-13T10:00:10.000Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":50800}}}}"#;
        let turn = |root: &str, model: &str, effort: &str| {
            format!(
                r#"{{"timestamp":"2026-12-13T10:00:00.000Z","type":"turn_context","payload":{{"turn_id":"t1","root_turn_id":"{root}","model":"{model}"{effort}}}}}"#
            )
        };
        let on = |lines: &[&str]| {
            let lines: Vec<String> = lines
                .iter()
                .flat_map(|l| crate::codex_log::as_claude(l))
                .collect();
            let r = read(&lines.iter().map(String::as_str).collect::<Vec<_>>());
            assert!(r.entries.is_empty(), "it isn't a message");
            let t = serde_json::to_value(r.since(None)).unwrap();
            (
                t["context"]["model"].clone(),
                t["context"]["effort"].clone(),
            )
        };
        let own = turn("t1", "gpt-6.3-astra", "");
        let high = turn("t1", "gpt-6.2-sol", r#","effort":"high""#);
        let nested = turn("t0", "gpt-6-luna", r#","effort":"max""#);
        assert_eq!(
            on(&[&own, count]),
            ("gpt-6.3-astra".into(), "default".into())
        );
        assert_eq!(
            on(&[&own, count, &high, count]),
            ("gpt-6.2-sol".into(), "high".into())
        );
        assert_eq!(
            on(&[&own, &nested, count]),
            ("gpt-6.3-astra".into(), "default".into()),
            "a subagent's turn isn't the thread's"
        );
    }

    #[test]
    fn a_codex_log_gives_its_count_its_window_and_a_limit() {
        let count = r#"{"timestamp":"2026-12-13T10:00:10.000Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":50000,"cached_input_tokens":40000,"output_tokens":800,"total_tokens":50800},"model_context_window":258400}}}"#;
        let limit = r#"{"timestamp":"2026-12-13T10:07:00.000Z","type":"event_msg","payload":{"type":"error","message":"You've hit your usage limit. Upgrade to Pro or try again in 2 hours."}}"#;
        let other = r#"{"timestamp":"2026-12-13T10:07:00.000Z","type":"event_msg","payload":{"type":"error","message":"stream disconnected"}}"#;
        let lines: Vec<String> = [count, limit, other]
            .iter()
            .flat_map(|l| crate::codex_log::as_claude(l))
            .collect();
        assert_eq!(lines.len(), 2, "an error that isn't a limit is left out");
        let r = read(&lines.iter().map(String::as_str).collect::<Vec<_>>());
        let t = serde_json::to_value(r.since(None)).unwrap();
        assert_eq!(
            t["context"],
            serde_json::json!({ "tokens": 50800, "window": 258400, "at": 1797156010000_i64 })
        );
        assert_eq!(
            t["limit"]["text"],
            "You've hit your usage limit. Upgrade to Pro or try again in 2 hours."
        );
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(
            kinds,
            ["claude"],
            "the count isn't a reply; the limit is said"
        );
    }
}
