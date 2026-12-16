//! Acting on an instance's workflows (S147): retry a failed run, run a
//! workflow now, and turn it on or off. Each is one POST to n8n's public API
//! (client.rs), and Run now falls back to the workflow's Webhook trigger
//! when `/run` can't start it. A refused key (401) is the instance's
//! trouble and shows as `bad_key`, as a read's does; anything else, a 403
//! included, is that action's alone and is said where it was clicked.

use super::client::{enc, Conn, Post, Reply};
use super::health::Read;
use super::parse::{cut, id_of, Workflow};
use super::store::{self, Entry};
use super::{blocking, global, now_ms, N8n};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Act {
    Retry,
    Run,
    TurnOn,
    TurnOff,
}

impl Act {
    fn verb(self) -> &'static str {
        match self {
            Act::Retry => "retry runs",
            Act::Run => "run workflows",
            Act::TurnOn => "turn workflows on",
            Act::TurnOff => "turn workflows off",
        }
    }
}

/// Why an action didn't happen.
#[derive(Debug, PartialEq)]
pub enum Failed {
    /// n8n refused the key itself (401).
    BadKey,
    /// Anything else, in words to show.
    Said(String),
}

/// What Run now did.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RunAnswer {
    /// It's started. `/run` names the run; a webhook doesn't, so that run
    /// is the workflow's first after the click.
    #[serde(rename_all = "camelCase")]
    Started {
        execution_id: Option<String>,
        via_webhook: bool,
    },
    /// Nothing here can start it.
    Blocked { reason: String },
}

pub const NO_WEBHOOK: &str = "Add a Webhook trigger to run it from here";
pub const TURN_ON: &str = "Turn it on to run it through its webhook";

/// n8n's own reason, from its `{message}`, else its status.
fn reason(r: &Reply) -> String {
    serde_json::from_str::<Value>(&r.body)
        .ok()
        .and_then(|v| v["message"].as_str().map(cut))
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| format!("n8n answered {}.", r.status))
}

/// An API answer as an action's outcome.
fn verdict(reply: Result<Reply, String>, act: Act) -> Result<Reply, Failed> {
    let r = reply.map_err(|_| Failed::Said("Can't reach n8n.".into()))?;
    match r.status {
        200..=299 => Ok(r),
        401 => Err(Failed::BadKey),
        403 => Err(Failed::Said(format!("This key can't {}.", act.verb()))),
        _ => Err(Failed::Said(reason(&r))),
    }
}

/// Retry a failed run with the workflow as it is now (`loadWorkflow`), so a
/// fix just made in the editor is what runs. The new run's id, when n8n
/// gives it.
pub fn retry(api: &dyn Post, execution_id: &str, idem: &str) -> Result<Option<String>, Failed> {
    let path = format!("/executions/{}/retry", enc(execution_id));
    let body = json!({ "loadWorkflow": true }).to_string();
    let r = verdict(api.post(&path, Some(&body), Some(idem)), Act::Retry)?;
    Ok(serde_json::from_str::<Value>(&r.body)
        .ok()
        .and_then(|v| id_of(&v["id"])))
}

/// Turn a workflow on (publish it) or off: n8n 2.x's `publish` and
/// `unpublish`, else an older n8n's `activate` and `deactivate`.
pub fn set_on(api: &dyn Post, workflow_id: &str, on: bool) -> Result<(), Failed> {
    let id = enc(workflow_id);
    let (now, older, act) = if on {
        ("publish", "activate", Act::TurnOn)
    } else {
        ("unpublish", "deactivate", Act::TurnOff)
    };
    let reply = api.post(&format!("/workflows/{id}/{now}"), None, None);
    let reply = match &reply {
        Ok(r) if r.status == 404 => api.post(&format!("/workflows/{id}/{older}"), None, None),
        _ => reply,
    };
    verdict(reply, act).map(|_| ())
}

/// Run a workflow now: `/run` up to its end node, else, when that needs an
/// outside event (409) or this n8n has no `/run` (404, 405), its Webhook
/// trigger, if it has one and is on.
pub fn run(api: &dyn Post, w: &Workflow, idem: &str) -> Result<RunAnswer, Failed> {
    if let Some(end) = &w.end_node {
        let body = json!({
            "runData": {},
            "destinationNode": { "nodeName": end, "mode": "inclusive" },
        })
        .to_string();
        let path = format!("/workflows/{}/run", enc(&w.id));
        let reply = api.post(&path, Some(&body), Some(idem));
        if !matches!(&reply, Ok(r) if matches!(r.status, 404 | 405 | 409)) {
            let r = verdict(reply, Act::Run)?;
            let id = serde_json::from_str::<Value>(&r.body)
                .ok()
                .and_then(|v| id_of(&v["executionId"]));
            return Ok(RunAnswer::Started {
                execution_id: id,
                via_webhook: false,
            });
        }
    }
    let Some(hook) = &w.hook else {
        return Ok(RunAnswer::Blocked {
            reason: NO_WEBHOOK.into(),
        });
    };
    if !w.on {
        return Ok(RunAnswer::Blocked {
            reason: TURN_ON.into(),
        });
    }
    // The webhook's own answer: its auth, if it has any, isn't the API key's.
    let path = format!("/webhook/{}", hook.path);
    match api.webhook(&hook.method, &path) {
        Ok(r) if (200..300).contains(&r.status) => Ok(RunAnswer::Started {
            execution_id: None,
            via_webhook: true,
        }),
        Ok(r) => Err(Failed::Said(format!(
            "Its webhook answered {}: {}",
            r.status,
            reason(&r)
        ))),
        Err(_) => Err(Failed::Said("Can't reach n8n.".into())),
    }
}

/// A key for one click, so n8n starts one run however often it's sent.
fn idempotency() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!(
        "observatory-{nanos:x}-{:x}",
        N.fetch_add(1, Ordering::Relaxed)
    )
}

impl N8n {
    /// An action's outcome. Done: the instance is read again at once, to
    /// show what it started. A refused key marks the instance as a read's
    /// would; anything else is said and changes nothing.
    pub(super) fn acted<T>(&self, entry: &Entry, got: Result<T, Failed>) -> Result<T, String> {
        match got {
            Ok(v) => {
                self.read_soon(&entry.id, false);
                Ok(v)
            }
            Err(Failed::BadKey) => {
                let details = self.take_details(&entry.id);
                self.record(entry, Err(Read::BadKey), details, now_ms());
                Err("n8n refused the key. Replace it in Settings › n8n.".into())
            }
            Err(Failed::Said(why)) => Err(why),
        }
    }

    /// A workflow as last read.
    fn workflow(&self, id: &str, workflow_id: &str) -> Option<Workflow> {
        self.snapshot(id)?
            .workflows
            .into_iter()
            .find(|w| w.id == workflow_id)
    }

    /// Show a workflow on or off at once, before the next read says so.
    pub(super) fn show_on(&self, id: &str, workflow_id: &str, on: bool) {
        let snap = self.live.lock().ok().and_then(|mut m| {
            let snap = m.get_mut(id)?.snapshot.as_mut()?;
            snap.workflows.iter_mut().find(|w| w.id == workflow_id)?.on = on;
            Some(snap.clone())
        });
        if let Some(s) = snap {
            self.say(&s);
        }
    }
}

impl N8n {
    /// The instance and a connection to it with its key.
    fn conn_for(&self, id: &str) -> Result<(Entry, Conn), String> {
        let entry = self
            .entries()
            .into_iter()
            .find(|e| e.id == id)
            .ok_or("That n8n isn't connected any more.")?;
        let key = store::key(&self.dir, id)
            .ok_or("n8n's key is missing. Replace it in Settings › n8n.")?;
        let conn = Conn::new(entry.base_url.clone(), key);
        Ok((entry, conn))
    }

    /// Retry a failed run; the new run's id, when n8n gives it.
    pub fn retry_run(&self, id: &str, execution_id: &str) -> Result<Option<String>, String> {
        let (entry, conn) = self.conn_for(id)?;
        let got = retry(&conn, execution_id, &idempotency());
        self.acted(&entry, got)
    }

    /// Run a workflow now (see `run`).
    pub fn run_now(&self, id: &str, workflow_id: &str) -> Result<RunAnswer, String> {
        let (entry, conn) = self.conn_for(id)?;
        let w = self
            .workflow(id, workflow_id)
            .ok_or("That workflow isn't in n8n's last read. Refresh, then try again.")?;
        let got = run(&conn, &w, &idempotency());
        self.acted(&entry, got)
    }

    /// Turn a workflow on or off; n8n's reason when it won't.
    pub fn turn(&self, id: &str, workflow_id: &str, on: bool) -> Result<(), String> {
        let (entry, conn) = self.conn_for(id)?;
        let got = set_on(&conn, workflow_id, on);
        let done = got.is_ok();
        let out = self.acted(&entry, got);
        if done {
            self.show_on(id, workflow_id, on);
        }
        out
    }
}

// ---- Commands ----

/// Retry a failed run; the new run's id, when n8n gives it.
#[tauri::command]
pub async fn n8n_retry(id: String, execution_id: String) -> Result<Option<String>, String> {
    blocking(move || global().retry_run(&id, &execution_id)).await
}

/// Run a workflow now (see `run`).
#[tauri::command]
pub async fn n8n_run(id: String, workflow_id: String) -> Result<RunAnswer, String> {
    blocking(move || global().run_now(&id, &workflow_id)).await
}

/// Turn a workflow on or off; n8n's reason when it won't.
#[tauri::command]
pub async fn n8n_set_on(id: String, workflow_id: String, on: bool) -> Result<(), String> {
    blocking(move || global().turn(&id, &workflow_id, on)).await
}
