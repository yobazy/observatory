//! `observatory serve` (S40): the app without a window, for the always-on
//! machine. It connects to that machine's nebula daemon as the app does and
//! offers the app's commands and events over one WebSocket, plus the web
//! build (`npm run build:web`) as files, so a browser or a phone runs the same
//! React app against it. docs/SERVE.md says how to run it.
//!
//! On the socket, JSON text: `{id, cmd, args}` from the page, answered by
//! `{id, ok}` or `{id, err}`; events go out as `{event, payload}`. Each
//! socket gets its own daemon connection, as each app window has.
//!
//! It listens on 127.0.0.1 only, and answers only requests that `tailscale
//! serve` vouches came from the machine's owner (auth.rs). A native phone app
//! pairs once (devices.rs, pairing.rs, `observatory pair`) for a token that
//! stands in for a page's same origin, and can get Apple notifications
//! (apns.rs) and updates to its code (updates.rs).

mod apns;
mod auth;
mod before;
pub(crate) mod clone;
mod commands;
mod devices;
mod files;
mod folders;
mod leads;
pub mod machines;
mod metrics;
mod pair_cli;
mod pairing;
mod push;
mod transcribe;
mod updates;
mod uploads;
mod webpush;

pub use pair_cli::{run as run_pair_cli, FLAG as PAIR_FLAG};

use crate::daemon::{DaemonState, Sink};
use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{FromRequestParts, Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use tokio::sync::mpsc;

/// `observatory serve …` runs this instead of the app.
pub const FLAG: &str = "serve";
const DEFAULT_PORT: u16 = 7420;

const USAGE: &str = "Usage: observatory serve [--port N] [--web DIR] [--owner LOGIN]
                          [--name NAME] [--peer NAME=URL]...
                          [--whisper URL] [--whisper-model MODEL]
                          [--apns-key P8 --apns-key-id ID --apns-team-id ID
                           [--apns-topic BUNDLE] [--apns-sandbox]]
                          [--updates DIR]

  --port   the port on 127.0.0.1 (OBSERVATORY_SERVE_PORT; default 7420)
  --web    the web build, dist-web/ (OBSERVATORY_WEB_DIR; default: the
           repo's dist-web beside this binary's target/ folder, or ./dist-web)
  --owner  the tailnet login allowed in (OBSERVATORY_OWNER; default: this
           machine's owner, from `tailscale status --json`)
  --name   what the machine switch calls this machine (OBSERVATORY_NAME;
           default: the short host name)
  --peer   another machine's Observatory page, to switch to, such as
           mac=https://mac.example.ts.net:7443 (repeatable;
           OBSERVATORY_PEERS, comma-separated)
  --whisper  an OpenAI-compatible Whisper server, such as
           https://pc.example.ts.net:9000, for dictating replies
           (OBSERVATORY_WHISPER_URL; default: none, and no mic)
  --whisper-model  the model it uses (OBSERVATORY_WHISPER_MODEL; default
           deepdml/faster-whisper-large-v3-turbo-ct2)
  --apns-key  the .p8 key for Apple notifications to the paired app
           (OBSERVATORY_APNS_KEY; default: none, and no Apple notifications)
  --apns-key-id, --apns-team-id  its key id and team id
           (OBSERVATORY_APNS_KEY_ID, OBSERVATORY_APNS_TEAM_ID)
  --apns-topic  the app's bundle id (OBSERVATORY_APNS_TOPIC; default
           dev.bazil.observatory.mobile)
  --apns-sandbox  send to APNs' sandbox, for a development build of the app
           (OBSERVATORY_APNS_SANDBOX=1)
  --updates  the iPhone app's updates, as mobile/scripts/publish-update.sh
           writes them (OBSERVATORY_UPDATES_DIR; default: none)

Pair a phone with `observatory pair`. Reach it through `tailscale serve`; see docs/SERVE.md.";

struct Options {
    port: u16,
    web: PathBuf,
    owner: String,
    apns: Option<apns::Apns>,
    updates: Option<PathBuf>,
}

/// The state the app keeps between calls (state_commands.rs), shared by
/// every web client.
#[derive(Default)]
struct Shared {
    transcript: crate::transcript::TranscriptState,
    subagents: crate::transcript::SubagentState,
    turns: crate::turns::TurnsState,
    edits: crate::thread_edits::EditsState,
    usage: crate::usage::UsageState,
    limits: crate::limits::LimitsState,
    files: crate::files::FilesState,
    preview: crate::preview::PreviewScope,
    activity: crate::activity::ActivityState,
}

fn shared() -> &'static Shared {
    static SHARED: OnceLock<Shared> = OnceLock::new();
    SHARED.get_or_init(Shared::default)
}

/// One web client: its daemon connection, and where its events go.
pub struct Session {
    daemon: DaemonState,
    sink: Arc<dyn Sink>,
}

/// Events for one socket, queued for its writer.
struct SocketSink(mpsc::UnboundedSender<String>);

impl Sink for SocketSink {
    fn emit(&self, event: &str, payload: Value) {
        let _ = self
            .0
            .send(json!({ "event": event, "payload": payload }).to_string());
    }
}

/// The value after `--name`, else the environment's, else none.
fn flag(args: &[String], name: &str, env: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1).cloned())
        .or_else(|| std::env::var(env).ok().filter(|v| !v.trim().is_empty()))
}

/// Where the web build is when none is given: dist-web/ at the root of the
/// repo whose `src-tauri/target/<profile>/` holds this binary, else in the
/// current folder.
fn default_web() -> PathBuf {
    let beside = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.ancestors().nth(4).map(|repo| repo.join("dist-web")));
    match beside {
        Some(dir) if dir.join("index.html").is_file() => dir,
        _ => PathBuf::from("dist-web"),
    }
}

fn options(args: &[String]) -> Result<Options, String> {
    if args.iter().any(|a| a == "-h" || a == "--help") {
        return Err(String::new());
    }
    let port = match flag(args, "--port", "OBSERVATORY_SERVE_PORT") {
        Some(p) => p.parse().map_err(|_| format!("Not a port: {p}"))?,
        None => DEFAULT_PORT,
    };
    let web = flag(args, "--web", "OBSERVATORY_WEB_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(default_web);
    if !web.join("index.html").is_file() {
        return Err(format!(
            "No web build in {} (run `npm run build:web`, or pass --web).",
            web.display()
        ));
    }
    let owner = match flag(args, "--owner", "OBSERVATORY_OWNER") {
        Some(o) => o.trim().to_string(),
        None => auth::owner_from_tailscale()
            .map_err(|e| format!("{e}. Pass --owner with your tailnet login."))?,
    };
    machines::set(machines::Machines {
        here: flag(args, "--name", "OBSERVATORY_NAME").unwrap_or_else(machines::here_default),
        peers: machines::peers(args)?,
    });
    transcribe::set(transcribe::parse(
        flag(args, "--whisper", "OBSERVATORY_WHISPER_URL"),
        flag(args, "--whisper-model", "OBSERVATORY_WHISPER_MODEL"),
    )?);
    let apns = apns::parse(apns::Config {
        key: flag(args, "--apns-key", "OBSERVATORY_APNS_KEY"),
        key_id: flag(args, "--apns-key-id", "OBSERVATORY_APNS_KEY_ID"),
        team_id: flag(args, "--apns-team-id", "OBSERVATORY_APNS_TEAM_ID"),
        topic: flag(args, "--apns-topic", "OBSERVATORY_APNS_TOPIC"),
        sandbox: if args.iter().any(|a| a == "--apns-sandbox") {
            Some("1".into())
        } else {
            std::env::var("OBSERVATORY_APNS_SANDBOX").ok()
        },
    })?;
    Ok(Options {
        port,
        web,
        owner,
        apns,
        updates: flag(args, "--updates", "OBSERVATORY_UPDATES_DIR").map(PathBuf::from),
    })
}

pub fn run_cli(args: &[String]) -> i32 {
    let opts = match options(args) {
        Ok(o) => o,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("{e}\n");
            }
            eprintln!("{USAGE}");
            return 2;
        }
    };
    match tauri::async_runtime::block_on(serve(opts)) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("observatory serve: {e}");
            1
        }
    }
}

#[derive(Clone)]
struct App {
    web: Arc<PathBuf>,
    owner: Arc<String>,
    /// Notifications (push.rs); none when its files couldn't be made.
    push: Option<Arc<push::Store>>,
    /// Paired phones (devices.rs).
    devices: Arc<devices::Devices>,
    /// Apple notifications (apns.rs); none unless `--apns-key` is given.
    apns: Option<Arc<apns::Apns>>,
    /// The phone app's updates (updates.rs); none unless `--updates` is given.
    updates: Option<Arc<PathBuf>>,
    /// Where workflow metrics are kept (metrics/, serve/metrics.rs).
    metrics: Arc<PathBuf>,
}

async fn serve(opts: Options) -> Result<(), String> {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], opts.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Couldn't listen on {addr}: {e}"))?;
    println!(
        "Observatory on http://{addr} for {} (web build {}, nebula socket {})",
        opts.owner,
        opts.web.display(),
        nebula_core::paths::socket_path().display()
    );
    let push = match push::Store::open_default() {
        Ok(store) => Some(Arc::new(store)),
        Err(e) => {
            eprintln!("observatory serve: no web notifications: {e}");
            None
        }
    };
    let devices = Arc::new(devices::Devices::open_default()?);
    tokio::spawn(pairing::watch_revocations(devices.clone()));
    let apns = opts.apns.map(Arc::new);
    if let Some(a) = &apns {
        println!("Apple notifications on, for {}", a.topic);
    }
    if let Some(dir) = &opts.updates {
        println!("App updates from {}", dir.display());
    }
    if push.is_some() || apns.is_some() {
        tokio::spawn(push::watch(push::Targets {
            web: push.clone(),
            apns: apns.clone().map(|a| (a, devices.clone())),
            here: machines::get().here,
        }));
    }
    let app = App {
        web: Arc::new(opts.web),
        owner: Arc::new(opts.owner),
        push,
        devices,
        apns,
        updates: opts.updates.map(Arc::new),
        metrics: Arc::new(crate::metrics::default_dir()?),
    };
    let router = Router::new().fallback(handle).with_state(app);
    axum::serve(listener, router)
        .await
        .map_err(|e| e.to_string())
}

fn refuse(status: StatusCode, message: String) -> Response {
    (status, message).into_response()
}

async fn handle(State(app): State<App>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    let websocket = path == "/ws";
    // An upload writes to disk, and dictation sends a recording on to
    // Whisper, so like the socket they must come from this server's own page
    // (or a paired app).
    let upload = path == "/upload";
    // So does subscribing a device to notifications, or buzzing it.
    let push = path.starts_with("/push/");
    let dictation = path == "/transcribe";
    // And making a pairing code or revoking a device, which change who gets in.
    let pair_admin = path == "/pair/offer"
        || (path.starts_with("/pair/devices/") && req.method() == axum::http::Method::DELETE);
    // The phone trading its code has no token yet, and no page: only a page
    // that says where it's from must be this server's.
    let pair_page = path == "/pair" && req.headers().contains_key(header::ORIGIN);
    // Metrics come from the desktop's curl (no page), a page or the phone.
    let metrics_page = metrics::is_route(&path) && req.headers().contains_key(header::ORIGIN);
    let same_origin =
        websocket || upload || push || dictation || pair_admin || pair_page || metrics_page;
    let device = match auth::admit(
        req.headers(),
        &app.owner,
        same_origin,
        websocket,
        &app.devices,
        pairing::now(),
    ) {
        Ok(device) => device,
        Err(auth::Refusal::BadToken) => {
            let mut res = refuse(StatusCode::UNAUTHORIZED, auth::Refusal::BadToken.message());
            res.headers_mut()
                .insert(header::WWW_AUTHENTICATE, "Bearer".parse().unwrap());
            return res;
        }
        Err(refusal) => return refuse(StatusCode::FORBIDDEN, refusal.message()),
    };
    if path == "/push/apns" || path.starts_with("/push/apns/") {
        let Some(device) = device else {
            return refuse(
                StatusCode::FORBIDDEN,
                "Only a paired app registers for Apple notifications.".into(),
            );
        };
        let here = machines::get().here;
        return apns::route(req, app.devices.clone(), device, app.apns.clone(), here).await;
    }
    if path == "/pair" || path.starts_with("/pair/") {
        return pairing::route(req, &app.devices, pairing::now()).await;
    }
    if path == "/hello" {
        let features = pairing::Features {
            web_push: app.push.is_some(),
            apns: app.apns.as_ref().map(|a| a.topic.clone()),
            dictation: transcribe::available(),
        };
        return pairing::hello(device.as_ref(), features);
    }
    if push {
        return match app.push.clone() {
            Some(store) => push::route(req, store, machines::get().here).await,
            None => refuse(
                StatusCode::SERVICE_UNAVAILABLE,
                "Notifications aren't set up on this machine.".into(),
            ),
        };
    }
    if path.starts_with(updates::PREFIX) {
        let root = app.updates.as_deref().map(PathBuf::as_path);
        return updates::route(req.method(), &path, req.headers(), root).await;
    }
    if metrics::is_route(&path) {
        return metrics::route(req, &app.metrics).await;
    }
    if req.uri().path() == "/alive" {
        return alive(req.headers());
    }
    if websocket {
        let (mut parts, _) = req.into_parts();
        return match WebSocketUpgrade::from_request_parts(&mut parts, &()).await {
            Ok(upgrade) => upgrade
                // A webview's socket sends its token as a subprotocol
                // (auth.rs); the answer names `observatory`, never the token.
                .protocols([auth::SUBPROTOCOL])
                .max_message_size(64 << 20)
                .on_upgrade(move |socket| client(socket, device.map(|d| d.id)))
                .into_response(),
            Err(e) => e.into_response(),
        };
    }
    if upload && req.method() == axum::http::Method::POST {
        return uploads::upload(req).await;
    }
    if dictation && req.method() == axum::http::Method::POST {
        return transcribe::transcribe(req).await;
    }
    if req.method() != axum::http::Method::GET && req.method() != axum::http::Method::HEAD {
        return refuse(StatusCode::METHOD_NOT_ALLOWED, "Only GET".into());
    }
    if req.uri().path().starts_with("/preview/") {
        return uploads::preview(req, &shared().preview).await;
    }
    static_file(&app.web, req.uri().path()).await
}

/// Answers a peer's machine switch (machines.rs), which asks whether this
/// server is up. Only a listed peer's page may read the answer.
fn alive(headers: &axum::http::HeaderMap) -> Response {
    let mut res = (StatusCode::OK, "ok").into_response();
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    if let Some(origin) = origin.filter(|o| machines::is_peer(o)) {
        if let Ok(v) = origin.parse() {
            res.headers_mut()
                .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, v);
        }
    }
    res.headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    res
}

async fn static_file(root: &std::path::Path, path: &str) -> Response {
    let Some(found) = files::resolve(root, path) else {
        return refuse(StatusCode::NOT_FOUND, "Not found".into());
    };
    match tokio::fs::read(&found.path).await {
        Ok(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, found.mime)
            .header(
                header::CACHE_CONTROL,
                if found.immutable {
                    "public, max-age=31536000, immutable"
                } else {
                    "no-cache"
                },
            )
            .body(Body::from(bytes))
            .unwrap_or_else(|e| refuse(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
        Err(e) => refuse(StatusCode::NOT_FOUND, e.to_string()),
    }
}

/// One web client, until its socket closes, or until `device` (a paired
/// app's) is revoked.
async fn client(mut socket: WebSocket, device: Option<String>) {
    let held = device.as_deref().map(pairing::hold_socket);
    let revoked = async {
        match &held {
            Some(h) => h.kick.notified().await,
            None => std::future::pending().await,
        }
    };
    tokio::pin!(revoked);
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let session = Arc::new(Session {
        daemon: DaemonState::default(),
        sink: Arc::new(SocketSink(tx.clone())),
    });
    loop {
        tokio::select! {
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    let (session, tx) = (session.clone(), tx.clone());
                    // Each command on its own, so a slow one (git, gh)
                    // doesn't hold up the terminal.
                    tokio::spawn(async move {
                        let _ = tx.send(answer(&text, &session).await);
                    });
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            },
            Some(out) = rx.recv() => {
                if socket.send(Message::Text(out.into())).await.is_err() {
                    break;
                }
            }
            () = &mut revoked => {
                let close = axum::extract::ws::CloseFrame {
                    code: 4401,
                    reason: "This device was unpaired.".into(),
                };
                let _ = socket.send(Message::Close(Some(close))).await;
                break;
            }
        }
    }
    session.daemon.close().await;
}

/// The reply to one `{id, cmd, args}`.
async fn answer(text: &str, session: &Session) -> String {
    let req: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let Some(cmd) = req.get("cmd").and_then(Value::as_str) else {
        return json!({ "id": id, "err": "A request needs a cmd." }).to_string();
    };
    let args = req.get("args").cloned().unwrap_or(Value::Null);
    match commands::call(cmd, &args, session).await {
        Ok(ok) => json!({ "id": id, "ok": ok }),
        Err(err) => json!({ "id": id, "err": err }),
    }
    .to_string()
}

#[cfg(test)]
#[path = "socket_auth_tests.rs"]
mod socket_auth_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_flag_wins_over_the_environment() {
        let args: Vec<String> = ["--port", "8123"].iter().map(|s| s.to_string()).collect();
        assert_eq!(
            flag(&args, "--port", "OBSERVATORY_TEST_UNSET_VAR").as_deref(),
            Some("8123")
        );
        assert_eq!(flag(&args, "--owner", "OBSERVATORY_TEST_UNSET_VAR"), None);
    }

    #[tokio::test]
    async fn dictation_from_another_origin_or_user_is_refused() {
        let app = App {
            web: Arc::new(PathBuf::from("/nonexistent")),
            owner: Arc::new("me@example.com".into()),
            push: None,
            devices: Arc::new(devices::Devices::open(
                &std::env::temp_dir().join(format!("obs-dictation-devices-{}", std::process::id())),
            )),
            apns: None,
            updates: None,
            metrics: Arc::new(std::env::temp_dir().join("obs-dictation-metrics")),
        };
        let post = |pairs: &[(&str, &str)]| {
            let mut req = Request::builder().method("POST").uri("/transcribe");
            for (k, v) in pairs {
                req = req.header(*k, *v);
            }
            req.body(Body::from(vec![1u8, 2, 3])).unwrap()
        };
        let host = ("host", "pc.example.ts.net:7443");
        let page = ("origin", "https://pc.example.ts.net:7443");
        for (pairs, why) in [
            (vec![host, page], "no tailnet login"),
            (
                vec![(auth::LOGIN, "friend@example.com"), host, page],
                "another user",
            ),
            (vec![(auth::LOGIN, "me@example.com"), host], "no origin"),
            (
                vec![
                    (auth::LOGIN, "me@example.com"),
                    host,
                    ("origin", "https://evil.example"),
                ],
                "another site's page",
            ),
        ] {
            let res = handle(State(app.clone()), post(&pairs)).await;
            assert_eq!(res.status(), StatusCode::FORBIDDEN, "{why}");
        }
        // The owner, from the page: on to the dictation itself.
        let res = handle(
            State(app.clone()),
            post(&[(auth::LOGIN, "me@example.com"), host, page]),
        )
        .await;
        assert_ne!(res.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn a_request_gets_its_answer_or_error_under_its_id() {
        let session = Session {
            daemon: DaemonState::default(),
            sink: Arc::new(SocketSink(mpsc::unbounded_channel().0)),
        };
        let reply: Value =
            serde_json::from_str(&answer(r#"{"id": 7, "cmd": "ping"}"#, &session).await).unwrap();
        assert_eq!(reply, json!({ "id": 7, "ok": "pong" }));
        let reply: Value = serde_json::from_str(
            &answer(r#"{"id": 8, "cmd": "update_tray", "args": {}}"#, &session).await,
        )
        .unwrap();
        assert_eq!(
            reply,
            json!({ "id": 8, "err": "update_tray is not available on the web." })
        );
        // No daemon connection yet: the app's own words for it.
        let reply: Value = serde_json::from_str(
            &answer(
                r#"{"id": 9, "cmd": "send", "args": {"request": "Subscribe"}}"#,
                &session,
            )
            .await,
        )
        .unwrap();
        assert_eq!(
            reply,
            json!({ "id": 9, "err": "Not connected to the nebula daemon." })
        );
    }
}
