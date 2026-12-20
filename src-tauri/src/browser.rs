//! The in-app browser: a dev server an agent started, shown in the preview
//! pane instead of the system browser. It's a second webview laid over the
//! app's own (`Window::add_child`), placed where the pane's page area is and
//! moved, sized, hidden and shown as the React side asks.
//!
//! The page gets browser.js before its own scripts. That keeps console
//! errors, uncaught exceptions and failed requests, which the app drains
//! into a short list here (what "Send errors to the agent" sends), and
//! passes on what comment mode (pick.js, added on demand) picks. The page
//! has no app API: it's a remote origin, and no capability lets one in. It
//! stays one: Tauri counts its own schemes (tauri://, preview://) and the dev
//! build's own address as the app, so the page may never go to those.

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::Duration;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Runtime, State, Url, Webview,
    WebviewBuilder, WebviewUrl,
};

/// The browser webview's label.
pub const LABEL: &str = "browser";

const INIT: &str = include_str!("browser.js");
const PICKER: &str = include_str!("pick.js");

/// How many log entries are kept, oldest dropped first.
const KEEP: usize = 500;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    /// When, in ms since the epoch.
    pub at: u64,
    /// "console", "exception" or "network".
    pub kind: String,
    /// "error", "warn", "info", "log" or "debug".
    pub level: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    /// Where an exception was thrown: `file:line:col`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// What the page said since the last page load, newest last; and a lock so
/// two opens at once don't both make the webview.
#[derive(Default)]
pub struct BrowserState(Mutex<VecDeque<LogEntry>>, tokio::sync::Mutex<()>);

impl BrowserState {
    fn add(&self, entries: Vec<LogEntry>) {
        let mut logs = self.0.lock().unwrap();
        logs.extend(entries);
        let extra = logs.len().saturating_sub(KEEP);
        logs.drain(..extra);
    }

    fn clear(&self) {
        self.0.lock().unwrap().clear();
    }
}

/// Where the page area is, in the window's logical pixels.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Bounds {
    pub(crate) fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.w.max(1.0), self.h.max(1.0)).into(),
        }
    }
}

/// Only web pages: a dev server, or wherever its links go.
fn web_url(url: &str) -> Result<Url, String> {
    let parsed = Url::parse(url).map_err(|e| format!("{url}: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("the browser opens web pages, not {other}: links")),
    }
}

/// Whether the page may go to `url`: web pages only, never the app's own
/// schemes or (in a dev build) the app's own dev server, which Tauri treats
/// as the app and would give its API.
fn may_visit(url: &Url, app_dev: Option<&Url>) -> bool {
    match url.scheme() {
        "about" => url.as_str() == "about:blank",
        "http" | "https" => app_dev.is_none_or(|dev| dev.origin() != url.origin()),
        _ => false,
    }
}

/// Whether a link stays in the in-app browser: one on this machine. The rest
/// of the web goes to the system browser.
pub(crate) fn is_local(url: &Url) -> bool {
    matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "0.0.0.0" | "[::1]")
    ) || url.host_str().is_some_and(|h| h.ends_with(".localhost"))
}

/// Whether a new-window link stays in the in-app browser: one on this
/// machine, or on the host of the page it's on (another machine's dev
/// server, opened at its tailnet host).
fn stays_in_app(url: &Url, page: Option<&Url>) -> bool {
    is_local(url)
        || page.is_some_and(|p| {
            matches!(p.scheme(), "http" | "https")
                && p.host_str().is_some()
                && p.host_str() == url.host_str()
        })
}

fn browser<R: Runtime>(app: &AppHandle<R>) -> Option<Webview<R>> {
    app.get_webview(LABEL)
}

#[derive(Serialize, Clone)]
struct LoadEvent {
    url: String,
    loading: bool,
}

/// Show `url` at `bounds`: the browser made the first time, sent there after.
#[tauri::command]
pub async fn browser_open<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    bounds: Bounds,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    let url = web_url(&url)?;
    let dev = app.config().build.dev_url.clone();
    if !may_visit(&url, dev.as_ref()) {
        return Err(format!("{url} is the app itself"));
    }
    let _opening = state.1.lock().await;
    if let Some(view) = browser(&app) {
        // The same address again reloads it, as a browser does.
        view.navigate(url).map_err(|e| e.to_string())?;
        view.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
        return view.show().map_err(|e| e.to_string());
    }
    state.clear();
    let window = app.get_window("main").ok_or("no main window")?;
    let opener = app.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .initialization_script(INIT)
        .on_navigation(move |to| may_visit(to, dev.as_ref()))
        .on_page_load(|view, load| {
            let loading = matches!(load.event(), PageLoadEvent::Started);
            // A new page starts a new list, as devtools does by default.
            if loading {
                view.state::<BrowserState>().clear();
            }
            let _ = view.app_handle().emit_to(
                "main",
                "browser-load",
                LoadEvent {
                    url: load.url().to_string(),
                    loading,
                },
            );
        })
        .on_document_title_changed(|view, title| {
            let _ = view.app_handle().emit_to("main", "browser-title", title);
        })
        // A link that asks for a new window: this machine's pages, and the
        // dev server's own, open here; the rest of the web in the system
        // browser.
        .on_new_window(move |url, _| {
            let view = browser(&opener);
            let page = view.as_ref().and_then(|v| v.url().ok());
            if stays_in_app(&url, page.as_ref()) {
                if let Some(view) = view {
                    let _ = view.navigate(url);
                }
            } else if matches!(url.scheme(), "http" | "https" | "mailto") {
                use tauri_plugin_opener::OpenerExt;
                let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        });
    let position = LogicalPosition::new(bounds.x, bounds.y);
    let size = LogicalSize::new(bounds.w.max(1.0), bounds.h.max(1.0));
    window
        .add_child(builder, position, size)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Move the browser to `bounds`, or hide it (a menu or dialog is over it, or
/// its pane is out of sight).
#[tauri::command]
pub fn browser_place<R: Runtime>(
    app: AppHandle<R>,
    bounds: Bounds,
    visible: bool,
) -> Result<(), String> {
    let Some(view) = browser(&app) else {
        return Ok(());
    };
    if !visible {
        return view.hide().map_err(|e| e.to_string());
    }
    view.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
    view.show().map_err(|e| e.to_string())
}

/// Back, forward, reload or stop.
#[tauri::command]
pub fn browser_go<R: Runtime>(app: AppHandle<R>, to: String) -> Result<(), String> {
    let view = browser(&app).ok_or("the browser isn't open")?;
    let result = match to.as_str() {
        "back" => view.eval("history.back()"),
        "forward" => view.eval("history.forward()"),
        "reload" => view.reload(),
        "stop" => view.eval("window.stop()"),
        _ => return Err(format!("can't go {to}")),
    };
    result.map_err(|e| e.to_string())
}

/// The address bar: go to `url`.
#[tauri::command]
pub fn browser_navigate<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    let view = browser(&app).ok_or("the browser isn't open")?;
    let url = web_url(&url)?;
    if !may_visit(&url, app.config().build.dev_url.as_ref()) {
        return Err(format!("{url} is the app itself"));
    }
    view.navigate(url).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn browser_zoom<R: Runtime>(app: AppHandle<R>, scale: f64) -> Result<(), String> {
    let view = browser(&app).ok_or("the browser isn't open")?;
    view.set_zoom(scale.clamp(0.25, 5.0))
        .map_err(|e| e.to_string())
}

/// Close it: gone until a page is opened again.
#[tauri::command]
pub fn browser_close<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    state.clear();
    match browser(&app) {
        Some(view) => view.close().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Run `js` in the page, which must evaluate to a string, and wait for it.
pub(crate) async fn ask<R: Runtime>(view: &Webview<R>, js: String) -> Result<String, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    view.eval_with_callback(js, move |json| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(json);
        }
    })
    .map_err(|e| e.to_string())?;
    let json = tokio::time::timeout(Duration::from_secs(3), rx)
        .await
        .map_err(|_| "the page didn't answer".to_string())?
        .map_err(|e| e.to_string())?;
    // The callback has the value as JSON: here, a JSON string of JSON.
    serde_json::from_str::<String>(&json).map_err(|_| "the page didn't answer".to_string())
}

/// Click what `selector` finds in the page, the way a pointer would: for
/// `scripts/drive page-click`, which can't move the real one. Says what it
/// clicked.
pub async fn page_click<R: Runtime>(app: &AppHandle<R>, selector: &str) -> Result<String, String> {
    let view = browser(app).ok_or("the browser isn't open")?;
    let sel = serde_json::to_string(selector).map_err(|e| e.to_string())?;
    let js = format!(
        "(() => {{
  const el = document.querySelector({sel});
  if (!el) return JSON.stringify('');
  const r = el.getBoundingClientRect();
  const at = {{ bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 }};
  for (const type of ['mousemove', 'mousedown', 'mouseup']) el.dispatchEvent(new MouseEvent(type, at));
  el.dispatchEvent(new MouseEvent('click', at));
  return JSON.stringify(el.tagName.toLowerCase() + ' ' + (el.innerText || '').trim().slice(0, 60));
}})()"
    );
    let clicked = ask(&view, js).await?;
    if clicked.is_empty() {
        return Err(format!("nothing in the page matches {selector}"));
    }
    Ok(clicked)
}

#[derive(Serialize, Deserialize, Default)]
pub struct Found {
    found: bool,
    count: u32,
}

/// Find `query` in the page: the next match (or the one before) selected and
/// scrolled to, and how many there are.
#[tauri::command]
pub async fn browser_find<R: Runtime>(
    app: AppHandle<R>,
    query: String,
    back: bool,
) -> Result<Found, String> {
    let view = browser(&app).ok_or("the browser isn't open")?;
    let q = serde_json::to_string(&query).map_err(|e| e.to_string())?;
    let js = format!(
        "JSON.stringify(window.__observatory ? window.__observatory.find({q}, {back}) : {{found:false,count:0}})"
    );
    let json = ask(&view, js).await?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

#[derive(Deserialize, Default)]
struct Drained {
    #[serde(default)]
    logs: Vec<LogEntry>,
    #[serde(default)]
    events: Vec<serde_json::Value>,
}

#[derive(Serialize)]
pub struct Polled {
    /// What comment mode picked, in order.
    events: Vec<serde_json::Value>,
    /// How many errors and warnings are on the list now.
    errors: usize,
    warnings: usize,
}

/// What the page has said since the last poll: its log entries go on the
/// list, comment mode's picks come back.
#[tauri::command]
pub async fn browser_poll<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, BrowserState>,
) -> Result<Polled, String> {
    let view = browser(&app).ok_or("the browser isn't open")?;
    let js = "JSON.stringify(window.__observatory ? window.__observatory.drain() : {})".to_string();
    // A page mid-load doesn't answer; that's nothing new.
    let drained: Drained = match ask(&view, js).await {
        Ok(json) => serde_json::from_str(&json).unwrap_or_default(),
        Err(_) => Drained::default(),
    };
    state.add(drained.logs);
    let logs = state.0.lock().unwrap();
    Ok(Polled {
        events: drained.events,
        errors: logs.iter().filter(|l| l.level == "error").count(),
        warnings: logs.iter().filter(|l| l.level == "warn").count(),
    })
}

/// The list: what the page said since it loaded, oldest first.
#[tauri::command]
pub fn browser_logs(state: State<'_, BrowserState>) -> Vec<LogEntry> {
    state.0.lock().unwrap().iter().cloned().collect()
}

#[tauri::command]
pub fn browser_clear_logs(state: State<'_, BrowserState>) {
    state.clear();
}

/// Comment mode on or off, with the pins of the comments made so far. Its
/// script goes into the page the first time.
#[tauri::command]
pub fn browser_comment<R: Runtime>(
    app: AppHandle<R>,
    on: bool,
    pins: serde_json::Value,
) -> Result<(), String> {
    let view = browser(&app).ok_or("the browser isn't open")?;
    let pins = serde_json::to_string(&pins).map_err(|e| e.to_string())?;
    let js = format!(
        "(() => {{
  if ({on} && !window.__observatoryPick) {{ window.__observatoryPick = true; {PICKER} }}
  if (window.__observatoryPick) {{
    window.postMessage({{ observatory: true, type: 'mode', on: {on} }}, '*');
    window.postMessage({{ observatory: true, type: 'pins', pins: {pins} }}, '*');
  }}
}})()"
    );
    view.eval(js).map_err(|e| e.to_string())
}

/// A picture of what a webview shows, as PNG: the browser's page, or part of
/// the app's own window (`rect`, in its logical pixels) for the preview.
#[tauri::command]
pub async fn snapshot<R: Runtime>(
    app: AppHandle<R>,
    label: String,
    rect: Option<Bounds>,
) -> Result<tauri::ipc::Response, String> {
    let view = app
        .get_webview(&label)
        .ok_or_else(|| format!("no {label} webview"))?;
    let png = take_snapshot(&view, rect).await?;
    Ok(tauri::ipc::Response::new(png))
}

#[cfg(target_os = "macos")]
pub(crate) async fn take_snapshot<R: Runtime>(
    view: &Webview<R>,
    rect: Option<Bounds>,
) -> Result<Vec<u8>, String> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Vec<u8>, String>>();
    let tx = std::sync::Arc::new(Mutex::new(Some(tx)));
    view.with_webview(move |platform| {
        let done = move |result: Result<Vec<u8>, String>| {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(result);
            }
        };
        // with_webview runs this on the main thread, where WebKit lives.
        let Some(mtm) = MainThreadMarker::new() else {
            return done(Err("not on the main thread".into()));
        };
        // Safety: wry's webview on macOS is a WKWebView, alive for this call.
        let web: &WKWebView = unsafe { &*(platform.inner() as *const WKWebView) };
        let config = unsafe { WKSnapshotConfiguration::new(mtm) };
        if let Some(r) = rect {
            unsafe {
                config.setRect(CGRect::new(
                    CGPoint::new(r.x, r.y),
                    CGSize::new(r.w.max(1.0), r.h.max(1.0)),
                ))
            };
        }
        let done = Mutex::new(Some(done));
        let handler = RcBlock::new(move |image: *mut NSImage, _err: *mut NSError| {
            let Some(done) = done.lock().unwrap().take() else {
                return;
            };
            // Safety: WebKit hands over an NSImage, or null on failure.
            let Some(image) = (unsafe { image.as_ref() }) else {
                return done(Err("WebKit couldn't take the picture".into()));
            };
            let png = image
                .TIFFRepresentation()
                .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
                .and_then(|rep| unsafe {
                    rep.representationUsingType_properties(
                        NSBitmapImageFileType::PNG,
                        &NSDictionary::new(),
                    )
                })
                .map(|data| data.to_vec());
            done(png.ok_or_else(|| "couldn't make a PNG".into()));
        });
        unsafe { web.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler) };
    })
    .map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(5), rx)
        .await
        .map_err(|_| "the picture took too long".to_string())?
        .map_err(|e| e.to_string())?
}

#[cfg(not(target_os = "macos"))]
pub(crate) async fn take_snapshot<R: Runtime>(
    _view: &Webview<R>,
    _rect: Option<Bounds>,
) -> Result<Vec<u8>, String> {
    Err("pictures of a page are macOS only".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(level: &str, text: &str) -> LogEntry {
        LogEntry {
            at: 0,
            kind: "console".into(),
            level: level.into(),
            text: text.into(),
            url: None,
            method: None,
            status: None,
            source: None,
        }
    }

    #[test]
    fn only_web_pages_open() {
        assert!(web_url("http://localhost:5173/").is_ok());
        assert!(web_url("https://example.com").is_ok());
        assert!(web_url("file:///etc/passwd").is_err());
        assert!(web_url("javascript:alert(1)").is_err());
        assert!(web_url("not a url").is_err());
    }

    #[test]
    fn the_page_never_goes_to_the_app_itself() {
        let dev = Url::parse("http://localhost:1420").unwrap();
        let ok = |u: &str| may_visit(&Url::parse(u).unwrap(), Some(&dev));
        assert!(ok("http://localhost:5173/cart"));
        assert!(ok("https://example.com"));
        assert!(ok("about:blank"));
        assert!(!ok("tauri://localhost/"));
        assert!(!ok("preview://localhost/Users/me/x.html"));
        assert!(!ok("ipc://localhost/cmd"));
        assert!(
            !ok("http://localhost:1420/"),
            "the dev build's own frontend"
        );
        assert!(!ok("file:///etc/hosts"));
        assert!(
            may_visit(&Url::parse("http://localhost:1420/").unwrap(), None),
            "a release has no dev server"
        );
    }

    #[test]
    fn this_machine_stays_in_app() {
        let local = |u: &str| is_local(&Url::parse(u).unwrap());
        assert!(local("http://localhost:3000/a"));
        assert!(local("http://127.0.0.1:8080"));
        assert!(local("http://app.localhost:1420"));
        assert!(!local("https://github.com"));
        assert!(!local("http://localhost.evil.com"));
    }

    #[test]
    fn a_dev_server_on_another_machine_keeps_its_own_links_in_app() {
        let url = |u: &str| Url::parse(u).unwrap();
        let pc = url("http://pc.example.ts.net:5173/cart");
        assert!(stays_in_app(
            &url("http://pc.example.ts.net:5173/checkout"),
            Some(&pc)
        ));
        assert!(stays_in_app(&url("http://localhost:3000/"), Some(&pc)));
        assert!(!stays_in_app(&url("https://github.com/"), Some(&pc)));
        assert!(!stays_in_app(&url("http://pc.example.ts.net:5173/"), None));
        // A blank page has no host to keep.
        assert!(!stays_in_app(
            &url("https://github.com/"),
            Some(&url("about:blank"))
        ));
    }

    #[test]
    fn the_list_keeps_the_newest() {
        let state = BrowserState::default();
        state.add(
            (0..KEEP + 20)
                .map(|i| entry("log", &i.to_string()))
                .collect(),
        );
        let logs = state.0.lock().unwrap();
        assert_eq!(logs.len(), KEEP);
        assert_eq!(logs.front().unwrap().text, "20");
        assert_eq!(logs.back().unwrap().text, (KEEP + 19).to_string());
    }

    #[test]
    fn entries_read_what_the_page_sends() {
        let json = r#"{"logs":[{"at":1,"kind":"network","level":"error","text":"GET /api → 500","url":"/api","method":"GET","status":500}],"events":[{"type":"pick"}]}"#;
        let d: Drained = serde_json::from_str(json).unwrap();
        assert_eq!(d.logs[0].status, Some(500));
        assert_eq!(d.events.len(), 1);
    }
}
