//! n8n on the phone (S148): the serve's commands for this machine's n8n
//! instance, which this serve reads on its own clock (n8n/poll.rs) with the
//! key kept here (n8n/store.rs, a 0600 file off macOS). A phone connects it
//! by sending the key once, inside `n8n_connect` over its paired socket; it's
//! written to the store and never answered back or logged. The rest take the
//! instance's id, as the desktop's commands do.
//!
//! Dismissed failures (pipelineFailures.ts `dismiss`) are kept here too, in
//! `n8n-dismissed.json` beside `n8n.json`, so the phone's web view and the
//! iPhone app agree; the Mac's desktop keeps its own.

use super::commands::Reply;
use crate::n8n::N8n;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

const DISMISSED: &str = "n8n-dismissed.json";

/// Each workflow's latest failed run when it was dismissed, by workflow.
pub type Dismissed = BTreeMap<String, String>;

fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, Value> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null))
        .map_err(|_| Value::String(format!("Bad argument {name}.")))
}

fn res<T: Serialize>(r: Result<T, String>) -> Reply {
    match r {
        Ok(v) => serde_json::to_value(v).map_err(|e| Value::String(e.to_string())),
        Err(e) => Err(Value::String(e)),
    }
}

/// Run `f` off the socket's thread: every call to n8n is a blocking curl.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// The dismissals, by instance.
fn all(dir: &Path) -> BTreeMap<String, Dismissed> {
    std::fs::read_to_string(dir.join(DISMISSED))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn write_all(dir: &Path, all: &BTreeMap<String, Dismissed>) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = dir.join(DISMISSED);
    let tmp = file.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(all).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

/// What's dismissed for instance `id`.
pub fn dismissed(dir: &Path, id: &str) -> Dismissed {
    all(dir).remove(id).unwrap_or_default()
}

/// Hide a workflow's row until it fails after `execution_id`; what's
/// dismissed for the instance after.
pub fn dismiss(
    dir: &Path,
    id: &str,
    workflow_id: &str,
    execution_id: &str,
) -> Result<Dismissed, String> {
    let mut a = all(dir);
    let d = a.entry(id.to_string()).or_default();
    d.insert(workflow_id.to_string(), execution_id.to_string());
    let out = d.clone();
    write_all(dir, &a)?;
    Ok(out)
}

fn forget(dir: &Path, id: &str) {
    let mut a = all(dir);
    if a.remove(id).is_some() {
        let _ = write_all(dir, &a);
    }
}

/// An n8n command's answer, or None for a command that isn't one.
pub async fn call(cmd: &str, a: &Value, n8n: &'static N8n) -> Option<Reply> {
    Some(match cmd {
        "n8n_connect" => {
            let (url, key): (String, String) = match (arg(a, "url"), arg(a, "key")) {
                (Ok(u), Ok(k)) => (u, k),
                (Err(e), _) | (_, Err(e)) => return Some(Err(e)),
            };
            res(blocking(move || n8n.connect(&url, &key)).await)
        }
        "n8n_instances" => res(Ok(n8n.entries())),
        "n8n_remove" => {
            let id: String = match arg(a, "id") {
                Ok(v) => v,
                Err(e) => return Some(Err(e)),
            };
            res(blocking(move || {
                n8n.forget(&id)?;
                forget(n8n.dir(), &id);
                Ok(())
            })
            .await)
        }
        "n8n_snapshot" => match arg::<String>(a, "id") {
            Ok(id) => res(Ok(n8n.snapshot(&id))),
            Err(e) => Err(e),
        },
        "n8n_watch" => match arg::<bool>(a, "open") {
            Ok(open) => {
                n8n.watch(open);
                res(Ok(()))
            }
            Err(e) => Err(e),
        },
        "n8n_refresh" => match arg::<String>(a, "id") {
            Ok(id) => {
                n8n.read_soon(&id, false);
                res(Ok(()))
            }
            Err(e) => Err(e),
        },
        "n8n_retry" => match (arg::<String>(a, "id"), arg::<String>(a, "executionId")) {
            (Ok(id), Ok(run)) => res(blocking(move || n8n.retry_run(&id, &run)).await),
            (Err(e), _) | (_, Err(e)) => Err(e),
        },
        "n8n_run" => match (arg::<String>(a, "id"), arg::<String>(a, "workflowId")) {
            (Ok(id), Ok(w)) => res(blocking(move || n8n.run_now(&id, &w)).await),
            (Err(e), _) | (_, Err(e)) => Err(e),
        },
        "n8n_set_on" => match (
            arg::<String>(a, "id"),
            arg::<String>(a, "workflowId"),
            arg::<bool>(a, "on"),
        ) {
            (Ok(id), Ok(w), Ok(on)) => res(blocking(move || n8n.turn(&id, &w, on)).await),
            (Err(e), _, _) | (_, Err(e), _) | (_, _, Err(e)) => Err(e),
        },
        "n8n_dismiss" => match (
            arg::<String>(a, "id"),
            arg::<String>(a, "workflowId"),
            arg::<String>(a, "executionId"),
        ) {
            (Ok(id), Ok(w), Ok(run)) => res(dismiss(n8n.dir(), &id, &w, &run)),
            (Err(e), _, _) | (_, Err(e), _) | (_, _, Err(e)) => Err(e),
        },
        "n8n_dismissed" => match arg::<String>(a, "id") {
            Ok(id) => res(Ok(dismissed(n8n.dir(), &id))),
            Err(e) => Err(e),
        },
        _ => return None,
    })
}

#[cfg(test)]
#[path = "n8n_tests.rs"]
mod tests;
