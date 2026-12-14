//! The checkpoint an update saves just before it relaunches the app
//! (quietUpdate.ts, checkpoint.ts): what the page showed, and where the
//! window was, so the new version opens where you were. One file beside
//! desktop.json, read by the next launch and then removed. Written here
//! rather than in the page's storage so it is on disk before the relaunch.

use nebula_core::settings;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// Older than this, a checkpoint is left from a relaunch that never came;
/// quietUpdate.ts's CHECKPOINT_MS.
const FRESH_MS: u64 = 10 * 60_000;

/// The main window's place and state, in logical pixels.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
    pub fullscreen: bool,
    /// In the Dock: it opens there again.
    #[serde(default)]
    pub minimized: bool,
    /// False when it was closed to the menu bar: it opens closed again.
    pub visible: bool,
    /// False when another app was in front: it opens without taking focus.
    pub focused: bool,
}

/// A screen's area, in logical pixels: x, y, width, height.
pub type Screen = (f64, f64, f64, f64);

/// Whether `p` overlaps any of `screens` by at least a title bar's worth: a
/// window saved on a display that's gone opens where the app puts it.
pub fn on_screen(p: &Place, screens: &[Screen]) -> bool {
    const ENOUGH: f64 = 40.0;
    screens.iter().any(|&(x, y, w, h)| {
        let across = (p.x + p.width).min(x + w) - p.x.max(x);
        let down = (p.y + p.height).min(y + h) - p.y.max(y);
        across >= ENOUGH && down >= ENOUGH
    })
}

/// Whether the app may take focus as it starts: not after a relaunch made
/// while it was hidden, minimised or behind another app, so it doesn't pull
/// you out of what you're doing.
#[cfg(target_os = "macos")]
pub fn takes_focus() -> bool {
    window_place().is_none_or(|p| p.visible && !p.minimized && p.focused)
}

fn path() -> Result<PathBuf, String> {
    crate::app_dirs::config_dir().map(|d| d.join("relaunch.json"))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// `cp` when it was saved within FRESH_MS of `now` (and not ahead of it by
/// more than a clock's wobble).
fn fresh(cp: Option<Map<String, Value>>, now: u64) -> Option<Map<String, Value>> {
    let cp = cp?;
    let at = cp.get("at")?.as_f64()? as u64;
    (now.saturating_sub(at) <= FRESH_MS && at <= now + 60_000).then_some(cp)
}

fn place_of(window: &tauri::WebviewWindow) -> Option<Place> {
    let scale = window.scale_factor().ok()?;
    let at = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    Some(Place {
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().unwrap_or(false),
        fullscreen: window.is_fullscreen().unwrap_or(false),
        minimized: window.is_minimized().unwrap_or(false),
        visible: window.is_visible().unwrap_or(true),
        focused: window.is_focused().unwrap_or(true),
    })
}

/// Write `cp` to `path` and read it back: a checkpoint that didn't land
/// must not be relaunched over. Read back means it parses and holds the same
/// `at`; a fraction (a scroll offset, a window's place) may come back a last
/// digit off, which is no reason to stay.
fn write_checked(path: &Path, cp: Map<String, Value>) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let at = cp.get("at").cloned();
    settings::write_json(path, &Value::Object(cp)).map_err(|e| e.to_string())?;
    match settings::read_object(path)? {
        Some(back) if at.is_some() && back.get("at") == at.as_ref() => Ok(()),
        _ => Err("the checkpoint didn't read back as written".into()),
    }
}

/// Save the page's checkpoint, with the main window's place added.
#[tauri::command]
pub fn save_relaunch_checkpoint(app: AppHandle, checkpoint: Value) -> Result<(), String> {
    let Value::Object(mut cp) = checkpoint else {
        return Err("the checkpoint must be a JSON object".into());
    };
    if let Some(place) = app.get_webview_window("main").and_then(|w| place_of(&w)) {
        cp.insert(
            "window".into(),
            serde_json::to_value(place).map_err(|e| e.to_string())?,
        );
    }
    write_checked(&path()?, cp)
}

/// The checkpoint the last run saved, if it's fresh; read once, then gone.
#[tauri::command]
pub fn take_relaunch_checkpoint() -> Option<Value> {
    let path = path().ok()?;
    let cp = settings::read_object(&path).ok().flatten();
    let _ = std::fs::remove_file(&path);
    fresh(cp, now_ms()).map(Value::Object)
}

/// A relaunch that didn't happen: its checkpoint goes, so a later launch
/// doesn't land on it.
#[tauri::command]
pub fn drop_relaunch_checkpoint() {
    if let Ok(path) = path() {
        let _ = std::fs::remove_file(path);
    }
}

/// How long the Mac has had no key, click or mouse move, in seconds: the
/// quiet moment's idle time (quietUpdate.ts). None where it can't say.
#[tauri::command]
pub fn system_idle_secs() -> Option<f64> {
    idle_secs()
}

#[cfg(target_os = "macos")]
fn idle_secs() -> Option<f64> {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    // kCGEventSourceStateCombinedSessionState (0), kCGAnyInputEventType (~0).
    // SAFETY: a plain C call with no pointers; it only reads the event state.
    let secs = unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) };
    (secs.is_finite() && secs >= 0.0).then_some(secs)
}

#[cfg(not(target_os = "macos"))]
fn idle_secs() -> Option<f64> {
    None
}

/// Where the main window opens after a relaunch: where it was. None on any
/// other launch.
pub fn window_place() -> Option<Place> {
    let cp = fresh(
        settings::read_object(&path().ok()?).ok().flatten(),
        now_ms(),
    )?;
    serde_json::from_value(cp.get("window")?.clone()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn obj(v: Value) -> Map<String, Value> {
        match v {
            Value::Object(m) => m,
            _ => unreachable!(),
        }
    }

    #[test]
    fn a_checkpoint_counts_for_ten_minutes() {
        let at = 1_000_000_000u64;
        let cp = || Some(obj(json!({"v": 1, "at": at, "view": "settings"})));
        assert!(fresh(cp(), at + 9 * 60_000).is_some());
        assert!(fresh(cp(), at + FRESH_MS).is_some());
        assert!(fresh(cp(), at + FRESH_MS + 1).is_none());
        // Saved by a clock far ahead of this one: not trusted.
        assert!(fresh(cp(), at - 2 * 60_000).is_none());
        assert!(fresh(Some(obj(json!({"v": 1}))), at).is_none());
        assert!(fresh(None, at).is_none());
    }

    #[test]
    fn a_saved_checkpoint_reads_back_with_its_window_place() {
        let dir = std::env::temp_dir().join(format!("obs-relaunch-{}", std::process::id()));
        let path = dir.join("nested").join("relaunch.json");
        let place = Place {
            x: 120.0,
            y: 64.5,
            width: 1280.0,
            height: 800.0,
            maximized: false,
            fullscreen: false,
            minimized: true,
            visible: true,
            focused: false,
        };
        let cp = obj(json!({"v": 1, "at": 5, "drafts": {"a1": "half a thought"}, "window": place}));
        write_checked(&path, cp.clone()).unwrap();
        let back = settings::read_object(&path).unwrap().unwrap();
        assert_eq!(back, cp);
        let read: Place = serde_json::from_value(back["window"].clone()).unwrap();
        assert_eq!(read, place);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn fractions_that_come_back_a_digit_off_still_read_back() {
        let dir = std::env::temp_dir().join(format!("obs-relaunch-f-{}", std::process::id()));
        let path = dir.join("relaunch.json");
        // Scroll offsets and window places are fractions; serde_json reads some
        // of them back a last digit off, which an exact comparison refused.
        let offsets: Vec<f64> = (1..2000).map(|i| i as f64 / 7.3 + 0.1).collect();
        let cp = obj(json!({"v": 1, "at": 1_765_000_000_123u64, "offsets": offsets}));
        assert_eq!(write_checked(&path, cp), Ok(()));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_window_left_on_a_display_that_is_gone_is_not_put_back_there() {
        let at = |x: f64, y: f64| Place {
            x,
            y,
            width: 1200.0,
            height: 800.0,
            maximized: false,
            fullscreen: false,
            minimized: false,
            visible: true,
            focused: true,
        };
        let laptop = (0.0, 0.0, 1512.0, 982.0);
        let external = (1512.0, -200.0, 2560.0, 1440.0);
        assert!(on_screen(&at(100.0, 60.0), &[laptop]));
        assert!(on_screen(&at(1800.0, 0.0), &[laptop, external]));
        // The external display unplugged: nothing of it on the laptop's.
        assert!(!on_screen(&at(1800.0, 0.0), &[laptop]));
        // A sliver along an edge isn't enough to grab.
        assert!(!on_screen(&at(1490.0, 60.0), &[laptop]));
        assert!(!on_screen(&at(100.0, 60.0), &[]));
    }
}
