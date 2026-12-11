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
//! serve` vouches came from the machine's owner (auth.rs).

mod auth;
mod commands;
mod files;
mod folders;
pub mod machines;
mod push;
mod transcribe;
mod uploads;
mod webpush;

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

Reach it through `tailscale serve`; see docs/SERVE.md.";

struct Options {
    port: u16,
    web: PathBuf,
    owner: String,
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
    Ok(Options { port, web, owner })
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
        Ok(store) => {
            let store = Arc::new(store);
            tokio::spawn(push::watch(store.clone()));
            Some(store)
        }
        Err(e) => {
            eprintln!("observatory serve: no notifications: {e}");
            None
        }
    };
    let app = App {
        web: Arc::new(opts.web),
        owner: Arc::new(opts.owner),
        push,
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
    let websocket = req.uri().path() == "/ws";
    // An upload writes to disk, and dictation sends a recording on to
    // Whisper, so like the socket they must come from this server's own page.
    let upload = req.uri().path() == "/upload";
    // So does subscribing a device to notifications, or buzzing it.
    let push = req.uri().path().starts_with("/push/");
    let dictation = req.uri().path() == "/transcribe";
    let same_origin = websocket || upload || push || dictation;
    if let Err(refusal) = auth::check(req.headers(), &app.owner, same_origin) {
        return refuse(StatusCode::FORBIDDEN, refusal.message());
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
    if req.uri().path() == "/alive" {
        return alive(req.headers());
    }
    if websocket {
        let (mut parts, _) = req.into_parts();
        return match WebSocketUpgrade::from_request_parts(&mut parts, &()).await {
            Ok(upgrade) => upgrade
                .max_message_size(64 << 20)
                .on_upgrade(client)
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

/// One web client, until its socket closes.
async fn client(mut socket: WebSocket) {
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
