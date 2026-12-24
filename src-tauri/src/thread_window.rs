//! A thread in a window of its own (ThreadWindow.tsx): this app's page
//! showing that one thread, over its own connection to the daemon
//! (daemon.rs `Links`). The main window goes on doing the app's work, so
//! these windows close with it.

use crate::daemon::{Links, Sink};
use crate::file_watch::Watches;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const PREFIX: &str = "thread-";
/// Told to the main window when a thread's window is gone, with its label.
const GONE: &str = "threads://gone";
/// How far each new window sits from the main one's corner, in points.
const STEP: f64 = 36.0;

/// The window label for a thread: None for an id that couldn't be one.
fn label(thread: &str) -> Option<String> {
    let ok = !thread.is_empty()
        && thread.len() <= 64
        && thread
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| format!("{PREFIX}{thread}"))
}

/// Whether `label` is a thread's window.
pub fn is_one(label: &str) -> bool {
    label.starts_with(PREFIX)
}

/// A thread window's daemon events, under names of its own (threadWindows.ts
/// `daemonEvent`): a page's listeners hear an event whichever window it was
/// sent to, so the main window would take these as its own.
pub struct WindowSink {
    pub app: AppHandle,
    pub label: String,
}

impl Sink for WindowSink {
    fn emit(&self, event: &str, payload: Value) {
        let name = format!("{event}/{}", self.label);
        let _ = self.app.emit_to(self.label.as_str(), &name, payload);
    }
}

/// Open `thread` in its own window, or bring that window forward. `name` is
/// its title.
#[tauri::command]
pub async fn open_thread_window(
    app: AppHandle,
    thread: String,
    name: String,
) -> Result<(), String> {
    let label = label(&thread).ok_or("That isn't a thread's id.")?;
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        w.show().map_err(|e| e.to_string())?;
        return w.set_focus().map_err(|e| e.to_string());
    }
    // The main window's look (its title bar, its ground), at a thread's size.
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .ok_or("tauri.conf.json has no main window")?
        .clone();
    config.url = WebviewUrl::App(format!("index.html?view=thread&thread={thread}").into());
    config.label = label;
    config.title = name;
    config.width = 860.0;
    config.height = 820.0;
    config.min_width = Some(420.0);
    config.min_height = Some(400.0);
    let mut builder =
        WebviewWindowBuilder::from_config(&app, &config).map_err(|e| e.to_string())?;
    if let Some((x, y)) = beside_main(&app) {
        builder = builder.position(x, y);
    }
    crate::links_outside(&app, builder)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Down and right of the main window's corner, a step more for each thread
/// window already open, so none hides another.
fn beside_main(app: &AppHandle) -> Option<(f64, f64)> {
    // Not get_webview_window: there's none while the in-app browser is open.
    let main = app.get_window("main")?;
    let at = main
        .outer_position()
        .ok()?
        .to_logical::<f64>(main.scale_factor().ok()?);
    let open = app
        .webview_windows()
        .keys()
        .filter(|label| is_one(label))
        .count();
    let by = STEP * (open % 8 + 1) as f64;
    Some((at.x + by, at.y + by))
}

/// A window was destroyed: a thread's drops its connection and the main
/// window hears; the main one takes the thread windows with it.
pub fn window_gone(app: &AppHandle, label: &str) {
    app.state::<Watches>().window_gone(label);
    if is_one(label) {
        if let Some(link) = app.state::<Links>().take(label) {
            tauri::async_runtime::spawn(async move { link.close().await });
        }
        let _ = app.emit_to("main", GONE, label);
    } else if label == "main" {
        for (label, w) in app.webview_windows() {
            if is_one(&label) {
                let _ = w.close();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_plain_id_gets_a_window() {
        assert_eq!(
            label("01MAHZC4YD2BRHGF1MBA542EY6").as_deref(),
            Some("thread-01MAHZC4YD2BRHGF1MBA542EY6")
        );
        // Anything that would reach past the page's address, or name no thread.
        for bad in ["", "a&view=board", "a/../b", "a b", "é", &"x".repeat(65)] {
            assert_eq!(label(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_apps_other_windows_are_not_threads() {
        assert!(is_one("thread-01MA"));
        for other in ["main", "board", "quick", "machine-pc"] {
            assert!(!is_one(other), "{other}");
        }
    }
}
