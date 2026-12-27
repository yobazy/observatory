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

mod agents;
mod alerts;
pub(crate) mod answer;
mod apns;
mod auth;
mod before;
pub(crate) mod brief;
pub(crate) mod clone;
mod commands;
mod devices;
mod files;
mod folders;
mod given;
pub(crate) mod held;
pub(crate) mod held_watch;
mod icon;
pub(crate) mod leads;
pub mod machines;
mod metrics;
mod n8n;
mod options;
mod pair_cli;
mod pairing;
mod pipelines;
pub(crate) mod push;
mod pusher;
mod review;
pub(crate) mod schedule;
pub(crate) mod spawn;
mod transcribe;
mod updates;
pub(crate) mod uploads;
mod webpush;
mod window_only;

pub use auth::owner_from_status;
pub(crate) use commands::call;
use options::{flag, options, Options, USAGE};
pub use pair_cli::{run as run_pair_cli, serve_host, FLAG as PAIR_FLAG};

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

/// The state the app keeps between calls (state_commands.rs), shared by
/// every web client.
#[derive(Default)]
struct Shared {
    transcript: crate::transcript::TranscriptState,
    subagents: crate::transcript::SubagentState,
    turns: crate::turns::TurnsState,
    edits: crate::thread_edits::EditsState,
    usage: crate::usage::UsageState,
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
    pub(crate) daemon: DaemonState,
    pub(crate) sink: Arc<dyn Sink>,
    /// This machine's n8n (S148): the app's own, or a test's.
    pub(crate) n8n: &'static crate::n8n::N8n,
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
    /// The web build; none with `--no-web`.
    web: Arc<Option<PathBuf>>,
    owner: Arc<String>,
    /// Notifications (push.rs); none when its files couldn't be made.
    push: Option<Arc<push::Store>>,
    /// Paired phones (devices.rs).
    devices: Arc<devices::Devices>,
    /// Apple notifications (apns.rs); none unless `--apns-key` is given.
    apns: Option<Arc<apns::Apns>>,
    /// The number on the phones' icons (icon/).
    icon: Arc<icon::Icon>,
    /// The phone app's updates (updates.rs); none unless `--updates` is given.
    updates: Option<Arc<PathBuf>>,
    /// Where workflow metrics are kept (metrics/, serve/metrics.rs).
    metrics: Arc<PathBuf>,
    /// This machine's n8n instance, read here for the phone (S148, n8n.rs).
    n8n: &'static crate::n8n::N8n,
}

async fn serve(opts: Options) -> Result<(), String> {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], opts.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Couldn't listen on {addr}: {e}"))?;
    println!(
        "Observatory on http://{addr} for {} (web build {}, nebula socket {})",
        opts.owner,
        opts.web
            .as_deref()
            .map_or("none: the iPhone app only".into(), |w| w
                .display()
                .to_string()),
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
    let icon = Arc::new(icon::Icon::open(&crate::app_dirs::config_dir()?));
    if let Some(a) = &apns {
        println!("Apple notifications on, for {}", a.topic);
    }
    if let Some(dir) = &opts.updates {
        println!("App updates from {}", dir.display());
    }
    // What the other machines had, as last told, before anything asks (S97).
    crate::assistant::others::load();
    if push.is_some() || apns.is_some() {
        tokio::spawn(push::watch(push::Targets {
            web: push.clone(),
            apns: apns.clone().map(|apns| push::Phones {
                apns,
                devices: devices.clone(),
                icon: icon.clone(),
            }),
            here: machines::get().here,
        }));
    }
    // What's put away on its threads, told to its phones (decisions_away.rs).
    tokio::spawn(crate::decisions_away::run());
    // Session health (S85): this machine's serve acts on its threads, with
    // the laptop closed too (health/lease.rs).
    tokio::spawn(crate::health::watch::run(crate::health::lease::Role::Serve));
    // Each of this machine's projects' main branch, kept up to date (S87),
    // with the laptop closed too (sync/).
    tokio::spawn(crate::sync::watch::run());
    // Scheduled tasks (S93): this machine's serve starts their runs, with the
    // laptop closed too (schedules/).
    tokio::spawn(crate::schedules::watch::run(
        crate::health::lease::Role::Serve,
    ));
    // The assistant (S97): on the machine that's its home, this serve
    // starts its thread and keeps it alive (assistant/).
    tokio::spawn(crate::assistant::watch::run());
    tokio::spawn(crate::assistant::drive::listen());
    // Run free and Reviewer approves for this machine's threads, from the
    // levels the phone sets (permission_serve.rs), unless the desktop app
    // runs here and applies its own.
    tokio::spawn(crate::permission_serve::run());
    // Where this machine's threads start threads on other machines (S138).
    tokio::spawn(crate::spawn_on::run_endpoint());
    // This machine's threads working together: their mail (team/).
    tokio::spawn(crate::team::watch::run(crate::health::lease::Role::Serve));
    // The phone's messages waiting here for their photos and videos (held.rs).
    tokio::spawn(uploads::clear_parts());
    tokio::spawn(held_watch::run());
    // Its merged worktrees clean themselves up, with the laptop closed too
    // (S160, autoclean/).
    tokio::spawn(crate::autoclean::watch::run(
        crate::health::lease::Role::Serve,
    ));
    // What becomes of each task here, for Metrics (S179, outcomes/).
    tokio::spawn(crate::outcomes::watch::run(
        crate::health::lease::Role::Serve,
    ));
    // The week read once a week, when it's turned on (S181, week/).
    tokio::spawn(crate::week::watch::run(crate::health::lease::Role::Serve));
    // Its project leads' instructions carried out, with the laptop closed too
    // (S165, lead_hand/).
    tokio::spawn(crate::lead_hand::run());
    // This machine's n8n, read for the phone and pushed when it fails (S148).
    tokio::spawn(crate::n8n::poll::run());
    let app = App {
        web: Arc::new(opts.web),
        owner: Arc::new(opts.owner),
        push,
        devices,
        apns,
        icon,
        updates: opts.updates.map(Arc::new),
        metrics: Arc::new(crate::metrics::default_dir()?),
        n8n: crate::n8n::global(),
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
        let phones = (app.devices.clone(), app.icon.clone());
        return apns::route(req, phones, device, app.apns.clone(), here).await;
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
    if spawn::is_route(&path) {
        return spawn::route(req, device.as_ref()).await;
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
                .on_upgrade(move |socket| client(socket, device.map(|d| d.id), app.n8n))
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
    match app.web.as_deref() {
        Some(web) => static_file(web, req.uri().path()).await,
        None => refuse(
            StatusCode::NOT_FOUND,
            "This machine's Observatory has no web app: connect from the iPhone app.".into(),
        ),
    }
}

/// Answers a peer's machine switch (machines.rs), which asks whether this
/// server is up: that it's Observatory, what it calls itself and its version
/// (the Mac app's machine_window.rs reads them). Only a listed peer's page
/// may read the answer.
fn alive(headers: &axum::http::HeaderMap) -> Response {
    let body = json!({
        "app": "observatory",
        "name": machines::here(),
        "version": env!("CARGO_PKG_VERSION"),
    });
    let mut res = (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json")],
        body.to_string(),
    )
        .into_response();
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
async fn client(mut socket: WebSocket, device: Option<String>, n8n: &'static crate::n8n::N8n) {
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
        n8n,
    });
    // Each page hears when a thread's session health changes (health/).
    let heard = crate::health::global().subscribe(session.sink.clone());
    // And when a project's main-branch sync does (sync/).
    let synced = crate::sync::global().subscribe(session.sink.clone());
    // And when the machine's scheduled tasks change (schedules/).
    let scheduled = crate::schedules::global().subscribe(session.sink.clone());
    // And each read of this machine's n8n (S148).
    let piped = n8n.subscribe(session.sink.clone());
    // And what's put away on the threads here, from anywhere.
    let mut away = crate::decisions_away::changes();
    loop {
        tokio::select! {
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    if let Some(h) = &held {
                        h.heard();
                    }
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
            Ok(()) = away.changed() => {
                let list = json!(*away.borrow_and_update());
                session.sink.emit(crate::decisions_away::EVENT, list);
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
    crate::health::global().unsubscribe(heard);
    crate::sync::global().unsubscribe(synced);
    crate::schedules::global().unsubscribe(scheduled);
    n8n.unsubscribe(piped);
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
#[path = "serve_tests.rs"]
mod tests;
