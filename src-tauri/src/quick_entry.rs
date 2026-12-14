//! Quick entry (S99, QuickEntry.tsx, quickEntry.ts): a small message box over
//! any app, on a system-wide hotkey the main window registers. A frameless
//! window that stays on top, centred near the top of the screen the pointer
//! is on. It hides rather than closes, on Esc, on send and when it loses
//! focus, so an unsent draft is still in it next time. It sends nothing
//! itself: the main window does, over events, as it does for the board.

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "quick";
/// Its size, in logical pixels.
const WIDTH: f64 = 640.0;
const HEIGHT: f64 = 148.0;

/// A screen's place and size, in physical pixels (x, y, width, height), and
/// its scale factor.
type Screen = (f64, f64, f64, f64, f64);

/// Where the box goes on `screen`: centred across it, a fifth of the way
/// down, and never past its edges. Physical pixels.
pub fn top_centre(screen: Screen, width: f64, height: f64) -> (i32, i32) {
    let (sx, sy, sw, sh, scale) = screen;
    let (w, h) = (width * scale, height * scale);
    let x = sx + ((sw - w) / 2.0).max(0.0);
    let y = sy + (sh / 5.0).min((sh - h).max(0.0));
    (x.round() as i32, y.round() as i32)
}

/// The screen the pointer is on, else the main one.
fn active_screen(app: &AppHandle) -> Option<Screen> {
    let at = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten());
    let m = at.or_else(|| app.primary_monitor().ok().flatten())?;
    let (p, z) = (m.position(), m.size());
    Some((
        p.x as f64,
        p.y as f64,
        z.width as f64,
        z.height as f64,
        m.scale_factor(),
    ))
}

/// What the hotkey (and a failed send) asks for: `show` true brings it up on
/// the active screen, false hides it, and none toggles it, hiding it when it's
/// up and in front.
#[tauri::command]
pub fn quick_entry(app: AppHandle, show: Option<bool>) -> Result<(), String> {
    let existing = app.get_webview_window(LABEL);
    let up = existing
        .as_ref()
        .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
    if !show.unwrap_or(!up) {
        if let Some(w) = existing {
            w.hide().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let w = match existing {
        Some(w) => w,
        None => {
            WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("index.html?view=quick".into()))
                .title("Quick entry")
                .inner_size(WIDTH, HEIGHT)
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .skip_taskbar(true)
                .shadow(true)
                .visible(false)
                .build()
                .map_err(|e| e.to_string())?
        }
    };
    if let Some(screen) = active_screen(&app) {
        let (x, y) = top_centre(screen, WIDTH, HEIGHT);
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    w.show().map_err(|e| e.to_string())?;
    w.set_focus().map_err(|e| e.to_string())?;
    // The page fetches the projects afresh and puts the cursor in the box.
    let _ = app.emit_to(LABEL, "quick://shown", ());
    Ok(())
}

/// Whether a window event hides the box: it losing focus, as clicking into
/// another app does. Its draft stays in the page.
pub fn hides_on(label: &str, event: &tauri::WindowEvent) -> bool {
    label == LABEL && matches!(event, tauri::WindowEvent::Focused(false))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    #[test]
    fn the_box_sits_centred_near_the_top_of_the_screen_the_pointer_is_on() {
        // A 1440×900 laptop at 2×, its pixels 2880×1800.
        assert_eq!(
            top_centre((0.0, 0.0, 2880.0, 1800.0, 2.0), 640.0, 148.0),
            (800, 360)
        );
        // A second display to the right, at 1×, higher than the laptop.
        assert_eq!(
            top_centre((2880.0, -200.0, 2560.0, 1440.0, 1.0), 640.0, 148.0),
            (2880 + 960, -200 + 288)
        );
        // A screen smaller than the box: its top-left corner, not off it.
        assert_eq!(
            top_centre((0.0, 0.0, 600.0, 160.0, 1.0), 640.0, 148.0),
            (0, 12)
        );
    }

    #[test]
    fn only_the_box_losing_focus_hides_it() {
        assert!(hides_on(LABEL, &tauri::WindowEvent::Focused(false)));
        assert!(!hides_on(LABEL, &tauri::WindowEvent::Focused(true)));
        assert!(!hides_on("main", &tauri::WindowEvent::Focused(false)));
        assert!(!hides_on("board", &tauri::WindowEvent::Focused(false)));
    }

    /// Every hotkey Settings can record (tests/fixtures/hotkeys, from
    /// quickEntry.ts) parses in the plugin the main window registers it with.
    #[test]
    fn every_hotkey_settings_records_is_one_the_plugin_takes() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/hotkeys/recorded.json");
        let raw = std::fs::read_to_string(path).expect("the fixture");
        let fixture: serde_json::Value = serde_json::from_str(&raw).expect("JSON");
        let cases = fixture["cases"].as_array().expect("cases");
        assert!(cases.len() >= 5);
        let mut keys: Vec<&str> = cases
            .iter()
            .map(|c| c["hotkey"].as_str().expect("a hotkey"))
            .collect();
        // The defaults and quick capture's choices (quickCapture.ts) too.
        keys.extend([
            "Alt+Space",
            "Control+Alt+N",
            "Control+Alt+Space",
            "Alt+Command+N",
            "Control+Shift+Space",
        ]);
        for k in keys {
            assert!(
                tauri_plugin_global_shortcut::Shortcut::from_str(k).is_ok(),
                "{k} doesn't parse"
            );
        }
        // And one it doesn't take, so the check can fail.
        assert!(tauri_plugin_global_shortcut::Shortcut::from_str("Alt+IntlRo").is_err());
    }
}
