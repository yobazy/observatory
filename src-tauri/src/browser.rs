//! The in-app browser: a dev server an agent started, or any web page, shown
//! in the preview pane instead of the system browser. Each of its tabs is a
//! webview laid over the app's own (`Window::add_child`), labelled
//! `browser-<n>`, placed where the pane's page area is and moved, sized,
//! hidden and shown as the React side asks. The one in front is the only one
//! that shows.
//!
//! The page gets browser.js before its own scripts. That keeps console
//! errors, uncaught exceptions and failed requests, which the app drains
//! into a short list here (what "Send errors to the agent" sends), and
//! passes on what comment mode (pick.js, added on demand) picks. The page
//! has no app API: it's a remote origin, and no capability lets one in. It
//! stays one: Tauri counts its own schemes (tauri://, preview://) and the dev
//! build's own address as the app, so the page may never go to those.

use crate::browser_logs::{BrowserState, LogEntry, Made};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Runtime, State, Url, Webview,
    WebviewBuilder, WebviewUrl,
};

/// What every tab's webview label starts with: `browser-1`, `browser-2`.
const PREFIX: &str = "browser-";

/// The most tabs open at once: each is a web process of its own.
const MAX_TABS: usize = 12;

const INIT: &str = include_str!("browser.js");
const MEASURE: &str = include_str!("measure.js");
const DESIGN: &str = include_str!("design.js");
const PICKER: &str = include_str!("pick.js");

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

/// Whether `label` is a tab's: the prefix and a number, so no command here
/// reaches the app's own webview or a mockup's.
fn is_tab(label: &str) -> bool {
    label
        .strip_prefix(PREFIX)
        .is_some_and(|n| !n.is_empty() && n.len() < 10 && n.bytes().all(|b| b.is_ascii_digit()))
}

/// The webview of the tab labelled `tab`, if it's open.
fn browser<R: Runtime>(app: &AppHandle<R>, tab: &str) -> Option<Webview<R>> {
    is_tab(tab).then(|| app.get_webview(tab)).flatten()
}

/// Every open tab's webview.
fn tabs<R: Runtime>(app: &AppHandle<R>) -> Vec<Webview<R>> {
    app.webviews()
        .into_iter()
        .filter(|(label, _)| is_tab(label))
        .map(|(_, view)| view)
        .collect()
}

#[derive(Serialize, Clone)]
struct LoadEvent {
    tab: String,
    url: String,
    loading: bool,
}

#[derive(Serialize, Clone)]
struct TitleEvent {
    tab: String,
    title: String,
}

/// A link in a tab's page that asked for a window of its own.
#[derive(Serialize, Clone)]
struct WindowEvent {
    tab: String,
    url: String,
    /// It's on this machine, or on the host of the page it's on.
    own: bool,
}

/// Show `url` in `tab` at `bounds`: its webview made the first time, sent
/// there after.
#[tauri::command]
pub async fn browser_open<R: Runtime>(
    app: AppHandle<R>,
    tab: String,
    url: String,
    bounds: Bounds,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    if !is_tab(&tab) {
        return Err(format!("{tab} isn't a browser tab"));
    }
    let url = web_url(&url)?;
    let dev = app.config().build.dev_url.clone();
    if !may_visit(&url, dev.as_ref()) {
        return Err(format!("{url} is the app itself"));
    }
    // In front now, before waiting for another tab's webview: you may have
    // moved on by the time this one is made (`made`).
    state.placed(&tab, true);
    let _opening = state.opening.lock().await;
    if let Some(view) = browser(&app, &tab) {
        // The same address again reloads it, as a browser does.
        view.navigate(url).map_err(|e| e.to_string())?;
        view.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
        return view.show().map_err(|e| e.to_string());
    }
    if tabs(&app).len() >= MAX_TABS {
        // Refused: it isn't in front of anything after all.
        state.placed(&tab, false);
        return Err(format!("{MAX_TABS} tabs are open: close one first"));
    }
    state.clear(&tab);
    let window = app.get_window("main").ok_or("no main window")?;
    let opener = app.clone();
    let opened_by = tab.clone();
    let builder = WebviewBuilder::new(&tab, WebviewUrl::External(url))
        .initialization_script(INIT)
        .on_navigation(move |to| may_visit(to, dev.as_ref()))
        .on_page_load(|view, load| {
            let loading = matches!(load.event(), PageLoadEvent::Started);
            // A new page starts a new list, as devtools does by default.
            if loading {
                view.state::<BrowserState>().clear(view.label());
            }
            let _ = view.app_handle().emit_to(
                "main",
                "browser-load",
                LoadEvent {
                    tab: view.label().to_string(),
                    url: load.url().to_string(),
                    loading,
                },
            );
        })
        .on_document_title_changed(|view, title| {
            let tab = view.label().to_string();
            let _ = view
                .app_handle()
                .emit_to("main", "browser-title", TitleEvent { tab, title });
        })
        // A link that asks for a new window: the React side opens it as a
        // tab, or in the system browser (browser.ts `watchTabs`). Never a
        // window of the app's own.
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https") {
                let page = browser(&opener, &opened_by).and_then(|v| v.url().ok());
                let event = WindowEvent {
                    tab: opened_by.clone(),
                    own: stays_in_app(&url, page.as_ref()),
                    url: url.to_string(),
                };
                let _ = opener.emit_to("main", "browser-window", event);
            } else if url.scheme() == "mailto" {
                use tauri_plugin_opener::OpenerExt;
                let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        });
    let position = LogicalPosition::new(bounds.x, bounds.y);
    let size = LogicalSize::new(bounds.w.max(1.0), bounds.h.max(1.0));
    let view = window
        .add_child(builder, position, size)
        .map_err(|e| e.to_string())?;
    // Closed or left while it was being made: what was asked of it then.
    match state.made(&tab) {
        Made::Close => view.close().map_err(|e| e.to_string()),
        Made::Hide => view.hide().map_err(|e| e.to_string()),
        Made::Show => Ok(()),
    }
}

/// Move a tab to `bounds`, or hide it (a menu or dialog is over it, or
/// its pane is out of sight).
#[tauri::command]
pub fn browser_place<R: Runtime>(
    app: AppHandle<R>,
    tab: String,
    bounds: Bounds,
    visible: bool,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    let Some(view) = browser(&app, &tab) else {
        // Still being made: it comes up as asked last (browser_open).
        state.placed(&tab, visible);
        return Ok(());
    };
    if !visible {
        return view.hide().map_err(|e| e.to_string());
    }
    state.placed(&tab, true);
    view.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
    view.show().map_err(|e| e.to_string())
}

/// Back, forward, reload or stop.
#[tauri::command]
pub fn browser_go<R: Runtime>(app: AppHandle<R>, tab: String, to: String) -> Result<(), String> {
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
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
pub fn browser_navigate<R: Runtime>(
    app: AppHandle<R>,
    tab: String,
    url: String,
) -> Result<(), String> {
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
    let url = web_url(&url)?;
    if !may_visit(&url, app.config().build.dev_url.as_ref()) {
        return Err(format!("{url} is the app itself"));
    }
    view.navigate(url).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn browser_zoom<R: Runtime>(app: AppHandle<R>, tab: String, scale: f64) -> Result<(), String> {
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
    view.set_zoom(scale.clamp(0.25, 5.0))
        .map_err(|e| e.to_string())
}

/// Close a tab, or every one of them: gone until a page is opened again.
#[tauri::command]
pub fn browser_close<R: Runtime>(
    app: AppHandle<R>,
    tab: Option<String>,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    let closing = match &tab {
        // Still being made: it goes once it is (browser_open).
        Some(tab) if browser(&app, tab).is_none() => {
            state.closed_early(tab);
            Vec::new()
        }
        Some(tab) => browser(&app, tab).into_iter().collect(),
        None => tabs(&app),
    };
    for view in closing {
        state.clear(view.label());
        view.close().map_err(|e| e.to_string())?;
    }
    Ok(())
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

/// Click what `selector` finds in the front tab's page, the way a pointer would: for
/// `scripts/drive page-click`, which can't move the real one. Says what it
/// clicked.
pub async fn page_click<R: Runtime>(app: &AppHandle<R>, selector: &str) -> Result<String, String> {
    let front = app.state::<BrowserState>().front.lock().unwrap().clone();
    let view = front
        .and_then(|tab| browser(app, &tab))
        .ok_or("the browser isn't open")?;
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
    tab: String,
    query: String,
    back: bool,
) -> Result<Found, String> {
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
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
    url: Option<String>,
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
    tab: String,
    state: State<'_, BrowserState>,
) -> Result<Polled, String> {
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
    let js = "JSON.stringify(window.__observatory ? window.__observatory.drain() : {})".to_string();
    // A page mid-load doesn't answer; that's nothing new.
    let drained: Drained = match ask(&view, js).await {
        Ok(json) => serde_json::from_str(&json).unwrap_or_default(),
        Err(_) => Drained::default(),
    };
    state.add(&tab, drained.logs);
    let logs = state.list(&tab);
    Ok(Polled {
        url: view
            .url()
            .ok()
            .filter(|u| matches!(u.scheme(), "http" | "https"))
            .map(Into::into),
        events: drained.events,
        errors: logs.iter().filter(|l| l.level == "error").count(),
        warnings: logs.iter().filter(|l| l.level == "warn").count(),
    })
}

/// The list: what the page said since it loaded, oldest first.
#[tauri::command]
pub fn browser_logs(tab: String, state: State<'_, BrowserState>) -> Vec<LogEntry> {
    state.list(&tab)
}

#[tauri::command]
pub fn browser_clear_logs(tab: String, state: State<'_, BrowserState>) {
    state.clear(&tab);
}

/// Draft edits stay inside this webview. Only the user-reviewed brief goes to an agent.
#[tauri::command]
pub async fn browser_design<R: Runtime>(
    app: AppHandle<R>,
    tab: String,
    on: bool,
    index: u8,
    clear: bool,
    action: Option<serde_json::Value>,
    expected_url: Option<String>,
) -> Result<String, String> {
    if index > 3 {
        return Err("Unknown draft".into());
    }
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
    let expected = serde_json::to_string(&expected_url).map_err(|e| e.to_string())?;
    let action = serde_json::to_string(&action).map_err(|e| e.to_string())?;
    if action.len() > 256_000 {
        return Err("Design request too large".into());
    }
    let js = format!(
        "(() => {{
  const expected = {expected};
  if (expected && location.href !== new URL(expected).href) {{
    window.__observatoryDraft?.(false, 0, false);
    return 'null';
  }}
  const action = {action};
  if (!window.__observatoryDraft && ({index} > 0 || action)) {{ {DESIGN} }}
  if (action) return window.__observatoryDesignAction(action);
  return window.__observatoryDraft?.({on}, {index}, {clear}) ?? '[]';
}})()"
    );
    let result = ask(&view, js).await?;
    if result.len() > 256_000 {
        return Err("Draft too large to review".into());
    }
    Ok(result)
}

/// Comment mode on or off, with the pins of the comments made so far. Its
/// script goes into the page the first time.
#[tauri::command]
pub fn browser_comment<R: Runtime>(
    app: AppHandle<R>,
    tab: String,
    on: bool,
    pins: serde_json::Value,
) -> Result<(), String> {
    let view = browser(&app, &tab).ok_or("the browser isn't open")?;
    let pins = serde_json::to_string(&pins).map_err(|e| e.to_string())?;
    let js = format!(
        "(() => {{
  if ({on} && !window.__observatoryPick) {{ window.__observatoryPick = true; {PICKER} {MEASURE} }}
  if (window.__observatoryPick) {{
    window.postMessage({{ observatory: true, type: 'mode', on: {on} }}, '*');
    window.postMessage({{ observatory: true, type: 'pins', pins: {pins} }}, '*');
  }}
}})()"
    );
    view.eval(js).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn only_a_tabs_label_is_a_tab() {
        assert!(is_tab("browser-1"));
        assert!(is_tab("browser-42"));
        assert!(!is_tab("main"), "the app itself");
        assert!(!is_tab("mockup"));
        assert!(!is_tab("browser"));
        assert!(!is_tab("browser-"));
        assert!(!is_tab("browser-1x"));
    }

    #[test]
    fn entries_read_what_the_page_sends() {
        let json = r#"{"logs":[{"at":1,"kind":"network","level":"error","text":"GET /api → 500","url":"/api","method":"GET","status":500}],"events":[{"type":"pick"}]}"#;
        let d: Drained = serde_json::from_str(json).unwrap();
        assert_eq!(d.logs[0].status, Some(500));
        assert_eq!(d.events.len(), 1);
    }
}
