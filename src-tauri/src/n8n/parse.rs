//! n8n's answers as the apps show them (pure). Read defensively: where the
//! failed node and its error live isn't documented, so a run's detail is
//! searched in the places n8n has kept them (`resultData.error`, then each
//! node's runs in `runData`), and a missing field is a missing value, never
//! an error.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// How much of an error message is kept.
pub const ERROR_CHARS: usize = 300;
const WEBHOOK: &str = "n8n-nodes-base.webhook";
const METHODS: [&str; 6] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
const STICKY: &str = "n8n-nodes-base.stickyNote";

/// One workflow and its latest runs.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    pub id: String,
    pub name: String,
    pub on: bool,
    /// It has a Webhook trigger (for running it by hand, S147).
    pub has_webhook: bool,
    pub executions: Vec<Execution>,
    /// The node a run by hand goes up to (S147): see `end_node`.
    #[serde(skip)]
    pub end_node: Option<String>,
    /// Its Webhook trigger, for running it through its production URL when
    /// `/run` can't (S147).
    #[serde(skip)]
    pub hook: Option<Hook>,
}

/// A Webhook trigger's production address, under `<base>/webhook/`.
#[derive(Clone, Debug, PartialEq)]
pub struct Hook {
    pub path: String,
    /// GET, POST, …: n8n's default is GET.
    pub method: String,
}

/// One run of a workflow.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub id: String,
    /// canceled, crashed, error, new, running, success, unknown or waiting.
    pub status: String,
    pub started_at: Option<String>,
    pub stopped_at: Option<String>,
    pub duration_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed_node: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_of: Option<String>,
}

impl Execution {
    /// A run that ended badly, whose node and error are worth a look.
    pub fn failed(&self) -> bool {
        matches!(self.status.as_str(), "error" | "crashed")
    }
}

/// Where a failed run stopped, from its detail.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Failure {
    pub node: Option<String>,
    pub error: Option<String>,
}

/// An id n8n writes as a string or a number.
pub(crate) fn id_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn text(v: &Value) -> Option<String> {
    v.as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

/// A page's `data` and `nextCursor`.
fn page(body: &str) -> Result<(Vec<Value>, Option<String>), String> {
    let v: Value =
        serde_json::from_str(body).map_err(|_| "n8n's answer wasn't JSON".to_string())?;
    let data = v
        .get("data")
        .and_then(Value::as_array)
        .ok_or("n8n's answer had no list in it")?
        .clone();
    Ok((data, text(&v["nextCursor"])))
}

/// One page of `GET /workflows`: the workflows not archived, without their
/// runs yet, and the cursor for the next page.
pub fn workflows_page(body: &str) -> Result<(Vec<Workflow>, Option<String>), String> {
    let (data, next) = page(body)?;
    let list = data
        .iter()
        .filter(|w| w["isArchived"].as_bool() != Some(true))
        .filter_map(|w| {
            Some(Workflow {
                id: id_of(&w["id"])?,
                name: text(&w["name"]).unwrap_or_else(|| "Untitled workflow".into()),
                on: is_on(w),
                has_webhook: w["nodes"]
                    .as_array()
                    .is_some_and(|ns| ns.iter().any(|n| n["type"].as_str() == Some(WEBHOOK))),
                executions: Vec::new(),
                end_node: end_node(w),
                hook: hook(w),
            })
        })
        .collect();
    Ok((list, next))
}

/// A node that does something (not a sticky note, not switched off).
fn working(n: &&Value) -> bool {
    n["type"].as_str() != Some(STICKY) && n["disabled"].as_bool() != Some(true)
}

/// Where a run by hand ends: the node nothing goes on from (no outgoing
/// `connections` of any kind), and with several, the last of them in
/// `nodes` order (one destination is all `/run` takes; LATER.md).
pub fn end_node(w: &Value) -> Option<String> {
    let goes_on = |name: &str| {
        w["connections"][name].as_object().is_some_and(|kinds| {
            kinds.values().any(|outs| {
                outs.as_array().is_some_and(|outs| {
                    outs.iter()
                        .any(|branch| branch.as_array().is_some_and(|b| !b.is_empty()))
                })
            })
        })
    };
    w["nodes"]
        .as_array()?
        .iter()
        .filter(working)
        .filter_map(|n| text(&n["name"]))
        .rfind(|name| !goes_on(name))
}

/// The workflow's first Webhook trigger with a path.
pub fn hook(w: &Value) -> Option<Hook> {
    w["nodes"]
        .as_array()?
        .iter()
        .filter(working)
        .filter(|n| n["type"].as_str() == Some(WEBHOOK))
        .find_map(|n| {
            let p = &n["parameters"];
            let path = text(&p["path"])?.trim_matches('/').to_string();
            let method = text(&p["httpMethod"])
                .map(|m| m.to_ascii_uppercase())
                .filter(|m| METHODS.contains(&m.as_str()))
                .unwrap_or_else(|| "GET".into());
            (!path.is_empty()).then_some(Hook { path, method })
        })
}

/// On: published (`activeVersionId`, n8n 2.x), else the older `active`.
fn is_on(w: &Value) -> bool {
    match w.get("activeVersionId") {
        Some(v) => !v.is_null(),
        None => w["active"].as_bool().unwrap_or(false),
    }
}

/// Milliseconds from start to stop, when both parse.
fn duration(start: Option<&str>, stop: Option<&str>) -> Option<i64> {
    let at = |s: &str| chrono::DateTime::parse_from_rfc3339(s).ok();
    let (a, b) = (at(start?)?, at(stop?)?);
    Some((b - a).num_milliseconds().max(0))
}

fn execution(e: &Value) -> Option<Execution> {
    let started_at = text(&e["startedAt"]);
    let stopped_at = text(&e["stoppedAt"]);
    Some(Execution {
        id: id_of(&e["id"])?,
        status: text(&e["status"]).unwrap_or_else(|| "unknown".into()),
        duration_ms: duration(started_at.as_deref(), stopped_at.as_deref()),
        started_at,
        stopped_at,
        failed_node: None,
        error: None,
        retry_of: id_of(&e["retryOf"]),
    })
}

/// `GET /executions?workflowId=…`: its runs, newest first as n8n lists them.
pub fn executions_page(body: &str) -> Result<Vec<Execution>, String> {
    Ok(page(body)?.0.iter().filter_map(execution).collect())
}

/// A message cut to ERROR_CHARS characters, with an ellipsis when cut.
pub fn cut(msg: &str) -> String {
    let msg = msg.trim();
    if msg.chars().count() <= ERROR_CHARS {
        return msg.to_string();
    }
    let mut s: String = msg.chars().take(ERROR_CHARS - 1).collect();
    s.push('…');
    s
}

/// The first node in `runData` with an error in one of its runs.
fn run_data_error(run_data: &Value) -> Option<(String, Option<String>)> {
    run_data.as_object()?.iter().find_map(|(node, runs)| {
        let err = runs.as_array()?.iter().find_map(|r| {
            let e = r.get("error").filter(|e| !e.is_null())?;
            Some(text(&e["message"]))
        })?;
        Some((node.clone(), err))
    })
}

/// `GET /executions/{id}?includeData=true`: the node it failed at and its
/// error, from wherever n8n put them. Nothing for a run with no data.
pub fn failure(body: &str) -> Failure {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Failure::default();
    };
    let result = &v["data"]["resultData"];
    let top = &result["error"];
    let from_runs = run_data_error(&result["runData"]);
    let error = text(&top["message"])
        .or_else(|| text(&top["description"]))
        .or_else(|| from_runs.as_ref().and_then(|(_, e)| e.clone()));
    let node = text(&top["node"]["name"])
        .or_else(|| from_runs.map(|(n, _)| n))
        .or_else(|| {
            // The last node run is where it stopped only when it failed.
            error
                .as_ref()
                .and_then(|_| text(&result["lastNodeExecuted"]))
        });
    Failure {
        node,
        error: error.map(|e| cut(&e)),
    }
}
