//! Subagents' threads, for the reader's sheet. Claude Code writes what a
//! subagent does to its own log, `<session>/subagents/agent-<agentId>.jsonl`
//! beside the session's, with an `agent-<agentId>.meta.json` naming the call
//! that sent it (`toolUseId`). Older versions wrote its lines into the
//! session's own log, marked `isSidechain`, starting from the prompt the call
//! gave it. Either way it's found by its call's tool-use id and read as a
//! thread of its own. The thread's own view never shows these lines.

use super::{result_text, Message, Reading, Transcript, SUBAGENTS};
use crate::thread_edits::{find_log, plain_id};
use crate::usage::logs_root;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct SubagentState(Arc<Mutex<Subagents>>);

#[derive(Default)]
struct Subagents {
    /// By "<session>/<tool-use id>", one read from its own log, with when it
    /// was last asked for (a count of asks).
    own: HashMap<String, (Reading, u64)>,
    asks: u64,
    /// The subagent lines of one session's log: the last one asked about.
    inline: Option<(String, Inline)>,
}

/// Subagents read from their own logs, kept at most: the one asked about
/// longest ago goes first.
const MAX_OPENED: usize = 24;

/// A session's log read for the subagent lines in it, each run of them put
/// with the call that started it.
#[derive(Default)]
struct Inline {
    log: PathBuf,
    offset: u64,
    /// Prompts given to subagent calls whose lines haven't started: prompt
    /// and tool-use id.
    asked: Vec<(String, String)>,
    /// Which call each subagent line (by uuid) belongs to.
    lines: HashMap<String, String>,
    /// Which call each subagent (by its agent id, when lines carry one) belongs to.
    agents: HashMap<String, String>,
    /// Each call's subagent, read as a thread.
    reads: HashMap<String, Reading>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SideLine {
    #[serde(rename = "type")]
    kind: Option<String>,
    #[serde(default)]
    is_sidechain: bool,
    uuid: Option<String>,
    parent_uuid: Option<String>,
    agent_id: Option<String>,
    message: Option<Message>,
}

/// Subagent calls whose lines a log may hold, kept at most: a session that
/// sends off more than this has the oldest forgotten.
const MAX_ASKED: usize = 200;

impl Inline {
    fn read_line(&mut self, raw: &str) {
        let Ok(l) = serde_json::from_str::<SideLine>(raw) else {
            return;
        };
        let content = l.message.and_then(|m| m.content);
        if !l.is_sidechain {
            // A call sending a subagent off: its prompt starts its lines.
            if l.kind.as_deref() != Some("assistant") {
                return;
            }
            let Some(serde_json::Value::Array(blocks)) = content else {
                return;
            };
            for b in blocks {
                let tool = b.get("name").and_then(|n| n.as_str()).unwrap_or("");
                let id = b.get("id").and_then(|i| i.as_str());
                let prompt = b.pointer("/input/prompt").and_then(|p| p.as_str());
                if let (true, Some(id), Some(prompt)) = (SUBAGENTS.contains(&tool), id, prompt) {
                    self.asked.push((prompt.trim().to_string(), id.to_string()));
                    if self.asked.len() > MAX_ASKED {
                        self.asked.remove(0);
                    }
                }
            }
            return;
        }
        let call = l
            .parent_uuid
            .as_ref()
            .and_then(|p| self.lines.get(p))
            .or_else(|| l.agent_id.as_ref().and_then(|a| self.agents.get(a)))
            .cloned()
            .or_else(|| {
                // Its first line: the prompt a call gave it.
                let said = match content.as_ref()? {
                    serde_json::Value::String(t) => t.trim().to_string(),
                    other => result_text(other).trim().to_string(),
                };
                let at = self.asked.iter().position(|(p, _)| *p == said)?;
                Some(self.asked.remove(at).1)
            });
        let Some(call) = call else {
            return;
        };
        if let Some(uuid) = l.uuid {
            self.lines.insert(uuid, call.clone());
        }
        if let Some(agent) = l.agent_id {
            self.agents.insert(agent, call.clone());
        }
        self.reads
            .entry(call)
            .or_insert_with(|| Reading {
                sidechain: true,
                ..Reading::default()
            })
            .read_line(raw);
    }

    fn catch_up(&mut self) {
        let Ok(len) = std::fs::metadata(&self.log).map(|m| m.len()) else {
            return;
        };
        if len < self.offset {
            *self = Inline {
                log: self.log.clone(),
                ..Inline::default()
            };
        }
        let Ok(mut f) = File::open(&self.log) else {
            return;
        };
        if len == self.offset || f.seek(SeekFrom::Start(self.offset)).is_err() {
            return;
        }
        let mut reader = BufReader::new(f);
        let mut line = Vec::new();
        loop {
            line.clear();
            let Ok(n) = reader.read_until(b'\n', &mut line) else {
                break;
            };
            if n == 0 || line.last() != Some(&b'\n') {
                break;
            }
            self.offset += n as u64;
            if let Ok(text) = std::str::from_utf8(&line) {
                // Cheap reject: only calls and subagent lines matter here.
                if text.contains("\"isSidechain\":true") || text.contains("\"tool_use\"") {
                    self.read_line(text);
                }
            }
        }
    }
}

/// A subagent's own log beside the session's: the one whose meta names
/// `call`, else the one named by `agent`, its agent id.
pub(crate) fn own_log(
    main: &std::path::Path,
    session: &str,
    call: &str,
    agent: Option<&str>,
) -> Option<PathBuf> {
    let dir = main.parent()?.join(session).join("subagents");
    let named = std::fs::read_dir(&dir).ok()?.flatten().find_map(|e| {
        let path = e.path();
        let name = path.file_name()?.to_str()?;
        let stem = name.strip_suffix(".meta.json")?;
        let meta: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).ok()?).ok()?;
        (meta.get("toolUseId").and_then(|t| t.as_str()) == Some(call))
            .then(|| dir.join(format!("{stem}.jsonl")))
    });
    named
        .or_else(|| agent.map(|a| dir.join(format!("agent-{a}.jsonl"))))
        .filter(|p| p.is_file())
}

/// What the subagent sent off by the call `call` in `session` did, read as a
/// thread from its own log or its lines in the session's; the entries
/// numbered `from` on. `agent` is its agent id, when the call's result said.
/// None when no log has it (yet).
pub async fn subagent_transcript(
    session: String,
    call: String,
    agent: Option<String>,
    from: Option<u64>,
    state: &SubagentState,
) -> Result<Option<Transcript>, String> {
    let subagents = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let agent = agent.filter(|a| plain_id(a));
        if !plain_id(&session) || !plain_id(&call) {
            return Ok(None);
        }
        let mut s = subagents.lock().map_err(|e| e.to_string())?;
        let key = format!("{session}/{call}");
        if !s.own.contains_key(&key) {
            let root = logs_root().ok_or("no home folder to find Claude Code's logs in")?;
            let Some(main) = find_log(&root, &session) else {
                return Ok(None);
            };
            if let Some(log) = own_log(&main, &session, &call, agent.as_deref()) {
                if s.own.len() >= MAX_OPENED {
                    let oldest = s.own.iter().min_by_key(|(_, (_, at))| *at);
                    if let Some(k) = oldest.map(|(k, _)| k.clone()) {
                        s.own.remove(&k);
                    }
                }
                let read = Reading {
                    log,
                    sidechain: true,
                    ..Reading::default()
                };
                s.own.insert(key.clone(), (read, 0));
            } else {
                // Another session's lines make way.
                if s.inline.as_ref().map(|(id, _)| id.as_str()) != Some(session.as_str()) {
                    let read = Inline {
                        log: main,
                        ..Inline::default()
                    };
                    s.inline = Some((session.clone(), read));
                }
                let (_, inline) = s.inline.as_mut().expect("just set");
                inline.catch_up();
                return Ok(inline.reads.get(&call).map(|r| r.since(from)));
            }
        }
        s.asks += 1;
        let asks = s.asks;
        let (r, at) = s.own.get_mut(&key).expect("just inserted");
        *at = asks;
        let _ = r.catch_up();
        Ok(Some(r.since(from)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript::tests::{read, DONE, PROMPT, SEND};

    /// A subagent's lines as older Claude Code wrote them into the session's
    /// own log: two at once, interleaved, each chained by its parent.
    fn side(uuid: &str, parent: Option<&str>, kind: &str, content: &str) -> String {
        let parent = parent.map_or("null".to_string(), |p| format!("\"{p}\""));
        format!(
            r#"{{"type":"{kind}","isSidechain":true,"uuid":"{uuid}","parentUuid":{parent},"timestamp":"2026-10-14T01:00:10Z","message":{{"content":{content}}}}}"#
        )
    }

    #[test]
    fn subagent_lines_in_the_sessions_log_go_with_their_call_and_stay_out_of_the_thread() {
        let lines = [
            PROMPT.to_string(),
            SEND.to_string(),
            side("b1", None, "user", r#""Read the sitemap route.""#),
            side(
                "a1",
                None,
                "user",
                r#""Find every place that builds a product URL.""#,
            ),
            side(
                "a2",
                Some("a1"),
                "assistant",
                r#"[{"type":"tool_use","id":"t9","name":"Grep","input":{"pattern":"slugify"}}]"#,
            ),
            side(
                "b2",
                Some("b1"),
                "assistant",
                r#"[{"type":"text","text":"It uses p.slug."}]"#,
            ),
            side(
                "a3",
                Some("a2"),
                "user",
                r#"[{"type":"tool_result","tool_use_id":"t9","content":"3 files"}]"#,
            ),
            side(
                "a4",
                Some("a3"),
                "assistant",
                r#"[{"type":"text","text":"Three places build one."}]"#,
            ),
            // A stray run nobody asked for, and the thread's own reply.
            side("c1", None, "user", r#""Something else.""#),
            DONE.to_string(),
        ];
        let mut inline = Inline::default();
        for l in &lines {
            inline.read_line(l);
        }
        let said = |call: &str| {
            inline.reads[call]
                .entries
                .iter()
                .map(|e| format!("{} {}", e.kind, e.text))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            said("toolu_s1"),
            [
                "you Find every place that builds a product URL.",
                "steps ",
                "claude Three places build one."
            ]
        );
        assert_eq!(inline.reads["toolu_s1"].entries[1].steps[0].ok, Some(true));
        assert_eq!(
            said("toolu_s2"),
            ["you Read the sitemap route.", "claude It uses p.slug."]
        );
        assert_eq!(inline.reads.len(), 2, "a run no call started is left out");
        let main = read(&lines.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(
            main.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
            ["you", "steps", "claude"],
            "the thread itself reads as it did"
        );
    }

    #[test]
    fn a_subagents_own_log_is_found_by_its_call() {
        let root = std::env::temp_dir().join(format!("subagents-{}", std::process::id()));
        let dir = root.join("sess-1").join("subagents");
        std::fs::create_dir_all(&dir).unwrap();
        let main = root.join("sess-1.jsonl");
        std::fs::write(&main, format!("{PROMPT}\n{SEND}\n")).unwrap();
        std::fs::write(
            dir.join("agent-af00a1.meta.json"),
            r#"{"agentType":"Explore","description":"Find every slug builder","toolUseId":"toolu_s1"}"#,
        )
        .unwrap();
        let first = side(
            "a1",
            None,
            "user",
            r#""Find every place that builds a product URL.""#,
        );
        let reply = side(
            "a2",
            Some("a1"),
            "assistant",
            r#"[{"type":"text","text":"Three places."}]"#,
        );
        std::fs::write(
            dir.join("agent-af00a1.jsonl"),
            format!("{first}\n{reply}\n"),
        )
        .unwrap();
        std::fs::write(dir.join("agent-bb.jsonl"), format!("{first}\n")).unwrap();
        let found = own_log(&main, "sess-1", "toolu_s1", None);
        let by_id = own_log(&main, "sess-1", "toolu_s2", Some("bb"));
        let none = own_log(&main, "sess-1", "toolu_s2", Some("cc"));
        let mut r = Reading {
            log: found.clone().unwrap(),
            sidechain: true,
            ..Reading::default()
        };
        r.catch_up().unwrap();
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(found, Some(dir.join("agent-af00a1.jsonl")), "by its meta");
        assert_eq!(by_id, Some(dir.join("agent-bb.jsonl")), "by its agent id");
        assert_eq!(none, None);
        assert_eq!(
            r.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
            ["you", "claude"],
            "its own lines, sidechain and all"
        );
    }
}
