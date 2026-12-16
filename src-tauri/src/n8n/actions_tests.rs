// S147: retrying a run, running a workflow now and turning it on or off,
// against fixture answers, the ones recorded from n8n 3.6.4 among them.

use super::actions::{retry, run, set_on, Failed, RunAnswer, NO_WEBHOOK, TURN_ON};
use super::client::{Conn, Fetch, Post, Reply, ARGV};
use super::health::Health;
use super::parse::{executions_page, failure, workflows_page, Hook, Workflow};
use super::store::{self, Entry};
use super::N8n;
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;

fn fixture(name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src/n8n/fixtures")
        .join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn live(name: &str) -> String {
    fixture(&format!("live-3.6.4/{name}"))
}

fn reply(status: u16, body: &str) -> Result<Reply, String> {
    Ok(Reply {
        status,
        body: body.into(),
        retry_after: None,
    })
}

/// A call as sent: method, path, body, idempotency key.
type Sent = (String, String, Option<String>, Option<String>);

/// n8n taking actions: each path answered as the test sets it (404 when
/// unset), and every call kept.
#[derive(Default)]
struct Fake {
    answers: HashMap<String, Result<Reply, String>>,
    sent: RefCell<Vec<Sent>>,
}

impl Fake {
    fn answering(pairs: &[(&str, Result<Reply, String>)]) -> Fake {
        Fake {
            answers: pairs
                .iter()
                .map(|(p, r)| (p.to_string(), r.clone()))
                .collect(),
            ..Fake::default()
        }
    }

    fn answer(&self, key: &str) -> Result<Reply, String> {
        self.answers
            .get(key)
            .cloned()
            .unwrap_or_else(|| reply(404, r#"{"message":"not found"}"#))
    }

    fn paths(&self) -> Vec<String> {
        self.sent
            .borrow()
            .iter()
            .map(|(m, p, _, _)| format!("{m} {p}"))
            .collect()
    }
}

impl Post for Fake {
    fn post(&self, path: &str, body: Option<&str>, idem: Option<&str>) -> Result<Reply, String> {
        self.sent.borrow_mut().push((
            "POST".into(),
            path.into(),
            body.map(String::from),
            idem.map(String::from),
        ));
        self.answer(path)
    }
    fn webhook(&self, method: &str, path: &str) -> Result<Reply, String> {
        self.sent
            .borrow_mut()
            .push((method.into(), path.into(), None, None));
        self.answer(&format!("{method} {path}"))
    }
}

impl Fetch for Fake {
    fn get(&self, path: &str) -> Result<Reply, String> {
        self.answer(path)
    }
}

/// A workflow as `GET /workflows` gives it, read the way the page reads it.
fn workflow(v: serde_json::Value) -> Workflow {
    let body = serde_json::json!({ "data": [v], "nextCursor": null }).to_string();
    workflows_page(&body).unwrap().0.remove(0)
}

fn schedule_fetch_store() -> Workflow {
    workflow(serde_json::json!({
        "id": "wf9", "name": "Nightly", "activeVersionId": "v1",
        "nodes": [
            { "name": "Store", "type": "n8n-nodes-base.postgres" },
            { "name": "Schedule", "type": "n8n-nodes-base.scheduleTrigger" },
            { "name": "Note", "type": "n8n-nodes-base.stickyNote" },
            { "name": "Fetch", "type": "n8n-nodes-base.httpRequest" }
        ],
        "connections": {
            "Schedule": { "main": [[{ "node": "Fetch", "type": "main", "index": 0 }]] },
            "Fetch": { "main": [[{ "node": "Store", "type": "main", "index": 0 }]] }
        }
    }))
}

fn webhook_workflow(on: bool) -> Workflow {
    workflow(serde_json::json!({
        "id": "wf1", "name": "Ingest", "activeVersionId": if on { serde_json::json!("v1") } else { serde_json::Value::Null },
        "nodes": [
            { "name": "Webhook", "type": "n8n-nodes-base.webhook", "parameters": { "path": "ingest", "httpMethod": "POST" } },
            { "name": "Store", "type": "n8n-nodes-base.postgres" }
        ],
        "connections": { "Webhook": { "main": [[{ "node": "Store", "type": "main", "index": 0 }]] } }
    }))
}

// ---- On and off ----

#[test]
fn turning_a_workflow_on_publishes_it_and_an_older_n8n_is_activated() {
    let fake = Fake::answering(&[("/workflows/wf1/publish", reply(200, "{}"))]);
    assert_eq!(set_on(&fake, "wf1", true), Ok(()));
    assert_eq!(fake.paths(), ["POST /workflows/wf1/publish"]);

    // publish answering 404: the client calls /activate.
    let older = Fake::answering(&[("/workflows/wf3/activate", reply(200, "{}"))]);
    assert_eq!(set_on(&older, "wf3", true), Ok(()));
    assert_eq!(
        older.paths(),
        [
            "POST /workflows/wf3/publish",
            "POST /workflows/wf3/activate"
        ]
    );

    let off = Fake::answering(&[("/workflows/wf3/deactivate", reply(200, "{}"))]);
    assert_eq!(set_on(&off, "wf3", false), Ok(()));
    assert_eq!(
        off.paths(),
        [
            "POST /workflows/wf3/unpublish",
            "POST /workflows/wf3/deactivate"
        ]
    );
}

#[test]
fn a_workflow_with_no_trigger_isnt_turned_on_and_n8ns_reason_is_given() {
    let fake = Fake::answering(&[(
        "/workflows/wf2/publish",
        reply(400, &live("publish-no-trigger-400.json")),
    )]);
    assert_eq!(
        set_on(&fake, "wf2", true),
        Err(Failed::Said("Workflow cannot be activated because it has no trigger node. At least one trigger, webhook, or polling node is required.".into()))
    );
}

// ---- Run now ----

#[test]
fn run_now_goes_up_to_the_node_nothing_follows_inclusive() {
    let w = schedule_fetch_store();
    assert_eq!(w.end_node.as_deref(), Some("Store"));
    let fake = Fake::answering(&[("/workflows/wf9/run", reply(200, &live("run-started.json")))]);
    assert_eq!(
        run(&fake, &w, "click-1"),
        Ok(RunAnswer::Started {
            execution_id: Some("1".into()),
            via_webhook: false
        })
    );
    let sent = fake.sent.borrow();
    assert_eq!(sent.len(), 1);
    let (_, path, body, idem) = &sent[0];
    assert_eq!(path, "/workflows/wf9/run");
    assert_eq!(idem.as_deref(), Some("click-1"));
    let body: serde_json::Value = serde_json::from_str(body.as_deref().unwrap()).unwrap();
    assert_eq!(
        body,
        serde_json::json!({
            "runData": {},
            "destinationNode": { "nodeName": "Store", "mode": "inclusive" }
        })
    );
}

#[test]
fn with_several_end_nodes_the_last_in_node_order_is_run_to() {
    let w = workflow(serde_json::json!({
        "id": "w", "name": "Fan out",
        "nodes": [
            { "name": "Start", "type": "n8n-nodes-base.manualTrigger" },
            { "name": "A", "type": "n8n-nodes-base.set" },
            { "name": "B", "type": "n8n-nodes-base.set" },
            { "name": "Off", "type": "n8n-nodes-base.set", "disabled": true }
        ],
        "connections": { "Start": { "main": [[
            { "node": "A", "type": "main", "index": 0 },
            { "node": "B", "type": "main", "index": 0 }
        ]] } }
    }));
    assert_eq!(w.end_node.as_deref(), Some("B"));
    // A model hung off an agent goes on to it (ai_languageModel), so it isn't an end.
    let ai = workflow(serde_json::json!({
        "id": "w2", "name": "Summarise",
        "nodes": [
            { "name": "Schedule", "type": "n8n-nodes-base.scheduleTrigger" },
            { "name": "Agent", "type": "@n8n/n8n-nodes-langchain.agent" },
            { "name": "Ollama", "type": "@n8n/n8n-nodes-langchain.lmChatOllama" }
        ],
        "connections": {
            "Schedule": { "main": [[{ "node": "Agent", "type": "main", "index": 0 }]] },
            "Ollama": { "ai_languageModel": [[{ "node": "Agent", "type": "ai_languageModel", "index": 0 }]] }
        }
    }));
    assert_eq!(ai.end_node.as_deref(), Some("Agent"));
}

#[test]
fn a_run_needing_an_outside_event_goes_through_the_webhook_of_an_on_workflow() {
    let w = webhook_workflow(true);
    assert_eq!(
        w.hook,
        Some(Hook {
            path: "ingest".into(),
            method: "POST".into()
        })
    );
    let fake = Fake::answering(&[
        (
            "/workflows/wf1/run",
            reply(409, r#"{"message":"needs an outside event"}"#),
        ),
        (
            "POST /webhook/ingest",
            reply(200, r#"{"message":"Workflow was started"}"#),
        ),
    ]);
    assert_eq!(
        run(&fake, &w, "click-2"),
        Ok(RunAnswer::Started {
            execution_id: None,
            via_webhook: true
        })
    );
    assert_eq!(
        fake.paths(),
        ["POST /workflows/wf1/run", "POST /webhook/ingest"]
    );

    // An n8n with no /run (404, 405) does the same.
    for status in [404, 405] {
        let older = Fake::answering(&[
            ("/workflows/wf1/run", reply(status, "{}")),
            ("POST /webhook/ingest", reply(200, "{}")),
        ]);
        assert!(matches!(
            run(&older, &w, "k"),
            Ok(RunAnswer::Started {
                via_webhook: true,
                ..
            })
        ));
    }
}

#[test]
fn the_webhook_call_goes_to_its_production_url_without_the_key() {
    let conn = Conn::new("https://pc.example.ts.net:5678".into(), "k-secret".into());
    let call = conn.webhook_call("POST", "/webhook/ingest");
    assert_eq!(call.argv, ARGV);
    assert!(call
        .stdin
        .contains("url = \"https://pc.example.ts.net:5678/webhook/ingest\"\n"));
    assert!(call.stdin.contains("request = \"POST\"\n"));
    assert!(!call.stdin.contains("k-secret"), "{}", call.stdin);
    assert!(!call.stdin.contains("X-N8N-API-KEY"));
    // A GET webhook sends no body.
    let get = conn.webhook_call("GET", "/webhook/x");
    assert!(!get.stdin.contains("request") && !get.stdin.contains("data-binary"));
}

#[test]
fn a_post_to_the_api_carries_its_body_and_idempotency_key_in_stdin_only() {
    let conn = Conn::new("https://pc.example.ts.net".into(), "k-secret".into());
    let call = conn.post_call(
        "/executions/7/retry",
        Some(r#"{"loadWorkflow":true}"#),
        Some("click-3"),
    );
    assert!(call.argv.iter().all(|a| !a.contains("k-secret")));
    for line in [
        "url = \"https://pc.example.ts.net/api/v1/executions/7/retry\"\n",
        "request = \"POST\"\n",
        "header = \"Content-Type: application/json\"\n",
        "data-binary = \"{\\\"loadWorkflow\\\":true}\"\n",
        "header = \"Idempotency-Key: click-3\"\n",
        "header = \"X-N8N-API-KEY: k-secret\"\n",
    ] {
        assert!(call.stdin.contains(line), "{line} not in {}", call.stdin);
    }
}

#[test]
fn with_no_webhook_or_one_on_an_off_workflow_run_now_says_why_not() {
    let no_hook = schedule_fetch_store();
    let fake = Fake::answering(&[("/workflows/wf9/run", reply(409, "{}"))]);
    assert_eq!(
        run(&fake, &no_hook, "k"),
        Ok(RunAnswer::Blocked {
            reason: NO_WEBHOOK.into()
        })
    );
    assert_eq!(NO_WEBHOOK, "Add a Webhook trigger to run it from here");

    let off = webhook_workflow(false);
    let fake = Fake::answering(&[("/workflows/wf1/run", reply(409, "{}"))]);
    assert_eq!(
        run(&fake, &off, "k"),
        Ok(RunAnswer::Blocked {
            reason: TURN_ON.into()
        })
    );
    // The webhook isn't called for an off workflow.
    assert_eq!(fake.paths(), ["POST /workflows/wf1/run"]);
}

#[test]
fn a_run_n8n_refuses_gives_its_reason_and_a_webhooks_refusal_isnt_the_keys() {
    let w = schedule_fetch_store();
    let fake = Fake::answering(&[(
        "/workflows/wf9/run",
        reply(400, &live("run-empty-body-400.json")),
    )]);
    assert_eq!(
        run(&fake, &w, "k"),
        Err(Failed::Said(
            "request/body/runData Must be an object".into()
        ))
    );
    let hook = webhook_workflow(true);
    let fake = Fake::answering(&[
        ("/workflows/wf1/run", reply(409, "{}")),
        (
            "POST /webhook/ingest",
            reply(401, r#"{"message":"Authorization is required!"}"#),
        ),
    ]);
    assert_eq!(
        run(&fake, &hook, "k"),
        Err(Failed::Said(
            "Its webhook answered 401: Authorization is required!".into()
        ))
    );
}

// ---- Retry ----

#[test]
fn a_retry_loads_the_workflow_as_it_is_now_and_gives_the_new_runs_id() {
    let fake = Fake::answering(&[(
        "/executions/1/retry",
        reply(200, &live("retry-started.json")),
    )]);
    assert_eq!(retry(&fake, "1", "click-4"), Ok(Some("2".into())));
    let sent = fake.sent.borrow();
    assert_eq!(sent[0].1, "/executions/1/retry");
    assert_eq!(sent[0].2.as_deref(), Some(r#"{"loadWorkflow":true}"#));
    assert_eq!(sent[0].3.as_deref(), Some("click-4"));
}

#[test]
fn an_actions_403_is_that_actions_alone() {
    let forbidden = || reply(403, r#"{"message":"Forbidden"}"#);
    let fake = Fake::answering(&[
        ("/executions/1/retry", forbidden()),
        ("/workflows/wf9/run", forbidden()),
        ("/workflows/wf3/publish", forbidden()),
        ("/workflows/wf3/unpublish", forbidden()),
    ]);
    assert_eq!(
        retry(&fake, "1", "k"),
        Err(Failed::Said("This key can't retry runs.".into()))
    );
    assert_eq!(
        run(&fake, &schedule_fetch_store(), "k"),
        Err(Failed::Said("This key can't run workflows.".into()))
    );
    assert_eq!(
        set_on(&fake, "wf3", true),
        Err(Failed::Said("This key can't turn workflows on.".into()))
    );
    assert_eq!(
        set_on(&fake, "wf3", false),
        Err(Failed::Said("This key can't turn workflows off.".into()))
    );
}

// ---- What an action leaves the instance at ----

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-n8n-act-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[test]
fn an_actions_403_leaves_the_instance_ok_and_a_401_marks_its_key_refused() {
    let dir = temp("health");
    let g = N8n::new(dir.clone());
    let e = Entry {
        id: "pc.example.ts.net".into(),
        base_url: "https://pc.example.ts.net".into(),
        added_at: 1,
        health: Health::Ok,
        checked_at: None,
    };
    store::change(&dir, |l| l.push(e.clone())).unwrap();
    let workflows = Fake::answering(&[(
        "/workflows?limit=100",
        reply(200, r#"{"data":[],"nextCursor":null}"#),
    )]);
    g.read_with(&e, &workflows, HashMap::new(), 1_000).unwrap();

    let fake = Fake::answering(&[("/executions/1/retry", reply(403, "{}"))]);
    let got = g.acted(&e, retry(&fake, "1", "k"));
    assert_eq!(got, Err("This key can't retry runs.".to_string()));
    assert_eq!(g.snapshot(&e.id).unwrap().health, Health::Ok);
    assert_eq!(store::entries(&dir)[0].health, Health::Ok);

    let fake = Fake::answering(&[("/executions/1/retry", reply(401, "{}"))]);
    let got = g.acted(&e, retry(&fake, "1", "k"));
    assert_eq!(
        got,
        Err("n8n refused the key. Replace it in Settings › n8n.".to_string())
    );
    assert_eq!(g.snapshot(&e.id).unwrap().health, Health::BadKey);
    assert!(
        !g.due(&e.id, i64::MAX),
        "reading stops until the key is replaced"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

// ---- The live 3.6.4 answers ----

#[test]
fn the_live_failed_run_reads_as_parse_items_with_its_error() {
    let f = failure(&live("execution-error-include-data.json"));
    assert_eq!(f.node.as_deref(), Some("Parse items"));
    assert_eq!(
        f.error.as_deref(),
        Some("Cannot read properties of undefined (reading 'title') [line 1]")
    );
    let runs = executions_page(&live("executions-list-error.json")).unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(
        (runs[0].id.as_str(), runs[0].status.as_str()),
        ("1", "error")
    );
    assert_eq!(runs[0].duration_ms, Some(1480));
}

#[test]
fn the_live_retry_answer_names_the_run_it_retried() {
    let body = format!(
        r#"{{"data":[{}],"nextCursor":null}}"#,
        live("retry-started.json")
    );
    let runs = executions_page(&body).unwrap();
    assert_eq!(runs[0].id, "2");
    assert_eq!(runs[0].retry_of.as_deref(), Some("1"));
}
