//! A thread's MCP servers as its log last said them, for the inspector's
//! Details tab. Claude Code doesn't log a server's health as such: each turn
//! that changes what it can call logs a `deferred_tools_delta` (the tools it
//! gained and lost, named `mcp__<server>__<tool>`, and the servers still
//! connecting, failed or waiting on a sign-in) and an `mcp_instructions_delta`
//! (the servers whose instructions it gained or lost). Folded here, line by
//! line, into each server's state as of the last turn.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// An "attachment" line: a queued note handed to Claude mid-turn, or what
/// the CLI says changed in the tools and servers it has.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct Attachment {
    #[serde(rename = "type")]
    pub(super) kind: Option<String>,
    pub(super) prompt: Option<Value>,
    /// "prompt" for what you typed in, "task-notification" for the CLI's own.
    pub(super) command_mode: Option<String>,
    added_names: Option<Value>,
    readded_names: Option<Value>,
    removed_names: Option<Value>,
    pending_mcp_servers: Option<Value>,
    failed_mcp_servers: Option<Value>,
    needs_auth_mcp_servers: Option<Value>,
}

/// One server as last said: "connected", "connecting", "failed" or
/// "needs-auth" (waiting on a sign-in), and how many of its tools it had.
#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Server {
    name: String,
    state: &'static str,
    tools: usize,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Said {
    servers: Vec<Server>,
    /// When the log last said anything of them, Unix ms.
    at: i64,
}

#[derive(Default)]
struct Known {
    /// As the CLI names it ("claude.ai Gmail"), once a list or its
    /// instructions have; until then as its tools do ("claude_ai_Gmail").
    name: String,
    tools: BTreeSet<String>,
    instructions: bool,
    /// From the newest lists of servers connecting, failed or waiting.
    listed: Option<&'static str>,
}

#[derive(Default)]
pub(super) struct Servers {
    /// By the name its tools carry.
    known: BTreeMap<String, Known>,
    at: Option<i64>,
}

/// A server's name as its tools carry it: Claude Code's own normalising,
/// anything but letters, digits, `_` and `-` made `_`.
fn key(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn names(v: &Option<Value>) -> impl Iterator<Item = &str> {
    v.as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// `mcp__<server>__<tool>`: the server's part.
fn server_of(tool: &str) -> Option<(&str, &str)> {
    tool.strip_prefix("mcp__")?.split_once("__")
}

impl Servers {
    fn named(&mut self, name: &str) -> &mut Known {
        let k = self.known.entry(key(name)).or_default();
        k.name = name.to_string();
        k
    }

    /// Take in an attachment line logged at `ms`.
    pub(super) fn read(&mut self, a: &Attachment, ms: i64) {
        match a.kind.as_deref() {
            Some("deferred_tools_delta") => {
                for tool in names(&a.removed_names) {
                    if let Some((s, t)) = server_of(tool) {
                        if let Some(k) = self.known.get_mut(s) {
                            k.tools.remove(t);
                        }
                    }
                }
                for tool in names(&a.added_names).chain(names(&a.readded_names)) {
                    if let Some((s, t)) = server_of(tool) {
                        let k = self.known.entry(s.to_string()).or_default();
                        if k.name.is_empty() {
                            k.name = s.to_string();
                        }
                        k.tools.insert(t.to_string());
                    }
                }
                // The lists, when given, are the whole of each as it is now.
                let lists = [
                    (&a.pending_mcp_servers, "connecting"),
                    (&a.failed_mcp_servers, "failed"),
                    (&a.needs_auth_mcp_servers, "needs-auth"),
                ];
                if lists.iter().any(|(l, _)| l.is_some()) {
                    self.known.values_mut().for_each(|k| k.listed = None);
                    for (list, state) in lists {
                        for name in names(list) {
                            self.named(name).listed = Some(state);
                        }
                    }
                }
            }
            Some("mcp_instructions_delta") => {
                for name in names(&a.removed_names) {
                    if let Some(k) = self.known.get_mut(&key(name)) {
                        k.instructions = false;
                    }
                }
                for name in names(&a.added_names) {
                    self.named(name).instructions = true;
                }
            }
            _ => return,
        }
        self.at = Some(ms);
    }

    /// Every server the log still has: one with tools or instructions is
    /// connected unless a list says otherwise. None when it never said.
    pub(super) fn said(&self) -> Option<Said> {
        let at = self.at?;
        let servers = self
            .known
            .values()
            .filter(|k| k.listed.is_some() || k.instructions || !k.tools.is_empty())
            .map(|k| Server {
                name: k.name.clone(),
                state: k.listed.unwrap_or("connected"),
                tools: k.tools.len(),
            })
            .collect();
        Some(Said { servers, at })
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{read, PROMPT};

    const TOOLS: &str = r#"{"type":"attachment","timestamp":"2026-12-13T10:00:01.000Z","attachment":{"type":"deferred_tools_delta","addedNames":["WebSearch","mcp__claude_ai_Gmail__search_threads","mcp__claude_ai_Gmail__get_thread","mcp__github__get_issue"],"removedNames":[],"pendingMcpServers":["claude.ai Notion"],"failedMcpServers":["sentry"],"needsAuthMcpServers":["claude.ai Linear"]}}"#;
    const LATER: &str = r#"{"type":"attachment","timestamp":"2026-12-13T10:05:00.000Z","attachment":{"type":"deferred_tools_delta","addedNames":["mcp__claude_ai_Notion__notion-search"],"removedNames":["mcp__github__get_issue"],"pendingMcpServers":[],"failedMcpServers":["sentry"],"needsAuthMcpServers":[]}}"#;
    const INSTRUCTIONS: &str = r#"{"type":"attachment","timestamp":"2026-12-13T10:00:02.000Z","attachment":{"type":"mcp_instructions_delta","addedNames":["claude.ai Gmail","claude-in-chrome"],"addedBlocks":["Gmail: search and read mail."],"removedNames":[]}}"#;

    fn mcp(lines: &[&str]) -> serde_json::Value {
        serde_json::to_value(read(lines).since(None)).unwrap()["mcp"].clone()
    }

    #[test]
    fn each_server_reads_connected_connecting_failed_or_waiting_on_a_sign_in() {
        assert_eq!(
            mcp(&[PROMPT, TOOLS, INSTRUCTIONS]),
            serde_json::json!({
                "servers": [
                    { "name": "claude-in-chrome", "state": "connected", "tools": 0 },
                    { "name": "claude.ai Gmail", "state": "connected", "tools": 2 },
                    { "name": "claude.ai Linear", "state": "needs-auth", "tools": 0 },
                    { "name": "claude.ai Notion", "state": "connecting", "tools": 0 },
                    { "name": "github", "state": "connected", "tools": 1 },
                    { "name": "sentry", "state": "failed", "tools": 0 },
                ],
                "at": 1797156002000_i64,
            }),
            "a server's tools and its instructions are one server, named as the CLI names it"
        );
    }

    #[test]
    fn a_later_turn_s_lists_replace_the_last_and_a_server_that_lost_its_tools_goes() {
        assert_eq!(
            mcp(&[PROMPT, TOOLS, LATER]),
            serde_json::json!({
                "servers": [
                    { "name": "claude_ai_Gmail", "state": "connected", "tools": 2 },
                    { "name": "claude.ai Notion", "state": "connected", "tools": 1 },
                    { "name": "sentry", "state": "failed", "tools": 0 },
                ],
                "at": 1797156300000_i64,
            }),
            "Notion connected; Linear, off every list with nothing to call, and github, its only tool gone, are left out"
        );
    }

    #[test]
    fn a_log_that_never_says_has_no_servers() {
        assert!(mcp(&[PROMPT]).is_null());
        let queued = r#"{"type":"attachment","timestamp":"2026-12-13T10:00:03.000Z","attachment":{"type":"queued_command","prompt":"<task-notification>done</task-notification>"}}"#;
        assert!(mcp(&[PROMPT, queued]).is_null());
    }
}
