use super::*;
use crate::serve::answer::Kind;
use crate::serve::webpush::tests::{browser_keys, decrypt};
use nebula_core::{AgentId, ProjectId, WorktreeId};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-push-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn agent(id: &str, name: &str, status: &str, archived: bool, worktree: &str) -> Agent {
    serde_json::from_value(json!({
        "id": id, "worktree_id": worktree, "name": name, "status": status, "archived": archived, "session_id": null, "sort_order": 0, "alive": true,
    }))
    .unwrap()
}

/// demo-api's main checkout and its `fix-login` branch, with three threads.
fn snapshot() -> ServerEvent {
    let project = Project {
        id: ProjectId("p1".into()),
        name: "demo-api".into(),
        repo_path: "/src/demo-api".into(),
        sort_order: 0,
    };
    let wt = |id: &str, branch: &str, is_main| Worktree {
        id: WorktreeId(id.into()),
        project_id: ProjectId("p1".into()),
        path: format!("/src/{branch}").into(),
        branch: branch.into(),
        is_main,
        sort_order: 0,
    };
    ServerEvent::Snapshot {
        projects: vec![project],
        worktrees: vec![wt("w1", "main", true), wt("w2", "fix-login", false)],
        agents: vec![
            agent("a1", "agent-1", "running", false, "w1"),
            agent("a2", "agent-2", "running", false, "w2"),
            agent("a3", "agent-3", "running", true, "w1"),
        ],
        terminals: vec![],
        links: vec![],
        pr_seen: vec![],
        ui_state: None,
    }
}

fn status(id: &str, status: AgentStatus) -> ServerEvent {
    ServerEvent::StatusChanged {
        agent: AgentId(id.into()),
        status,
        changed_at: 1,
        unseen: false,
    }
}

fn threads() -> Threads {
    let mut t = Threads::default();
    assert_eq!(t.apply(snapshot()), None);
    t
}

/// The push a change makes, with no turn to read: the answer-first title,
/// and the body the status gives without one.
fn push_of(t: &mut Threads, id: &str, s: AgentStatus) -> Option<Note> {
    let c = t.apply(status(id, s))?;
    let body = super::super::answer::body(c.kind, None);
    Some(super::super::pusher::note_of(&c, body))
}

#[test]
fn a_thread_waiting_on_you_is_pushed_answer_first_with_its_project() {
    let mut t = threads();
    assert_eq!(
        push_of(&mut t, "a1", AgentStatus::NeedsFeedback),
        Some(Note {
            title: "demo-api · agent-1".into(),
            body: "Waiting on you".into(),
            thread: Some("a1".into()),
            waiting: 1,
            project: Some("p1".into()),
            needs_you: true,
            open: None,
        })
    );
    let note = push_of(&mut t, "a2", AgentStatus::Terminated).unwrap();
    assert_eq!(note.title, "demo-api · agent-2");
    assert_eq!(note.body, "Stopped with an error");
}

#[test]
fn only_the_mac_apps_changes_buzz() {
    let mut t = threads();
    assert_eq!(
        t.apply(status("a1", AgentStatus::Finished)).unwrap().kind,
        Kind::Finished
    );
    // Finished from waiting (answered elsewhere), not from running: no banner.
    t.apply(status("a2", AgentStatus::NeedsFeedback));
    assert_eq!(t.apply(status("a2", AgentStatus::Finished)), None);
    assert_eq!(t.apply(status("a1", AgentStatus::Running)), None);
    // The same status again is no change.
    assert!(t.apply(status("a1", AgentStatus::NeedsFeedback)).is_some());
    assert_eq!(t.apply(status("a1", AgentStatus::NeedsFeedback)), None);
    // A thread the snapshot didn't have.
    assert_eq!(t.apply(status("zz", AgentStatus::NeedsFeedback)), None);
}

#[test]
fn an_archived_thread_sends_nothing() {
    let mut t = threads();
    assert_eq!(t.apply(status("a3", AgentStatus::NeedsFeedback)), None);
    // Archived after the snapshot, by an upsert.
    t.apply(ServerEvent::EntityUpserted {
        entity: Entity::Agent(agent("a2", "agent-2", "running", true, "w2")),
    });
    assert_eq!(t.apply(status("a2", AgentStatus::NeedsFeedback)), None);
}

/// A push service on 127.0.0.1 that answers every request with `code`, and
/// hands each one's headers and body over.
fn fake_push_service(code: u16) -> (String, std::sync::mpsc::Receiver<(String, Vec<u8>)>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/push/abc123", listener.local_addr().unwrap());
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut head = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                head.push_str(&line);
            }
            let len = head
                .lines()
                .find_map(|l| {
                    l.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            let mut body = vec![0; len];
            reader.read_exact(&mut body).unwrap();
            let _ = write!(
                stream,
                "HTTP/1.1 {code} X\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            );
            let _ = tx.send((head, body));
        }
    });
    (url, rx)
}

/// A store in a temp folder with one subscription at `endpoint`, the way a
/// browser made it.
fn store_with(
    name: &str,
    endpoint: &str,
) -> (Arc<Store>, agreement::EphemeralPrivateKey, Vec<u8>, Vec<u8>) {
    let (private, p256dh, auth, auth_bytes) = browser_keys();
    let store = Store::open(&temp_dir(name)).unwrap();
    // Not through `add`, which takes only https.
    let sub = Subscription {
        endpoint: endpoint.into(),
        keys: Keys {
            p256dh: p256dh.clone(),
            auth,
        },
    };
    store
        .change(|s| {
            s.push(sub);
            true
        })
        .unwrap();
    (
        Arc::new(store),
        private,
        B64URL.decode(p256dh).unwrap(),
        auth_bytes,
    )
}

use ring::agreement;

#[tokio::test]
async fn a_thread_going_to_waiting_sends_one_push_its_phone_can_read() {
    let (url, rx) = fake_push_service(201);
    let (store, private, public, auth) = store_with("sent", &url);
    let mut t = threads();
    let note = push_of(&mut t, "a1", AgentStatus::NeedsFeedback).unwrap();
    send_all(store.clone(), note).await;
    let (head, body) = rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    assert!(head.starts_with("POST /push/abc123 "), "{head}");
    let lower = head.to_ascii_lowercase();
    assert!(lower.contains("content-encoding: aes128gcm"));
    assert!(lower.contains("authorization: vapid t="));
    assert!(lower.contains(&format!(", k={}", store.public_key().to_ascii_lowercase())));
    assert!(lower.contains("topic: a1"));
    let said: Value = serde_json::from_slice(&decrypt(private, &public, &auth, &body)).unwrap();
    assert_eq!(
        said,
        json!({ "title": "demo-api · agent-1", "body": "Waiting on you", "thread": "a1", "waiting": 1 })
    );
    // Just the one.
    assert!(rx
        .recv_timeout(std::time::Duration::from_millis(300))
        .is_err());
    assert_eq!(store.list().len(), 1);
}

#[tokio::test]
async fn a_subscription_the_push_service_says_is_gone_is_dropped() {
    let (url, rx) = fake_push_service(410);
    let (store, ..) = store_with("gone", &url);
    let note = Note {
        title: "t".into(),
        body: "b".into(),
        thread: None,
        waiting: 0,
        project: None,
        needs_you: false,
        open: None,
    };
    send_all(store.clone(), note).await;
    rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    assert!(store.list().is_empty());
    // And from the file, so a restart doesn't bring it back.
    assert!(Store::open(&store.dir).unwrap().list().is_empty());
}

#[test]
fn the_key_is_made_once_and_kept_private() {
    let dir = temp_dir("key");
    let first = Store::open(&dir).unwrap().public_key();
    assert_eq!(Store::open(&dir).unwrap().public_key(), first);
    use std::os::unix::fs::PermissionsExt;
    let mode = std::fs::metadata(dir.join(KEY_FILE))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn only_an_https_subscription_with_real_keys_is_kept() {
    let store = Store::open(&temp_dir("add")).unwrap();
    let (_, p256dh, auth, _) = browser_keys();
    let sub = |endpoint: &str| Subscription {
        endpoint: endpoint.into(),
        keys: Keys {
            p256dh: p256dh.clone(),
            auth: auth.clone(),
        },
    };
    assert!(store.add(sub("http://evil.example/x")).is_err());
    assert!(store.add(sub("file:///etc/passwd")).is_err());
    let bad_keys = Subscription {
        keys: Keys {
            p256dh: "AAAA".into(),
            auth: auth.clone(),
        },
        ..sub("https://web.push.apple.com/x")
    };
    assert!(store.add(bad_keys).is_err());
    store.add(sub("https://web.push.apple.com/x")).unwrap();
    store.add(sub("https://web.push.apple.com/x")).unwrap();
    assert_eq!(store.list().len(), 1);
    assert!(store.remove("https://web.push.apple.com/x").unwrap());
    assert!(store.list().is_empty());
}

/// `POST /push/subscribe` as the server routes it, with `headers`.
async fn subscribe(app: &super::super::App, headers: &[(&str, &str)]) -> StatusCode {
    let (_, p256dh, auth, _) = browser_keys();
    let body = json!({ "endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": { "p256dh": p256dh, "auth": auth } });
    let mut req = Request::builder().method("POST").uri("/push/subscribe");
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let req = req.body(Body::from(body.to_string())).unwrap();
    super::super::handle(axum::extract::State(app.clone()), req)
        .await
        .status()
}

#[tokio::test]
async fn subscribing_takes_the_owner_on_this_servers_own_page() {
    let store = Arc::new(Store::open(&temp_dir("route")).unwrap());
    let app = super::super::App {
        web: Arc::new(Some(temp_dir("route-web"))),
        owner: Arc::new("me@example.com".into()),
        push: Some(store.clone()),
        devices: Arc::new(super::super::devices::Devices::open(&temp_dir(
            "route-devices",
        ))),
        apns: None,
        icon: Arc::new(super::super::icon::Icon::open(&temp_dir("route-icon"))),
        updates: None,
        metrics: Arc::new(std::env::temp_dir().join("obs-push-metrics")),
        n8n: crate::n8n::global(),
    };
    let login = ("tailscale-user-login", "me@example.com");
    let host = ("host", "pc.example.ts.net:7443");
    let page = ("origin", "https://pc.example.ts.net:7443");
    assert_eq!(subscribe(&app, &[host, page]).await, StatusCode::FORBIDDEN);
    assert_eq!(
        subscribe(
            &app,
            &[("tailscale-user-login", "friend@example.com"), host, page]
        )
        .await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        subscribe(&app, &[login, host, ("origin", "https://evil.example")]).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(subscribe(&app, &[login, host]).await, StatusCode::FORBIDDEN);
    assert!(store.list().is_empty());
    assert_eq!(subscribe(&app, &[login, host, page]).await, StatusCode::OK);
    assert_eq!(store.list().len(), 1);
}

/// Lets the daemon below go on: agent-1 is answered.
static AGAIN: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// A stand-in for the icon's rule: ten, and the threads on a prompt.
const TEN_AND: &str = r#"
import { createInterface } from 'node:readline';
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const world = JSON.parse((await lines.next()).value);
console.log('{"read":[],"last":12}');
await lines.next();
console.log(JSON.stringify({ n: 10 + world.agents.filter((a) => a.status === 'needs_feedback').length, until: null, given: world.agents.some((a) => a.id === 'a2' && a.status === 'finished') ? ['a4'] : [] }));
process.stdin.destroy();
"#;

/// A nebula daemon on a socket in `dir` that greets one client, sends the
/// snapshot, then agent-1 going to waiting, then agent-3 (archived) too.
async fn fake_daemon(dir: &Path) {
    use nebula_core::codec::{read_frame, write_frame};
    use nebula_core::{ClientRequest, PROTOCOL_VERSION};
    let listener = tokio::net::UnixListener::bind(dir.join("daemon.sock")).unwrap();
    tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let hello: Option<ClientRequest> = read_frame(&mut stream).await.unwrap();
        assert!(matches!(hello, Some(ClientRequest::Hello { .. })));
        let ok = ServerEvent::HelloOk {
            protocol_version: PROTOCOL_VERSION,
            daemon_pid: 1,
        };
        write_frame(&mut stream, &ok).await.unwrap();
        let sub: Option<ClientRequest> = read_frame(&mut stream).await.unwrap();
        assert!(matches!(sub, Some(ClientRequest::Subscribe)));
        for event in [
            snapshot(),
            // Another agent's: it stops, and only later turns out to be yours.
            ServerEvent::EntityUpserted {
                entity: Entity::Agent(agent("a4", "agent-4", "running", false, "w2")),
            },
            status("a3", AgentStatus::NeedsFeedback),
            status("a1", AgentStatus::NeedsFeedback),
            status("a2", AgentStatus::Finished),
            // Now: one long past isn't sent once it's free.
            ServerEvent::StatusChanged {
                agent: AgentId("a4".into()),
                status: AgentStatus::Terminated,
                changed_at: chrono::Utc::now().timestamp_millis(),
                unseen: false,
            },
        ] {
            write_frame(&mut stream, &event).await.unwrap();
        }
        AGAIN.notified().await;
        let going = status("a1", AgentStatus::Running);
        write_frame(&mut stream, &going).await.unwrap();
        AGAIN.notified().await;
        let going = status("a2", AgentStatus::Running);
        write_frame(&mut stream, &going).await.unwrap();
        // Stay connected, as the daemon does.
        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
    });
}

#[tokio::test]
async fn the_server_watches_the_daemon_and_pushes_with_no_page_open() {
    let dir = temp_dir("daemon");
    // Only this test connects to a daemon, so moving the socket is safe here.
    std::env::set_var("NEBULA_RUNTIME_DIR", &dir);
    fake_daemon(&dir).await;
    let (url, rx) = fake_push_service(201);
    let (store, private, public, auth) = store_with("watch", &url);
    // A paired phone with an APNs token, too.
    let (apns_url, apns_rx) = crate::serve::apns::tests::fake_apns(200, "");
    let (pem, _) = crate::serve::apns::tests::test_key();
    let apns = super::super::apns::Apns::new(&pem, "K", "T", "dev.example.app", &apns_url).unwrap();
    let devices = Arc::new(super::super::devices::Devices::open(&dir.join("devices")));
    let (phone, _) = devices
        .pair(&devices.offer(1).unwrap(), "Phone", 1)
        .unwrap();
    devices
        .set_apns(&phone.id, Some("cd".repeat(32)), None)
        .unwrap();
    let targets = Targets {
        web: Some(store),
        apns: Some(Phones {
            apns: Arc::new(apns),
            devices,
            icon: Arc::new(super::super::icon::Icon::open(&dir)),
        }),
        here: "pc".into(),
    };
    // At ten on a Monday morning, outside the quiet hours, on the
    // assistant's home; the clock moves when the test says.
    static HOUR: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(10);
    let ctx = super::super::pusher::Ctx {
        prefs: || json!({ "assistantOn": true }),
        clock: || {
            let h = HOUR.load(std::sync::atomic::Ordering::SeqCst);
            chrono::NaiveDate::from_ymd_opt(2026, 12, 14)
                .unwrap()
                .and_hms_opt(h, 0, 0)
                .unwrap()
        },
        lease: None,
        tick: std::time::Duration::from_millis(50),
        n8n: None,
        alerts: None,
        icon: Some(super::super::icon::count::Counter::with(
            &dir,
            &crate::serve::shared().transcript,
            TEN_AND,
            std::env::var("PATH").ok(),
        )),
        settle: std::time::Duration::from_millis(20),
        origins: |_| Default::default(),
    };
    let watcher = tokio::spawn(super::super::pusher::run(targets, ctx));
    type Got = Arc<Mutex<std::sync::mpsc::Receiver<(String, Vec<u8>)>>>;
    let (rx, apns_rx) = (Arc::new(Mutex::new(rx)), Arc::new(Mutex::new(apns_rx)));
    let wait = |rx: &Got| {
        let rx = rx.clone();
        tokio::task::spawn_blocking(move || {
            rx.lock()
                .unwrap()
                .recv_timeout(std::time::Duration::from_secs(10))
        })
    };
    // The next one with words, or (`quiet`) the next with only the number `n`.
    let wait_apple = |quiet: Option<u64>| {
        let wait = &wait;
        let rx = &apns_rx;
        async move {
            loop {
                let (head, body) = wait(rx).await.unwrap().unwrap();
                let said: Value = serde_json::from_slice(&body).unwrap();
                let words = said["aps"].get("alert").is_some();
                if words && quiet.is_none() || !words && said["aps"]["badge"].as_u64() == quiet {
                    return (head, said);
                }
            }
        }
    };
    let (_, body) = wait(&rx).await.unwrap().unwrap();
    let (head, apple) = wait_apple(None).await;
    // agent-2 finished at ten: held for the noon check-in, which opens Tasks.
    HOUR.store(12, std::sync::atomic::Ordering::SeqCst);
    let (_, web_check_in) = wait(&rx).await.unwrap().unwrap();
    let (_, check_in) = wait_apple(None).await;
    // agent-1 is answered: the icon drops, and nothing buzzes.
    AGAIN.notify_one();
    let (_, dropped) = wait_apple(Some(10)).await;
    // Nor was there a word of agent-4 until the rule gave it back.
    AGAIN.notify_one();
    let (_, stopped) = wait_apple(None).await;
    watcher.abort();
    assert_eq!(stopped["aps"]["alert"]["title"], "demo-api · agent-4");
    assert_eq!(dropped, json!({ "aps": { "badge": 10 }, "machine": "pc" }));
    assert!(!web_check_in.is_empty());
    let said: Value = serde_json::from_slice(&decrypt(private, &public, &auth, &body)).unwrap();
    // The archived thread's change came first and sent nothing.
    assert_eq!(said["title"], "demo-api · agent-1");
    assert!(head.starts_with(&format!("POST /3/device/{} ", "cd".repeat(32))));
    assert_eq!(apple["aps"]["badge"], 11);
    // The web app's badge is the prompts, as its page counts.
    assert_eq!(said["waiting"], 1);
    assert_eq!(apple["aps"]["alert"]["title"], "demo-api · agent-1");
    assert_eq!(apple["aps"]["category"], "THREAD_NEEDS_YOU");
    assert_eq!(apple["aps"]["thread-id"], "p1");
    assert_eq!(apple["thread"], "a1");
    assert_eq!(
        check_in["aps"]["alert"],
        json!({ "title": "1 finished: demo-api", "body": "agent-2" })
    );
    assert_eq!(check_in["open"], "tasks");
    assert_eq!(check_in.get("thread"), None);
}

#[test]
fn a_removed_projects_threads_go_from_the_icon_with_it() {
    let mut t = threads();
    let ids = |t: &Threads| {
        let agents = t.world()["agents"].clone();
        let all = agents.as_array().unwrap().iter();
        all.map(|a| a["id"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    // Not the archived one.
    assert_eq!(ids(&t), ["a1", "a2"]);
    t.apply(status("a1", AgentStatus::NeedsFeedback));
    // A prompt is put away by when it came up.
    assert_eq!(t.world()["agents"][0]["status_changed_at"], 1);
    t.apply(ServerEvent::EntityRemoved {
        id: EntityId::Worktree(WorktreeId("w2".into())),
    });
    assert_eq!(ids(&t), ["a1"]);
    t.apply(ServerEvent::EntityRemoved {
        id: EntityId::Project(ProjectId("p1".into())),
    });
    assert!(ids(&t).is_empty());
}

#[test]
fn what_a_lead_says_in_its_chat_isnt_work_that_finished() {
    use crate::serve::pusher::{decide, note_of};
    use crate::serve::schedule::{PushPrefs, Role, Schedule};
    let mut t = threads();
    t.agents.get_mut("a1").unwrap().name = "Lead  demo-api".into();
    let p = PushPrefs::read(&json!({}));
    let at = chrono::NaiveDate::from_ymd_opt(2026, 12, 14).unwrap();
    let at = at.and_hms_opt(10, 0, 0).unwrap();
    let mut s = Schedule::default();
    for id in ["a1", "a2"] {
        let c = t.apply(status(id, AgentStatus::Finished)).unwrap();
        let note = note_of(&c, "Done.".into());
        assert_eq!(decide(&mut s, &c, note, &p, at, Role::Home), None);
    }
    let kept: Vec<_> = s.gathered.iter().map(|i| i.thread.as_str()).collect();
    assert_eq!(kept, ["agent-2"]);
}
