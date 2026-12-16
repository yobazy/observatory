//! Reading an instance, and the clock that does it: every 60 s while an
//! instance is connected, every 15 s while the Pipelines page is open, after
//! a backoff while it can't be reached, and not at all once its key is
//! refused, until the key is replaced (mod.rs n8n_connect).

use super::client::{enc, Fetch, Reply};
use super::health::{judge, Read};
use super::parse::{executions_page, failure, workflows_page, Failure, Workflow};
use super::{global, now_ms};
use std::collections::HashMap;
use std::time::Duration;

/// Workflow pages followed at most.
pub const MAX_PAGES: usize = 10;
/// Runs read per workflow.
pub const RUNS: usize = 5;
pub const EVERY_MS: i64 = 60_000;
pub const WATCHING_MS: i64 = 15_000;

/// One GET, as a read: its body when n8n answered with its JSON.
fn get(api: &dyn Fetch, path: &str) -> Result<Reply, Read> {
    let reply = api.get(path);
    match judge(&reply) {
        Read::Ok => reply.map_err(|_| Read::Unreachable {
            retry_after_s: None,
        }),
        other => Err(other),
    }
}

/// An answer that's JSON but not the shape expected reads as unreachable:
/// whatever answered isn't the API.
fn shape<T>(r: Result<T, String>) -> Result<T, Read> {
    r.map_err(|_| Read::Unreachable {
        retry_after_s: None,
    })
}

/// Every workflow not archived, with its latest runs and, for each failed
/// one, the node it failed at and its error. `details` caches those by
/// execution id: a finished run doesn't change, so each is read once.
pub fn read_all(
    api: &dyn Fetch,
    details: &mut HashMap<String, Failure>,
) -> Result<Vec<Workflow>, Read> {
    let mut workflows = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let path = match &cursor {
            Some(c) => format!("/workflows?limit=100&cursor={}", enc(c)),
            None => "/workflows?limit=100".to_string(),
        };
        let (list, next) = shape(workflows_page(&get(api, &path)?.body))?;
        workflows.extend(list);
        match next {
            Some(n) => cursor = Some(n),
            None => break,
        }
    }
    for w in &mut workflows {
        let path = format!("/executions?workflowId={}&limit={RUNS}", enc(&w.id));
        let mut runs = shape(executions_page(&get(api, &path)?.body))?;
        runs.truncate(RUNS);
        for run in runs.iter_mut().filter(|r| r.failed()) {
            if !details.contains_key(&run.id) {
                let path = format!("/executions/{}?includeData=true", enc(&run.id));
                let reply = api.get(&path);
                let f = match (judge(&reply), &reply) {
                    (Read::Ok, Ok(r)) => failure(&r.body),
                    // Pruned since it was listed: the run shows without them.
                    (Read::Unreachable { .. }, Ok(r)) if (400..500).contains(&r.status) => {
                        Failure::default()
                    }
                    (Read::Ok, Err(_)) => Failure::default(),
                    (e, _) => return Err(e),
                };
                details.insert(run.id.clone(), f);
            }
            let f = &details[&run.id];
            run.failed_node = f.node.clone();
            run.error = f.error.clone();
        }
        w.executions = runs;
    }
    Ok(workflows)
}

/// Read each instance that's due, for as long as the app runs.
pub async fn run() {
    let g = global();
    loop {
        let now = now_ms();
        for entry in g.entries() {
            if g.due(&entry.id, now) {
                let _ = tauri::async_runtime::spawn_blocking(move || g.read_now(&entry)).await;
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(1)) => {}
            _ = g.wake.notified() => {}
        }
    }
}
