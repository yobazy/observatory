//! Reaching the other machines for the endpoint: the ones in Settings ›
//! Machines (and a serve's `--peer`s), each through its `observatory serve`
//! with the token this machine was paired with (machine_pair.rs). The token
//! goes to curl on its stdin, never on a command line or in a log.

use super::cli::Spawn;
use super::endpoint::Reach;
use crate::machine_pair::{fetch_within, said, token_for};
use crate::scope_guard::{self, Scopes, Verdict};
use crate::serve::machines::{parse_peer, Peer};
use serde_json::{json, Value};

/// Seconds a thread's start may take there: a new worktree can be slow.
const SPAWN_SECS: u32 = 120;
const LIST_SECS: u32 = 15;

/// A machine `--on` may name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Machine {
    pub name: String,
    pub url: String,
    pub paired: bool,
}

/// The machines in the prefs' list (`machineList`, else the older
/// `machines` text), then `peers` not already named, each once.
pub fn listed(prefs: &Value, peers: &[Peer]) -> Vec<Peer> {
    let named: Vec<Peer> = match prefs.get("machineList").and_then(Value::as_array) {
        Some(list) => list
            .iter()
            .filter_map(|m| {
                let name = m.get("name")?.as_str()?;
                let url = m.get("url")?.as_str()?;
                parse_peer(&format!("{name}={url}")).ok()
            })
            .collect(),
        None => prefs
            .get("machines")
            .and_then(Value::as_str)
            .unwrap_or("")
            .split(['\n', ','])
            .filter_map(|s| parse_peer(s.trim()).ok())
            .collect(),
    };
    let mut out: Vec<Peer> = Vec::new();
    for p in named.into_iter().chain(peers.iter().cloned()) {
        if !out.iter().any(|o| o.name.eq_ignore_ascii_case(&p.name)) {
            out.push(p);
        }
    }
    out
}

/// The machine `name` means, or a one-line reason with the names it takes.
pub fn pick<'a>(list: &'a [Machine], name: &str, here: &str) -> Result<&'a Machine, String> {
    let name = name.trim();
    if name.eq_ignore_ascii_case(here) {
        return Err(format!(
            "{here} is this machine: start a thread here with nebula spawn."
        ));
    }
    let found = list.iter().find(|m| m.name.eq_ignore_ascii_case(name));
    let paired: Vec<&str> = list
        .iter()
        .filter(|m| m.paired)
        .map(|m| m.name.as_str())
        .collect();
    match found {
        Some(m) if m.paired => Ok(m),
        Some(m) => Err(format!(
            "{} isn't paired with {here}: pair it in Settings › Machines.",
            m.name
        )),
        None if paired.is_empty() => Err(format!(
            "No machine called {name}, and none is paired yet: pair one in Settings › Machines."
        )),
        None => Err(format!(
            "No machine called {name}. Machines: {}.",
            paired.join(", ")
        )),
    }
}

/// The answer to one call there: its JSON, or what it said instead.
fn answered(machine: &str, got: Result<(u16, String), String>) -> Result<Value, String> {
    let (code, body) = got.map_err(|e| format!("{machine}: {e}"))?;
    match code {
        200 => serde_json::from_str(&body)
            .map_err(|_| format!("{machine} answered, but not as Observatory does.")),
        401 => Err(format!(
            "{machine} doesn't take this machine's pairing any more: pair it again in Settings › Machines."
        )),
        405 => Err(format!(
            "{machine}'s Observatory is too old to start threads from here: update it there."
        )),
        _ => Err(said(&body)),
    }
}

/// The real thing: this machine's list, its tokens, and the guard's files.
pub struct Paired;

impl Paired {
    fn list(&self) -> Vec<Machine> {
        let prefs = crate::settings::read_desktop_prefs();
        listed(&prefs, &crate::serve::machines::get().peers)
            .into_iter()
            .map(|p| Machine {
                paired: token_for(&p.url).is_some(),
                name: p.name,
                url: p.url,
            })
            .collect()
    }

    fn reach(&self, on: &str) -> Result<(Machine, String), String> {
        let list = self.list();
        let m = pick(&list, on, &crate::machine_pair::here_name())?.clone();
        let token = token_for(&m.url)
            .ok_or_else(|| format!("{} isn't paired: pair it in Settings › Machines.", m.name))?;
        Ok((m, token))
    }
}

impl Reach for Paired {
    fn machines(&self) -> Result<Value, String> {
        let list: Vec<Value> = self
            .list()
            .into_iter()
            .map(|m| json!({ "name": m.name, "paired": m.paired }))
            .collect();
        Ok(json!({ "machines": list }))
    }

    fn projects(&self, on: &str) -> Result<Value, String> {
        let (m, token) = self.reach(on)?;
        let url = format!("{}/agent/projects", m.url);
        answered(&m.name, fetch_within(&url, Some(&token), None, LIST_SECS))
    }

    fn spawn(&self, s: &Spawn) -> Result<Value, String> {
        let (m, token) = self.reach(&s.on)?;
        let url = format!("{}/agent/spawn", m.url);
        let body = spawn_body(s).to_string();
        answered(
            &m.name,
            fetch_within(&url, Some(&token), Some(&body), SPAWN_SECS),
        )
    }

    fn guard(&self, from: Option<&str>, project: &str) -> Result<(), String> {
        let scopes: Scopes = std::fs::read_to_string(scope_guard::scopes_path())
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        allowed(&scopes, from, project, &scope_guard::home())
    }
}

/// What `POST /agent/spawn` gets for a spawn (serve/spawn.rs's `Ask`).
pub fn spawn_body(s: &Spawn) -> Value {
    json!({
        "project": s.project,
        "worktree": s.worktree,
        "base": s.base,
        "kind": s.kind,
        "task": s.task,
        "model": s.model,
        "effort": s.effort,
    })
}

/// The guard's verdict on `from` starting a thread in `project` elsewhere,
/// as it judges the same `observatory spawn` in a Bash call. An agent the
/// guard doesn't know is let through, as its hook lets it through.
pub fn allowed(
    scopes: &Scopes,
    from: Option<&str>,
    project: &str,
    home: &std::path::Path,
) -> Result<(), String> {
    let Some(me) = from.and_then(|id| scopes.agents.iter().find(|a| a.id == id)) else {
        return Ok(());
    };
    let command = format!(
        "observatory spawn --project {} task",
        scope_guard::quote(project)
    );
    let call = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
    match scope_guard::decide(scopes, me, &call, home) {
        Verdict::Allow => Ok(()),
        Verdict::Ask(why) | Verdict::Deny(why) => Err(format!("Observatory: {why}")),
    }
}
