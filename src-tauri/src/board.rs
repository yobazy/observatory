//! The pop-out mini board (MiniBoard.tsx, miniBoard.ts): a second, small
//! window that stays on top, showing the same app page in its board mode.
//! It gets its cards from the main window over events, so it opens no
//! connection of its own. Its size and place are remembered by the page.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "board";

/// Open the board, or bring it forward when it's open. `bounds` is where it
/// was last (logical pixels), already checked by the page.
#[tauri::command]
pub fn open_board(
    app: AppHandle,
    x: Option<f64>,
    y: Option<f64>,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        w.show().map_err(|e| e.to_string())?;
        return w.set_focus().map_err(|e| e.to_string());
    }
    let mut b =
        WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("index.html?view=board".into()))
            .title("Observatory board")
            .inner_size(width.clamp(240.0, 4000.0), height.clamp(260.0, 4000.0))
            .min_inner_size(240.0, 260.0)
            .always_on_top(true)
            .resizable(true)
            .focused(false);
    if let (Some(x), Some(y)) = (x, y) {
        // Only where a screen still is: a display unplugged since would
        // leave the board open but out of reach.
        let screens: Vec<Screen> = app
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|m| {
                let s = m.scale_factor();
                let (p, z) = (m.position(), m.size());
                (
                    p.x as f64 / s,
                    p.y as f64 / s,
                    z.width as f64 / s,
                    z.height as f64 / s,
                )
            })
            .collect();
        if on_a_screen(x, y, &screens) {
            b = b.position(x, y);
        }
    }
    b.build().map(|_| ()).map_err(|e| e.to_string())
}

/// Whether the board goes when the window `label` is gone: the main window
/// feeds it, and is never made again once closed for good (closing it with
/// "Keep running in the menu bar" off), so a board left up would sit there
/// with nothing in it. Hiding the main window doesn't count: it still feeds.
pub fn follows(label: &str) -> bool {
    label == "main"
}

/// A window was destroyed: close the board too when it was the main one.
pub fn window_gone(app: &AppHandle, label: &str) {
    if !follows(label) {
        return;
    }
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.close();
    }
}

/// A screen's place and size, in logical pixels: x, y, width, height.
type Screen = (f64, f64, f64, f64);

/// Whether a window placed at (`x`, `y`) would have the start of its title
/// bar, the part you drag it by, on one of `screens`.
pub fn on_a_screen(x: f64, y: f64, screens: &[Screen]) -> bool {
    let (px, py) = (x + 40.0, y + 10.0);
    screens
        .iter()
        .any(|(sx, sy, w, h)| px >= *sx && px < sx + w && py >= *sy && py < sy + h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_board_closes_with_the_main_window_only() {
        assert!(follows("main"));
        assert!(!follows(LABEL));
        assert!(!follows("preview"));
    }

    #[test]
    fn a_saved_place_is_used_only_while_a_screen_is_still_there() {
        let laptop = (0.0, 0.0, 1440.0, 900.0);
        let beside = (1440.0, -200.0, 2560.0, 1440.0);
        assert!(on_a_screen(1000.0, 300.0, &[laptop]));
        assert!(on_a_screen(3000.0, 100.0, &[laptop, beside]));
        // The second display is gone: its place isn't on any screen.
        assert!(!on_a_screen(3000.0, 100.0, &[laptop]));
        // Off the edges, and with no screens known.
        assert!(!on_a_screen(1420.0, 300.0, &[laptop]));
        assert!(!on_a_screen(100.0, 895.0, &[laptop]));
        assert!(!on_a_screen(-500.0, 300.0, &[laptop]));
        assert!(!on_a_screen(100.0, 100.0, &[]));
    }
}
