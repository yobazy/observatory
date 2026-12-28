//! Marked moments (moments.ts): ⇧⌘M saves what the app was doing when you
//! noticed something, so it can be handed to whoever looks into it. Each is
//! a folder under `moments/` in the app's data directory: `moment.json` (the
//! last minute of the usage log's events and the app's state), when a thread
//! was open `thread.json` (its last few entries, so `scripts/drive replay`
//! can show it again in the sandbox) and `screenshot.png` of the window (the
//! app's own page when Screen Recording isn't allowed). Its path goes on the
//! clipboard. Boxes drawn on the screenshot afterwards go into
//! `moment.json`'s `marks`, and the screenshot with them drawn in into
//! `marked.png`. Nothing leaves this Mac, unless a task on it is started on
//! another machine: then its files are copied there (`moment_bundle` here,
//! `receive_moment` there, through that machine's serve), for the thread
//! there to read.

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::{Manager, Window};

/// The oldest moments past this many are deleted as new ones are saved.
const KEEP: usize = 100;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    dir: PathBuf,
    /// Why there's no screenshot, when there isn't one.
    no_screenshot: Option<String>,
}

fn root() -> Result<PathBuf, String> {
    crate::app_dirs::data_dir().map(|d| d.join("moments"))
}

/// A folder name from the webview's timestamp: only characters safe in a
/// path, so the webview can't point the write anywhere else.
fn folder_name(stamp: &str) -> Option<String> {
    let name: String = stamp
        .chars()
        .map(|c| if c == ':' || c == '.' { '-' } else { c })
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    (!name.is_empty()).then_some(name)
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

#[cfg(target_os = "macos")]
#[link(name = "objc")]
extern "C" {
    fn sel_registerName(name: *const std::ffi::c_char) -> *const std::ffi::c_void;
    fn objc_msgSend();
}

/// The window's number in the window server, for `screencapture -l`, read
/// on the main thread as AppKit wants.
#[cfg(target_os = "macos")]
fn window_number(window: &Window) -> Result<i64, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let w = window.clone();
    window
        .run_on_main_thread(move || {
            let number = w.ns_window().ok().map(|ns| unsafe {
                // objc_msgSend called with the method's own signature:
                // -[NSWindow windowNumber] returns an NSInteger.
                let send: unsafe extern "C" fn(
                    *mut std::ffi::c_void,
                    *const std::ffi::c_void,
                ) -> isize = std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
                send(ns, sel_registerName(c"windowNumber".as_ptr())) as i64
            });
            let _ = tx.send(number);
        })
        .map_err(|e| e.to_string())?;
    rx.recv()
        .ok()
        .flatten()
        .filter(|n| *n > 0)
        .ok_or_else(|| "couldn't find the window".into())
}

/// Whether the whole window can be taken now, without macOS asking.
#[cfg(target_os = "macos")]
fn can_capture() -> bool {
    unsafe { CGPreflightScreenCaptureAccess() }
}

#[cfg(not(target_os = "macos"))]
fn can_capture() -> bool {
    true
}

/// can_capture, and when it isn't allowed, macOS asks (the first time).
#[cfg(target_os = "macos")]
pub(crate) fn may_capture() -> bool {
    can_capture() || unsafe { CGRequestScreenCaptureAccess() }
}

/// What a moment's picture leaves out when WebKit took it.
const PAGE_ONLY: &str = "Taken by WebKit, as Screen Recording isn't allowed for Observatory: the app's own page only, without a page open in its browser tab.";

/// The moment's picture into `out`: the window when that's allowed, else the
/// app's own page as WebKit draws it, which needs no permission and so never
/// stops you to ask. What the picture leaves out comes back, if anything.
async fn picture(window: &Window, out: PathBuf) -> Result<Option<&'static str>, String> {
    let mut why = None;
    if can_capture() {
        let (w, to) = (window.clone(), out.clone());
        match tauri::async_runtime::spawn_blocking(move || screenshot(&w, &to))
            .await
            .map_err(|e| e.to_string())?
        {
            Ok(()) => return Ok(None),
            Err(e) => why = Some(e),
        }
    }
    let view = window
        .get_webview(window.label())
        .ok_or("couldn't find the window's page")?;
    match crate::snapshot::take_snapshot(&view, None, false).await {
        Ok(png) => fs::write(&out, png)
            .map(|()| Some(PAGE_ONLY))
            .map_err(|e| e.to_string()),
        // The window's own failure says more than WebKit's after it.
        Err(e) => Err(why.unwrap_or(e)),
    }
}

/// The window alone, even under others, into `out`. Screen Recording has
/// to be allowed for the app; the first time, macOS asks.
#[cfg(target_os = "macos")]
pub(crate) fn screenshot(window: &Window, out: &Path) -> Result<(), String> {
    if !unsafe { CGPreflightScreenCaptureAccess() } {
        unsafe { CGRequestScreenCaptureAccess() };
        return Err("Screen Recording isn't allowed for Observatory (System Settings › Privacy & Security), so there's no screenshot.".into());
    }
    let id = window_number(window)?;
    // -o leaves out the window's shadow; -x the camera sound.
    let status = Command::new("screencapture")
        .args(["-x", "-o", "-l", &id.to_string()])
        .arg(out)
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() || !out.exists() {
        return Err(format!("screencapture failed ({status})."));
    }
    Ok(())
}

/// On Linux, the X display's whole screen, with `xwd` and `ffmpeg`: the
/// sandbox app on the always-on PC runs alone on a virtual display
/// (`scripts/sandbox.sh up`), so the screen is the window.
#[cfg(target_os = "linux")]
pub(crate) fn screenshot(_window: &Window, out: &Path) -> Result<(), String> {
    if std::env::var_os("DISPLAY").is_none() {
        return Err("No X display to take a screenshot of.".into());
    }
    let dump = Command::new("xwd")
        .args(["-root", "-silent"])
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("xwd: {e} (install x11-apps)"))?;
    let status = Command::new("ffmpeg")
        .args(["-loglevel", "error", "-y", "-f", "xwd_pipe", "-i", "-"])
        .arg(out)
        .stdin(dump.stdout.ok_or("xwd gave no output")?)
        .status()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    if !status.success() || !out.exists() {
        return Err(format!("ffmpeg couldn't save the screenshot ({status})."));
    }
    Ok(())
}

/// Elsewhere the moment is saved without one, so the Rust side still builds.
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub(crate) fn screenshot(_window: &Window, _out: &Path) -> Result<(), String> {
    Err("Screenshots are only taken on macOS and Linux.".into())
}

fn copy_to_clipboard(text: &str) {
    if let Ok(mut child) = Command::new("pbcopy").stdin(Stdio::piped()).spawn() {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
        }
        let _ = child.wait();
    }
}

/// Delete all but the newest `keep` moments in `root`. Names are
/// timestamps, so they sort oldest first.
fn prune(root: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let mut dirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();
    let extra = dirs.len().saturating_sub(keep);
    for d in &dirs[..extra] {
        let _ = fs::remove_dir_all(d);
    }
}

/// Save `moment` (moments.ts) with a screenshot, and copy its folder's path.
#[tauri::command]
pub async fn save_moment(
    window: Window,
    stamp: String,
    moment: Value,
    thread: Option<Value>,
) -> Result<Saved, String> {
    let root = root()?;
    let name = folder_name(&stamp).ok_or("bad timestamp")?;
    let dir = root.join(name);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let taken = picture(&window, dir.join("screenshot.png")).await;
    tauri::async_runtime::spawn_blocking(move || {
        let mut moment = moment;
        if let Some(m) = moment.as_object_mut() {
            match &taken {
                Ok(None) => {}
                Ok(Some(short)) => {
                    m.insert("screenshotNote".into(), Value::String((*short).into()));
                }
                Err(why) => {
                    m.insert("noScreenshot".into(), Value::String(why.clone()));
                }
            }
        }
        let no_screenshot = taken.err();
        let text = serde_json::to_string_pretty(&moment).map_err(|e| e.to_string())?;
        fs::write(dir.join("moment.json"), text).map_err(|e| e.to_string())?;
        if let Some(thread) = thread.filter(|t| !t.is_null()) {
            let text = serde_json::to_string_pretty(&thread).map_err(|e| e.to_string())?;
            fs::write(dir.join("thread.json"), text).map_err(|e| e.to_string())?;
        }
        copy_to_clipboard(&dir.display().to_string());
        prune(&root, KEEP);
        Ok(Saved { dir, no_screenshot })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `dir` if it's a saved moment's folder, and not anywhere else the webview
/// might point.
fn saved(dir: &Path) -> Result<PathBuf, String> {
    let root = fs::canonicalize(root()?).map_err(|e| e.to_string())?;
    let dir = fs::canonicalize(dir).map_err(|e| e.to_string())?;
    if dir.parent() != Some(root.as_path()) {
        return Err("not a saved moment".into());
    }
    Ok(dir)
}

/// The note and boxes, into a moment as `moment.json` keeps it. A missing
/// one leaves what's there.
fn annotated(moment: &mut Value, note: Option<String>, marks: Option<Value>) {
    let Some(m) = moment.as_object_mut() else {
        return;
    };
    if let Some(note) = note.filter(|n| !n.trim().is_empty()) {
        m.insert("note".into(), Value::String(note));
    }
    if let Some(marks) = marks.filter(|v| v.as_array().is_some_and(|a| !a.is_empty())) {
        m.insert("marks".into(), marks);
        m.insert("marked".into(), Value::String("marked.png".into()));
    }
}

/// Add what you noticed to a saved moment's `moment.json`, and the boxes
/// you drew: `marks` in the screenshot's pixels, `marked` the screenshot
/// with them drawn in (a PNG data URL), saved as `marked.png`.
#[tauri::command]
pub fn annotate_moment(
    dir: PathBuf,
    note: Option<String>,
    marks: Option<Value>,
    marked: Option<String>,
) -> Result<(), String> {
    let dir = saved(&dir)?;
    let marks = match (marks, marked) {
        (Some(marks), Some(png)) => {
            fs::write(dir.join("marked.png"), crate::markup::png_bytes(&png)?)
                .map_err(|e| e.to_string())?;
            Some(marks)
        }
        _ => None,
    };
    let path = dir.join("moment.json");
    let mut moment: Value =
        serde_json::from_str(&fs::read_to_string(&path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    annotated(&mut moment, note, marks);
    let text = serde_json::to_string_pretty(&moment).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| e.to_string())
}

/// A saved moment's screenshot, to draw boxes on.
#[tauri::command]
pub fn moment_screenshot(dir: PathBuf) -> Result<tauri::ipc::Response, String> {
    let png = fs::read(saved(&dir)?.join("screenshot.png")).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(png))
}

/// Where moments are saved, for Show in Finder; made if it isn't there yet.
#[tauri::command]
pub fn moments_dir() -> Result<PathBuf, String> {
    let root = root()?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root)
}

/// A moment's files, the only ones handed to another machine.
const FILES: &[&str] = &["moment.json", "thread.json", "screenshot.png", "marked.png"];

#[derive(Serialize)]
pub struct Bundle {
    name: String,
    /// By file name: JSON as its text, pictures as PNG data URLs.
    files: BTreeMap<String, String>,
}

/// A saved moment's files, to send to another machine's `receive_moment`.
#[tauri::command]
pub fn moment_bundle(dir: PathBuf) -> Result<Bundle, String> {
    let dir = saved(&dir)?;
    let name = dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or("not a saved moment")?;
    let mut files = BTreeMap::new();
    for file in FILES {
        let Ok(bytes) = fs::read(dir.join(file)) else {
            continue;
        };
        let text = if file.ends_with(".png") {
            format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            )
        } else {
            String::from_utf8(bytes).map_err(|e| e.to_string())?
        };
        files.insert((*file).to_string(), text);
    }
    if !files.contains_key("moment.json") {
        return Err("the moment has no moment.json".into());
    }
    Ok(Bundle { name, files })
}

/// Write a moment sent from another machine into `root`, under its own
/// name: only a moment's files, JSON that parses and pictures that are PNGs.
fn receive_in(
    root: &Path,
    name: &str,
    files: &BTreeMap<String, String>,
) -> Result<PathBuf, String> {
    let name = folder_name(name).ok_or("bad moment name")?;
    if !files.contains_key("moment.json") {
        return Err("the moment has no moment.json".into());
    }
    let mut out = Vec::new();
    for (file, text) in files {
        if !FILES.contains(&file.as_str()) {
            return Err(format!("{file} isn't one of a moment's files"));
        }
        let bytes = if file.ends_with(".png") {
            crate::markup::png_bytes(text)?
        } else {
            serde_json::from_str::<Value>(text).map_err(|e| format!("{file}: {e}"))?;
            text.clone().into_bytes()
        };
        out.push((file, bytes));
    }
    let dir = root.join(name);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for (file, bytes) in out {
        fs::write(dir.join(file), bytes).map_err(|e| e.to_string())?;
    }
    prune(root, KEEP);
    Ok(dir)
}

/// A moment marked on another machine, saved here for a task started here
/// on it to read: where it went.
#[tauri::command]
pub fn receive_moment(name: String, files: BTreeMap<String, String>) -> Result<PathBuf, String> {
    receive_in(&root()?, &name, &files)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_name_keeps_only_safe_characters() {
        assert_eq!(
            folder_name("2026-10-18T14:02:11.204Z").as_deref(),
            Some("2026-10-18T14-02-11-204Z")
        );
        // No dots or slashes survive, so it never leaves `moments/`.
        assert_eq!(folder_name("../../etc").as_deref(), Some("----etc"));
        assert_eq!(folder_name("/"), None);
    }

    #[test]
    fn a_note_and_boxes_go_in_and_nothing_blank_overwrites() {
        let mut m = serde_json::json!({ "note": "first", "events": [] });
        annotated(&mut m, Some("  ".into()), Some(serde_json::json!([])));
        assert_eq!(m, serde_json::json!({ "note": "first", "events": [] }));
        let boxes = serde_json::json!([{ "x": 10, "y": 20, "w": 300, "h": 40 }]);
        annotated(&mut m, Some("the reply box".into()), Some(boxes.clone()));
        assert_eq!(m["note"], "the reply box");
        assert_eq!(m["marks"], boxes);
        assert_eq!(m["marked"], "marked.png");
    }

    #[test]
    fn a_received_moment_keeps_only_a_moments_files() {
        let root = std::env::temp_dir().join(format!("moments-in-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let png = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nrest")
        );
        let files = |extra: &[(&str, &str)]| -> BTreeMap<String, String> {
            let mut f = BTreeMap::from([
                ("moment.json".to_string(), r#"{"note":"hi"}"#.to_string()),
                ("screenshot.png".to_string(), png.clone()),
            ]);
            f.extend(extra.iter().map(|(k, v)| (k.to_string(), v.to_string())));
            f
        };
        let dir = receive_in(&root, "2026-12-16T17:14:39.250Z", &files(&[])).unwrap();
        assert_eq!(dir, root.join("2026-12-16T17-14-39-250Z"));
        assert_eq!(
            fs::read_to_string(dir.join("moment.json")).unwrap(),
            r#"{"note":"hi"}"#
        );
        assert!(fs::read(dir.join("screenshot.png"))
            .unwrap()
            .starts_with(b"\x89PNG"));
        // Nothing but a moment's own files, and each what it says it is.
        assert!(receive_in(&root, "b", &files(&[("../x.json", "{}")])).is_err());
        assert!(receive_in(&root, "b", &files(&[("thread.json", "not json")])).is_err());
        assert!(receive_in(
            &root,
            "b",
            &files(&[("marked.png", "data:image/png;base64,aGk=")])
        )
        .is_err());
        assert!(receive_in(&root, "b", &BTreeMap::new()).is_err());
        assert!(!root.join("b").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn pruning_keeps_the_newest() {
        let root = std::env::temp_dir().join(format!("moments-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for name in ["2026-10-18T10", "2026-10-18T12", "2026-10-18T11"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        prune(&root, 2);
        let mut left: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, ["2026-10-18T11", "2026-10-18T12"]);
        fs::remove_dir_all(&root).unwrap();
    }
}
