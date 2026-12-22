//! HTML previews (mockups) in a webview of their own, laid over the preview
//! pane the way the in-app browser is (browser.rs), instead of in a frame of
//! the app's page.
//!
//! The app's window sends any page it would leave for to the system browser
//! (`app_window_keeps`), and WebKit asks it about every frame, so a
//! mockup's map or video embed in a frame of the app's page would open a
//! browser tab each time it loaded. Here a mockup's frames ask this webview
//! instead, which keeps the mockup's own pages and quietly refuses the rest.
//!
//! The page comes from a server on 127.0.0.1 that only answers under a
//! random token, not from `preview://`: Tauri counts its own schemes as the
//! app and would give the page the app's commands. On 127.0.0.1 it's a
//! remote origin, which no capability lets in, as the in-app browser's is.

use crate::browser::Bounds;
use crate::preview::PreviewScope;
use axum::body::Body;
use axum::extract::Request;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use std::io::Read;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder};
use tauri::{WebviewUrl, Wry};
use tokio::sync::OnceCell;

/// The mockup webview's label.
pub const LABEL: &str = "mockup";

const INIT: &str = include_str!("browser.js");

/// Where the server answers: its origin and the token every path starts with.
struct Server {
    origin: Url,
    token: String,
}

static SERVER: OnceCell<Server> = OnceCell::const_new();

/// The server, started the first time a mockup is shown.
async fn server(app: &AppHandle) -> Result<&'static Server, String> {
    SERVER
        .get_or_try_init(|| async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .map_err(|e| format!("couldn't start the preview server: {e}"))?;
            let port = listener.local_addr().map_err(|e| e.to_string())?.port();
            let token = token()?;
            let app = app.clone();
            let prefix = format!("/{token}");
            let router = axum::Router::new().fallback(move |req: Request| {
                let app = app.clone();
                let prefix = prefix.clone();
                async move { answer(&app, &prefix, req).await }
            });
            tauri::async_runtime::spawn(async move {
                let _ = axum::serve(listener, router).await;
            });
            let origin =
                Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())?;
            Ok(Server { origin, token })
        })
        .await
}

/// 32 hex digits from the system's random source.
fn token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .map_err(|e| format!("couldn't make the preview server's token: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// A file the preview may show, when the path starts with the token; else
/// nothing.
async fn answer(app: &AppHandle, prefix: &str, req: Request) -> Response {
    let Some(path) = file_path(req.uri().path(), prefix) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let path = path.to_string();
    let query = req.uri().query().map(str::to_string);
    let range = req
        .headers()
        .get(axum::http::header::RANGE)
        .map(|r| r.to_str().unwrap_or("").to_string());
    let app = app.clone();
    let answer = tokio::task::spawn_blocking(move || {
        let scope = app.state::<PreviewScope>();
        crate::preview::respond(&scope, &path, query.as_deref(), range.as_deref())
    })
    .await;
    match answer {
        Ok(res) => res.map(|bytes| Body::from(bytes.into_owned())),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

/// The file's path in a request's: what follows the token.
fn file_path<'a>(uri_path: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = uri_path.strip_prefix(prefix)?;
    rest.starts_with('/').then_some(rest)
}

/// The address of `path` (as the file system has it) on the server.
fn address(server: &Server, path: &str, query: &str) -> Result<Url, String> {
    let encoded: Vec<String> = path
        .split('/')
        .map(|part| {
            part.bytes()
                .map(|b| match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                        (b as char).to_string()
                    }
                    _ => format!("%{b:02X}"),
                })
                .collect::<String>()
        })
        .collect();
    let mut url = server
        .origin
        .join(&format!("{}{}", server.token, encoded.join("/")))
        .map_err(|e| e.to_string())?;
    url.set_query((!query.is_empty()).then_some(query));
    Ok(url)
}

/// Whether the mockup webview may go to `url`: the server's pages, and a
/// frame's own blank, `srcdoc`, data or blob page. Nothing else loads, and
/// nothing opens on its own: a link someone clicks reaches the browser
/// through links.js and the new-window handler.
fn mockup_keeps(url: &Url, origin: &Url) -> bool {
    match url.scheme() {
        "about" | "data" | "blob" => true,
        _ => url.origin() == origin.origin(),
    }
}

/// Whether the app's own window may go to `url`: its own pages and frames
/// (tauri:, preview:, about:srcdoc, blob:) and pages on this machine, such
/// as the dev build. A web or mail link anywhere else would replace the
/// whole app with no way back, so the window sends it to the system browser.
pub(crate) fn app_window_keeps(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" => crate::browser::is_local(url),
        "mailto" => false,
        _ => true,
    }
}

fn mockup(app: &AppHandle) -> Option<Webview> {
    app.get_webview(LABEL)
}

/// Show the mockup at `path` at `bounds`: the webview made the first time,
/// sent there after. `query` is the preview's (`rev=…`, `pick=1`).
#[tauri::command]
pub async fn mockup_open(
    app: AppHandle<Wry>,
    path: String,
    query: String,
    bounds: Bounds,
) -> Result<(), String> {
    let server = server(&app).await?;
    let url = address(server, &path, &query)?;
    if let Some(view) = mockup(&app) {
        view.navigate(url).map_err(|e| e.to_string())?;
        view.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
        return view.show().map_err(|e| e.to_string());
    }
    let window = app.get_window("main").ok_or("no main window")?;
    let origin = server.origin.clone();
    let opener = app.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .initialization_script(INIT)
        .on_navigation(move |to| mockup_keeps(to, &origin))
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https" | "mailto") {
                use tauri_plugin_opener::OpenerExt;
                let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        });
    let position = LogicalPosition::new(bounds.x, bounds.y);
    let size = LogicalSize::new(bounds.width.max(1.0), bounds.h.max(1.0));
    window
        .add_child(builder, position, size)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Move the mockup to `bounds`, or hide it.
#[tauri::command]
pub fn mockup_place(app: AppHandle<Wry>, bounds: Bounds, visible: bool) -> Result<(), String> {
    let Some(view) = mockup(&app) else {
        return Ok(());
    };
    if !visible {
        return view.hide().map_err(|e| e.to_string());
    }
    view.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
    view.show().map_err(|e| e.to_string())
}

#[derive(Serialize, Default, serde::Deserialize)]
pub struct Picked {
    #[serde(default)]
    events: Vec<serde_json::Value>,
}

/// What comment mode picked since the last poll.
#[tauri::command]
pub async fn mockup_poll(app: AppHandle<Wry>) -> Result<Picked, String> {
    let view = mockup(&app).ok_or("no mockup is open")?;
    let js = "JSON.stringify(window.__observatory ? window.__observatory.drain() : {})".to_string();
    Ok(match crate::browser::ask(&view, js).await {
        Ok(json) => serde_json::from_str(&json).unwrap_or_default(),
        Err(_) => Picked::default(),
    })
}

/// The pins of the comments made so far, for pick.js to draw.
#[tauri::command]
pub fn mockup_pins(app: AppHandle<Wry>, pins: serde_json::Value) -> Result<(), String> {
    let view = mockup(&app).ok_or("no mockup is open")?;
    let pins = serde_json::to_string(&pins).map_err(|e| e.to_string())?;
    view.eval(format!(
        "window.postMessage({{ observatory: true, type: 'pins', pins: {pins} }}, '*')"
    ))
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_server() -> Server {
        Server {
            origin: Url::parse("http://127.0.0.1:4321/").unwrap(),
            token: "abc123".into(),
        }
    }

    #[test]
    fn a_file_is_served_only_under_the_token() {
        assert_eq!(
            file_path("/abc123/Users/me/x.html", "/abc123"),
            Some("/Users/me/x.html")
        );
        assert_eq!(file_path("/Users/me/x.html", "/abc123"), None);
        assert_eq!(file_path("/abc123", "/abc123"), None);
        assert_eq!(file_path("/abc1234/Users/me/x.html", "/abc123"), None);
        assert_eq!(file_path("/wrong/Users/me/x.html", "/abc123"), None);
    }

    #[test]
    fn a_path_becomes_an_address_on_the_server() {
        let s = test_server();
        let url = address(&s, "/Users/me/my site/index.html", "rev=2&pick=1").unwrap();
        assert_eq!(
            url.as_str(),
            "http://127.0.0.1:4321/abc123/Users/me/my%20site/index.html?rev=2&pick=1"
        );
        assert_eq!(
            file_path(url.path(), "/abc123"),
            Some("/Users/me/my%20site/index.html")
        );
        let bare = address(&s, "/a/b#c?.html", "").unwrap();
        assert_eq!(bare.query(), None);
        assert_eq!(bare.path(), "/abc123/a/b%23c%3F.html");
    }

    #[test]
    fn the_mockup_keeps_its_own_pages_and_refuses_the_web() {
        let origin = Url::parse("http://127.0.0.1:4321/").unwrap();
        let keeps = |u: &str| mockup_keeps(&Url::parse(u).unwrap(), &origin);
        assert!(keeps("http://127.0.0.1:4321/abc123/Users/me/about.html"));
        assert!(keeps("about:srcdoc"));
        assert!(keeps("about:blank"));
        assert!(keeps("data:text/html,<p>hi</p>"));
        assert!(!keeps("https://www.google.com/maps/embed?pb=1"));
        assert!(!keeps("https://www.youtube.com/embed/xyz"));
        assert!(!keeps("http://127.0.0.1:9999/"), "another local server");
        assert!(
            !keeps("preview://localhost/Users/me/x.html"),
            "the app's own scheme"
        );
        assert!(!keeps("tauri://localhost/"));
    }

    #[test]
    fn the_app_window_never_leaves_the_app() {
        let keeps = |u: &str| app_window_keeps(&Url::parse(u).unwrap());
        assert!(keeps("tauri://localhost/"));
        assert!(keeps("http://localhost:1420/"), "the dev build");
        assert!(keeps("http://tauri.localhost/"), "the app on Windows");
        assert!(keeps("preview://localhost/Users/me/x.html"));
        assert!(keeps("about:srcdoc"));
        assert!(keeps("about:blank"));
        assert!(!keeps("https://themeforest.net/item/fidalgo/51390609"));
        assert!(!keeps("http://example.com"));
        assert!(!keeps("mailto:someone@example.com"));
    }

    #[test]
    fn tokens_are_long_and_differ() {
        let a = token().unwrap();
        assert_eq!(a.len(), 32);
        assert_ne!(a, token().unwrap());
    }
}
